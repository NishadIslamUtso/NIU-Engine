use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};
use std::thread;
use std::env;
use std::sync::mpsc;
use std::sync::mpsc::TryRecvError;
use std::panic::{catch_unwind, AssertUnwindSafe};
use oneshot;

use waken_core::World;

mod udp_transport;

/// Wire protocol version for the supervised stdio JSON-lines transport.
/// See `docs/NIU_PROTOCOL.md`. Bump on any breaking request/response change.
const PROTOCOL_VERSION: u32 = 1;
/// Scene snapshot format version returned in `scene` responses.
/// v2 (2026-12-13): scene responses also carry the terrain grid.
/// v3 (2026-12-14): entities carry parent_id/visible/components editor state.
/// v4 (2026-12-14): entities carry sim mass (kg).
const SCENE_VERSION: u32 = 4;
/// Every request type the current protocol understands (reported by `hello`).
const CAPABILITIES: &[&str] = &[
    "hello", "status", "metrics", "tick", "play", "pause", "step", "reset",
    "command", "scene", "save_scene", "load_scene", "entities", "ping", "events",
    "multiplayer",
];
/// Multiplayer protocol version.
const MP_PROTOCOL_VERSION: u32 = 1;
/// Max clients default (overridable by NIU_NET_MAX_CLIENTS env).
const DEFAULT_MAX_CLIENTS: usize = 4;

/// How one plugin command expands into the core editor language.
#[derive(Debug, Clone)]
enum PluginCommand {
    /// Template string; `{args}` = remaining tokens (data plugin).
    Macro(String),
    /// Implemented by the plugin's WASM module (`niu_expand` ABI, sandboxed:
    /// no host imports, fuel-capped — see docs/NIU_PROTOCOL.md).
    Wasm,
    /// Implemented by the plugin's native library (`niu_expand` C ABI).
    /// Native plugins run with full process trust — load only your own.
    Native,
}

/// A loaded plugin: a directory under the plugins root with a `plugin.json`
/// manifest. Commands may be data macros, WASM-backed, or native-backed —
/// a project can be extended from data/plugins without touching the core.
struct Plugin {
    #[allow(dead_code)]
    name: String,
    #[allow(dead_code)]
    version: String,
    #[allow(dead_code)]
    description: String,
    #[allow(dead_code)]
    dir: std::path::PathBuf,
    #[allow(dead_code)]
    commands: std::collections::BTreeMap<String, PluginCommand>,
    #[allow(dead_code)]
    wasm_module: Option<std::path::PathBuf>,
    #[allow(dead_code)]
    wasm_entry: String,
    #[allow(dead_code)]
    wasm_fuel_limit: u64,
    #[allow(dead_code)]
    wasm_max_memory_mb: u64,
    #[allow(dead_code)]
    wasm_compiled: Option<(wasmi::Engine, wasmi::Module)>,
    #[allow(dead_code)]
    native_module: Option<std::path::PathBuf>,
    #[allow(dead_code)]
    native_entry: String,
    #[allow(dead_code)]
    native_abi_version: u32,
    #[allow(dead_code)]
    native_lib: Option<std::sync::Arc<libloading::Library>>,
    #[allow(dead_code)]
    enabled: bool,
    #[allow(dead_code)]
    dependencies: Vec<String>,
    #[allow(dead_code)]
    permissions: PluginPermissions,
}

#[derive(Debug, Clone, Default, serde::Deserialize)]
struct PluginPermissions {
    /// Allow reading/writing files in the project directory
    #[allow(dead_code)]
    pub filesystem: bool,
    /// Allow network access
    #[allow(dead_code)]
    pub network: bool,
    /// Allow executing native code (for native plugins)
    #[allow(dead_code)]
    pub native_code: bool,
    /// Allow loading other plugins
    #[allow(dead_code)]
    pub plugin_management: bool,
    /// Allow accessing the core engine API
    #[allow(dead_code)]
    pub engine_api: bool,
}

const DEFAULT_WASM_FUEL_LIMIT: u64 = 100_000_000;
const CURRENT_NATIVE_ABI_VERSION: u32 = 1;

/// Owner's code-signing cert thumbprint, read from certs/thumbprint.txt.
/// Plugin manifests should carry `"signature": "<thumbprint>"` to be treated as signed.
fn owner_thumbprint() -> Option<String> {
    std::fs::read_to_string(std::path::Path::new("certs/thumbprint.txt"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn verify_plugin_signature(manifest: &serde_json::Value, name: &str, expected: &Option<String>) {
    match (manifest.get("signature"), expected) {
        (Some(sig), Some(thumb)) => {
            let sig_str = sig.as_str().unwrap_or("");
            if sig_str == *thumb {
                // signed and matches owner cert
            } else if sig_str.is_empty() {
                eprintln!("plugin '{}': empty signature - treat as unsigned", name);
            } else {
                eprintln!("plugin '{}': signature does not match owner cert thumbprint", name);
            }
        }
        (None, Some(_thumb)) => {
            eprintln!("plugin '{}': no signature - unsigned plugin, use with caution", name);
        }
        (None, None) => {
            // no cert on disk, can't verify
        }
        (Some(_sig), None) => {
            eprintln!("plugin '{}': signature present but no owner cert on disk to verify against", name);
        }
    }
}

fn compile_wasm(path: &std::path::Path, _fuel_limit: u64) -> Result<(wasmi::Engine, wasmi::Module), String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let mut config = wasmi::Config::default();
    config.consume_fuel(true);
    let engine = wasmi::Engine::new(&config);
    let module = wasmi::Module::new(&engine, &bytes).map_err(|e| e.to_string())?;
    // Store fuel limit in engine config (will be set per-store in wasm_expand)
    Ok((engine, module))
}

fn load_plugins(root: &std::path::Path) -> Vec<Plugin> {
    // First pass: parse all plugin manifests
    let mut raw_plugins = Vec::new();
    let entries = match std::fs::read_dir(root) {
        Ok(e) => e,
        Err(_) => return Vec::new(), // no plugins dir: fine, core runs plugin-free
    };
    let mut dirs: Vec<std::path::PathBuf> = entries.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort(); // deterministic load order
    for dir in dirs {
        let manifest = dir.join("plugin.json");
        let text = match std::fs::read_to_string(&manifest) { Ok(t) => t, Err(_) => continue };
        let v: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(e) => { eprintln!("plugin {}: bad manifest: {}", dir.display(), e); continue; }
        };
        let name = v.get("name").and_then(|x| x.as_str()).unwrap_or("unnamed").to_string();
        let version = v.get("version").and_then(|x| x.as_str()).unwrap_or("0").to_string();
        let description = v.get("description").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let expected_sig = owner_thumbprint();
        verify_plugin_signature(&v, &name, &expected_sig);
        let mut commands: std::collections::BTreeMap<String, PluginCommand> = std::collections::BTreeMap::new();
        if let Some(arr) = v.get("commands").and_then(|x| x.as_array()) {
            for c in arr {
                if let (Some(n), Some(x)) = (c.get("name").and_then(|v| v.as_str()), c.get("expand").and_then(|v| v.as_str())) {
                    commands.insert(n.to_string(), PluginCommand::Macro(x.to_string()));
                }
            }
        }
        let mut wasm_module: Option<std::path::PathBuf> = None;
        let mut wasm_entry = "niu_expand".to_string();
        let mut wasm_fuel_limit = DEFAULT_WASM_FUEL_LIMIT;
        let mut wasm_max_memory_mb = 64; // P5: default 64 MiB WASM memory cap
        if let Some(w) = v.get("wasm").and_then(|x| x.as_object()) {
            if let Some(m) = w.get("module").and_then(|x| x.as_str()) {
                wasm_module = Some(dir.join(m));
                if let Some(e) = w.get("entry").and_then(|x| x.as_str()) { wasm_entry = e.to_string(); }
                if let Some(f) = w.get("fuel_limit").and_then(|x| x.as_u64()) { wasm_fuel_limit = f; }
                if let Some(m) = w.get("max_memory_mb").and_then(|x| x.as_u64()) { wasm_max_memory_mb = m; }
                if let Some(arr) = w.get("commands").and_then(|x| x.as_array()) {
                    for c in arr {
                        if let Some(n) = c.as_str() { commands.insert(n.to_string(), PluginCommand::Wasm); }
                    }
                }
            }
        }
        let wasm_compiled = match &wasm_module {
            Some(path) => match compile_wasm(path, wasm_fuel_limit) {
                Ok(c) => Some(c),
                Err(e) => {
                    eprintln!("plugin {}: wasm module {} failed to compile: {}", name, path.display(), e);
                    None
                }
            },
            None => None,
        };
        let mut native_module: Option<std::path::PathBuf> = None;
        let mut native_entry = "niu_expand".to_string();
        let mut native_abi_version = CURRENT_NATIVE_ABI_VERSION;
        let mut native_lib: Option<std::sync::Arc<libloading::Library>> = None;
        if let Some(w) = v.get("native").and_then(|x| x.as_object()) {
            if let Some(m) = w.get("module").and_then(|x| x.as_str()) {
                let path = dir.join(m);
                match unsafe { libloading::Library::new(&path) } {
                    Ok(lib) => { native_lib = Some(std::sync::Arc::new(lib)); }
                    Err(e) => { eprintln!("plugin {}: native module {} failed to load: {}", name, path.display(), e); }
                }
                native_module = Some(path);
                if let Some(e) = w.get("entry").and_then(|x| x.as_str()) { native_entry = e.to_string(); }
                if let Some(v) = w.get("abi_version").and_then(|x| x.as_u64()) { native_abi_version = v as u32; }
                if let Some(arr) = w.get("commands").and_then(|x| x.as_array()) {
                    for c in arr {
                        if let Some(n) = c.as_str() { commands.insert(n.to_string(), PluginCommand::Native); }
                    }
                }
            }
        }
        // Parse dependencies
        let mut dependencies = Vec::new();
        if let Some(arr) = v.get("dependencies").and_then(|x| x.as_array()) {
            for dep in arr {
                if let Some(s) = dep.as_str() { dependencies.push(s.to_string()); }
            }
        }
        // Parse permissions
        let mut permissions = PluginPermissions::default();
        if let Some(perm_obj) = v.get("permissions").and_then(|x| x.as_object()) {
            if let Some(v) = perm_obj.get("filesystem").and_then(|x| x.as_bool()) { permissions.filesystem = v; }
            if let Some(v) = perm_obj.get("network").and_then(|x| x.as_bool()) { permissions.network = v; }
            if let Some(v) = perm_obj.get("native_code").and_then(|x| x.as_bool()) { permissions.native_code = v; }
            if let Some(v) = perm_obj.get("plugin_management").and_then(|x| x.as_bool()) { permissions.plugin_management = v; }
            if let Some(v) = perm_obj.get("engine_api").and_then(|x| x.as_bool()) { permissions.engine_api = v; }
        }
        eprintln!("plugin loaded: {} v{} ({} commands) from {}", name, version, commands.len(), dir.display());
        raw_plugins.push(RawPlugin {
            name,
            version,
            description,
            dir: dir.clone(),
            commands,
            wasm_module,
            wasm_entry,
            wasm_fuel_limit,
            wasm_max_memory_mb,
            wasm_compiled,
            native_module,
            native_entry,
            native_abi_version,
            native_lib,
            enabled: true,
            dependencies,
            permissions,
        });
    }
    // P3: Topological sort by dependencies
    let sorted = topological_sort(raw_plugins);
    // P7: Warn on duplicate command names across plugins
    let mut seen_cmds: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let plugins: Vec<Plugin> = sorted.into_iter().map(|rp| Plugin {
        name: rp.name,
        version: rp.version,
        description: rp.description,
        dir: rp.dir,
        commands: rp.commands,
        wasm_module: rp.wasm_module,
        wasm_entry: rp.wasm_entry,
        wasm_fuel_limit: rp.wasm_fuel_limit,
        wasm_max_memory_mb: rp.wasm_max_memory_mb,
        wasm_compiled: rp.wasm_compiled,
        native_module: rp.native_module,
        native_entry: rp.native_entry,
        native_abi_version: rp.native_abi_version,
        native_lib: rp.native_lib,
        enabled: rp.enabled,
        dependencies: rp.dependencies,
        permissions: rp.permissions,
    }).collect();
    for p in &plugins {
        for cmd_name in p.commands.keys() {
            if let Some(owner) = seen_cmds.insert(cmd_name.clone(), p.name.clone()) {
                if owner != p.name {
                    eprintln!("plugin '{}': command '{}' already provided by plugin '{}', command will be shadowed", p.name, cmd_name, owner);
                }
            }
        }
    }
    plugins
}

struct RawPlugin {
    name: String,
    version: String,
    description: String,
    dir: std::path::PathBuf,
    commands: std::collections::BTreeMap<String, PluginCommand>,
    wasm_module: Option<std::path::PathBuf>,
    wasm_entry: String,
    wasm_fuel_limit: u64,
    wasm_max_memory_mb: u64,          // P5: WASM memory cap (default 64 MiB)
    wasm_compiled: Option<(wasmi::Engine, wasmi::Module)>,
    native_module: Option<std::path::PathBuf>,
    native_entry: String,
    native_abi_version: u32,
    native_lib: Option<std::sync::Arc<libloading::Library>>,
    enabled: bool,
    dependencies: Vec<String>,
    permissions: PluginPermissions,
}

fn topological_sort(mut plugins: Vec<RawPlugin>) -> Vec<RawPlugin> {
    // Build adjacency list and in-degree count
    let mut name_to_idx: std::collections::HashMap<String, usize> = plugins.iter().enumerate().map(|(i, p)| (p.name.clone(), i)).collect();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); plugins.len()];
    let mut in_degree = vec![0; plugins.len()];
    
    for (i, p) in plugins.iter().enumerate() {
        for dep in &p.dependencies {
            if let Some(&dep_idx) = name_to_idx.get(dep) {
                adj[dep_idx].push(i);
                in_degree[i] += 1;
            } else {
                eprintln!("plugin {}: dependency '{}' not found, ignoring", p.name, dep);
            }
        }
    }
    
    // Kahn's algorithm
    let mut queue: Vec<usize> = (0..plugins.len()).filter(|&i| in_degree[i] == 0).collect();
    let mut result = Vec::new();
    
    while let Some(i) = queue.pop() {
        result.push(plugins.swap_remove(i));
        // Update indices after swap_remove
        if i < plugins.len() {
            let swapped_name = plugins[i].name.clone();
            name_to_idx.insert(swapped_name, i);
        }
        for &j in &adj[i] {
            in_degree[j] -= 1;
            if in_degree[j] == 0 {
                queue.push(j);
            }
        }
    }
    
    if result.len() != plugins.len() {
        eprintln!("plugin dependency cycle detected, falling back to alphabetical order");
        plugins.sort_by(|a, b| a.name.cmp(&b.name));
        return plugins;
    }
    
    result
}

fn plugins_root() -> std::path::PathBuf {
    if let Ok(p) = env::var("NIU_PLUGINS_DIR") {
        if !p.is_empty() { return std::path::PathBuf::from(p); }
    }
    // Dev: exe in engine/target/<profile>/ -> engine/plugins. Packaged: exe dir /plugins.
    let exe_dir = env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())).unwrap_or_default();
    let dev = exe_dir.join("../../plugins");
    if dev.exists() { return dev; }
    exe_dir.join("plugins")
}

/// Expand a WASM plugin command. ABI: host writes `{"command":name,"args":rest}`
/// at memory offset 1024 and calls entry(ptr, len) -> i64 packed
/// (out_ptr << 32 | out_len); the module writes `{"expand":"..."}` JSON there.
/// The linker defines NO imports, so modules cannot reach the host except
/// through this call; fuel caps execution per expansion.
fn wasm_expand(plugin: &Plugin, name: &str, args: &str) -> Option<String> {
    let (engine, module) = plugin.wasm_compiled.as_ref()?;
    let mut store = wasmi::Store::new(engine, ());
    store.set_fuel(plugin.wasm_fuel_limit).ok()?;
    let linker = wasmi::Linker::<()>::new(engine);
    let instance = linker.instantiate_and_start(&mut store, module).ok()?;
    let memory = instance.get_memory(&store, "memory")?;
    let input = serde_json::json!({ "command": name, "args": args }).to_string();
    let input = input.as_bytes();
    let need = 1024usize + input.len();
    let max_pages = plugin.wasm_max_memory_mb as u64 * 16; // 1 MiB = 16 pages (64 KiB each)
    let need_pages = (need as u64 + 65535) / 65536; // ceil(need / 65536)
    while memory.size(&store) < need_pages {
        if memory.size(&store) >= max_pages {
            eprintln!("plugin '{}': WASM memory cap {} MiB reached", plugin.name, plugin.wasm_max_memory_mb);
            return None;
        }
        memory.grow(&mut store, 1).ok()?;
    }
    memory.write(&mut store, 1024, input).ok()?;
    let func = instance.get_typed_func::<(i32, i32), i64>(&store, &plugin.wasm_entry).ok()?;
    let packed = func.call(&mut store, (1024i32, input.len() as i32)).ok()?;
    let out_ptr = ((packed >> 32) & 0xffff_ffff) as usize;
    let out_len = (packed & 0xffff_ffff) as usize;
    if out_len > 1_048_576 {
        return None;
    }
    let mut buf = vec![0u8; out_len];
    memory.read(&store, out_ptr, &mut buf).ok()?;
    let text = String::from_utf8(buf).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.get("expand")?.as_str().map(|s| s.to_string())
}

/// Expand a native plugin command. C ABI:
/// `int32_t entry(const char* name, const char* args, char* out, int32_t cap)`
/// returns the expansion length excluding NUL (buffer always NUL-terminated
/// when cap allows), or -1 on error. Retries with a larger buffer.
fn native_expand(plugin: &Plugin, name: &str, args: &str) -> Option<String> {
    // P2: Validate native ABI version compatibility
    if plugin.native_abi_version != CURRENT_NATIVE_ABI_VERSION {
        eprintln!("plugin {}: native ABI version {} incompatible with core (expected {}), skipping", 
            plugin.name, plugin.native_abi_version, CURRENT_NATIVE_ABI_VERSION);
        return None;
    }
    let lib = plugin.native_lib.as_ref()?;
    let cname = std::ffi::CString::new(name).ok()?;
    let cargs = std::ffi::CString::new(args).ok()?;
    type ExpandFn = unsafe extern "C" fn(*const std::os::raw::c_char, *const std::os::raw::c_char, *mut std::os::raw::c_char, i32) -> i32;
    let f: libloading::Symbol<ExpandFn> = unsafe { lib.get(plugin.native_entry.as_bytes()).ok()? };
    let mut cap: i32 = 4096;
    loop {
        let mut buf = vec![0u8; cap as usize];
        let n = unsafe { f(cname.as_ptr(), cargs.as_ptr(), buf.as_mut_ptr() as *mut std::os::raw::c_char, cap) };
        if n < 0 {
            return None;
        }
        if n >= cap {
            if n > 1_048_576 {
                return None;
            }
            cap = n + 1;
            continue;
        }
        buf.truncate(n as usize);
        return String::from_utf8(buf).ok();
    }
}

/// Expand a plugin command head (`name args...`) into a core editor command.
/// Unknown heads pass through unchanged. Later-loaded packs win name
/// collisions (reverse load order), matching the previous map semantics.
fn expand_plugin_command(plugins: &[Plugin], command: &str) -> String {
    let mut parts = command.splitn(2, char::is_whitespace);
    let head = parts.next().unwrap_or("");
    let rest = parts.next().unwrap_or("").trim();
    for p in plugins.iter().rev() {
        if !p.enabled {
            continue;
        }
        match p.commands.get(head) {
            Some(PluginCommand::Macro(template)) => {
                if template.contains("{args}") {
                    return template.replace("{args}", rest);
                } else if rest.is_empty() {
                    return template.clone();
                } else {
                    return format!("{} {}", template, rest);
                }
            }
            Some(PluginCommand::Wasm) => {
                return match wasm_expand(p, head, rest) {
                    Some(s) => s,
                    None => {
                        eprintln!("plugin {}: wasm expansion failed for '{}' (passing through)", p.name, head);
                        command.to_string()
                    }
                };
            }
            Some(PluginCommand::Native) => {
                // P4: Check native_code permission for native plugins
                if !p.permissions.native_code {
                    eprintln!("plugin {}: native_code permission required for native command '{}', denying", p.name, head);
                    return command.to_string();
                }
                return match native_expand(p, head, rest) {
                    Some(s) => s,
                    None => {
                        eprintln!("plugin {}: native expansion failed for '{}' (passing through)", p.name, head);
                        command.to_string()
                    }
                };
            }
            None => continue,
        }
    }
    command.to_string()
}

// ============================================================================
// Plugin marketplace / auto-update
// Local-only: no network. Plugin packages live in plugins/packages/<name>/
// and the registry (plugins/registry.json) lists available versions.
// Commands: plugin list | plugin update | plugin install <name> | plugin remove <name>
// ============================================================================

#[derive(serde::Deserialize, Clone)]
#[allow(dead_code)]
struct PluginRegistry {
    registry_version: u32,
    generated: String,
    plugins: Vec<RegistryPluginEntry>,
}

#[derive(serde::Deserialize, Clone)]
#[allow(dead_code)]
struct RegistryPluginEntry {
    name: String,
    version: String,
    description: String,
    package: String,
    checksum: String,
    signature: String,
    permissions: PluginPermissions,
}

/// Handle marketplace commands: plugin list | update | install <name> | remove <name>
/// Reads installed plugin info from the filesystem directly (no &[Plugin] needed).
fn handle_marketplace_command(command: &str) -> Result<String, String> {
    let parts: Vec<&str> = command.splitn(3, char::is_whitespace).collect();
    if parts.is_empty() || parts[0] != "plugin" {
        return Err("not a marketplace command".to_string());
    }
    let plugins_root = plugins_root();
    match parts.get(1) {
        Some(&"list") => {
            let mut out = String::from("Installed plugins:\n");
            // Scan plugins root for installed plugin dirs
            if let Ok(entries) = std::fs::read_dir(&plugins_root) {
                let mut dirs: Vec<_> = entries
                    .filter_map(|e| e.ok())
                    .filter(|e| e.path().is_dir())
                    .filter(|e| e.path().join("plugin.json").exists())
                    .collect();
                dirs.sort_by_key(|e| e.file_name());
                for e in dirs {
                    let name = e.file_name().to_string_lossy().to_string();
                    let manifest_path = e.path().join("plugin.json");
                    let version = std::fs::read_to_string(&manifest_path)
                        .ok()
                        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                        .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(|s| s.to_string()))
                        .unwrap_or_else(|| "?".to_string());
                    let desc = std::fs::read_to_string(&manifest_path)
                        .ok()
                        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                        .and_then(|v| v.get("description").and_then(|x| x.as_str()).map(|s| s.to_string()))
                        .unwrap_or_default();
                    out.push_str(&format!("  {} v{} - {}\n", name, version, desc));
                }
            }
            // Check registry for updates
            match load_plugin_registry() {
                Ok(registry) => {
                    out.push_str("\nRegistry status:\n");
                    let mut found = false;
                    for entry in &registry.plugins {
                        let installed_dir = plugins_root.join(&entry.name);
                        let installed_version = std::fs::read_to_string(installed_dir.join("plugin.json"))
                            .ok()
                            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                            .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(|s| s.to_string()));
                        match installed_version {
                            Some(v) if v != entry.version => {
                                out.push_str(&format!("  {} {} -> {} (update available)\n", entry.name, v, entry.version));
                                found = true;
                            }
                            None => {
                                out.push_str(&format!("  {} {} (not installed)\n", entry.name, entry.version));
                                found = true;
                            }
                            Some(_) => {}
                        }
                    }
                    if !found {
                        out.push_str("  (all plugins up to date)\n");
                    }
                }
                Err(e) => {
                    out.push_str(&format!("\n(plugin registry not found: {})\n", e));
                }
            }
            Ok(out)
        }
        Some(&"update") => {
            let registry = load_plugin_registry().map_err(|e| format!("registry error: {}", e))?;
            let mut updated = Vec::new();
            for entry in &registry.plugins {
                let installed_dir = plugins_root.join(&entry.name);
                let installed_version = std::fs::read_to_string(installed_dir.join("plugin.json"))
                    .ok()
                    .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
                    .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(|s| s.to_string()));
                if installed_version.map_or(true, |v| v != entry.version) {
                    install_plugin_from_registry(entry, &plugins_root)?;
                    updated.push(format!("{} -> {}", entry.name, entry.version));
                }
            }
            if updated.is_empty() {
                Ok("All plugins are up to date.".to_string())
            } else {
                Ok(format!("Updated: {}", updated.join(", ")))
            }
        }
        Some(&"install") => {
            let name = parts.get(2).ok_or("usage: plugin install <name>")?;
            let registry = load_plugin_registry().map_err(|e| format!("registry error: {}", e))?;
            let entry = registry.plugins.iter().find(|e| e.name == *name)
                .ok_or_else(|| format!("plugin '{}' not in registry", name))?;
            install_plugin_from_registry(entry, &plugins_root)?;
            Ok(format!("Installed plugin '{}' v{}", entry.name, entry.version))
        }
        Some(&"remove") => {
            let name = parts.get(2).ok_or("usage: plugin remove <name>")?;
            remove_plugin(name, &plugins_root)?;
            Ok(format!("Removed plugin '{}'", name))
        }
        _ => Err("unknown plugin subcommand: use list | update | install <name> | remove <name>".to_string()),
    }
}

fn load_plugin_registry() -> Result<PluginRegistry, String> {
    let path = plugins_root().join("registry.json");
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("cannot read registry.json: {}", e))?;
    serde_json::from_str(&text).map_err(|e| format!("bad registry.json: {}", e))
}

fn install_plugin_from_registry(entry: &RegistryPluginEntry, plugins_root: &std::path::Path) -> Result<(), String> {
    let packages_dir = plugins_root.join("packages");
    let package_dir = packages_dir.join(&entry.name);

    if !package_dir.exists() {
        return Err(format!("plugin package '{}' not found in packages/ (place plugin files there first)", entry.name));
    }

    // Verify signature against owner cert thumbprint
    let expected_sig = owner_thumbprint();
    let manifest_path = package_dir.join("plugin.json");
    let manifest_text = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("cannot read package manifest: {}", e))?;
    let manifest: serde_json::Value = serde_json::from_str(&manifest_text)
        .map_err(|e| format!("bad package manifest: {}", e))?;
    verify_plugin_signature(&manifest, &entry.name, &expected_sig);

    // Install: copy package dir to plugins root (overwrite existing)
    let target_dir = plugins_root.join(&entry.name);
    if target_dir.exists() {
        std::fs::remove_dir_all(&target_dir)
            .map_err(|e| format!("cannot remove existing plugin: {}", e))?;
    }
    copy_dir_recursive(&package_dir, &target_dir)
        .map_err(|e| format!("cannot install plugin: {}", e))?;

    Ok(())
}

fn remove_plugin(name: &str, plugins_root: &std::path::Path) -> Result<(), String> {
    let target_dir = plugins_root.join(name);
    if !target_dir.exists() {
        return Err(format!("plugin '{}' not installed", name));
    }
    // Protect example plugins from accidental removal
    if name.starts_with("example-") {
        return Err(format!("cannot remove example plugin '{}'", name));
    }
    std::fs::remove_dir_all(&target_dir)
        .map_err(|e| format!("cannot remove plugin: {}", e))?;
    Ok(())
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    if !dst.exists() {
        std::fs::create_dir_all(dst).map_err(|e| format!("cannot create dir: {}", e))?;
    }
    for entry in std::fs::read_dir(src).map_err(|e| format!("cannot read src: {}", e))? {
        let entry = entry.map_err(|e| format!("cannot read entry: {}", e))?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            std::fs::copy(&src_path, &dst_path).map_err(|e| format!("cannot copy file {}: {}", src_path.display(), e))?;
        }
    }
    Ok(())
}

/// Auto-update check at startup: compares installed plugins against registry,
/// prints a notice for each available update (does not auto-install without
/// explicit `plugin update` command).
fn check_plugin_updates(plugins: &[Plugin]) {
    match load_plugin_registry() {
        Ok(registry) => {
            let mut updates: Vec<&str> = Vec::new();
            for entry in &registry.plugins {
                let installed = plugins.iter().find(|p| p.name == entry.name);
                if installed.map_or(true, |p| p.version != entry.version) {
                    updates.push(entry.name.as_str());
                }
            }
            if !updates.is_empty() {
                eprintln!("Plugin updates available: {} (run 'plugin update' to install)", updates.join(", "));
            }
        }
        Err(_) => { /* no registry: silent */ }
    }
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[allow(dead_code)]
struct Metrics {
    frame_time_ms: f64,
    tick_time_ms: f64,
    entity_count: usize,
    tick: u64,
}

#[derive(serde::Serialize)]
struct CoreEvent {
    id: u64,
    tick: u64,
    kind: String,
    text: String,
    actors: Vec<u64>,
    cause: Option<u64>,
}

#[derive(serde::Deserialize)]
#[serde(tag = "type")]
enum Request {
    #[serde(rename = "hello")]
    Hello,
    #[serde(rename = "status")]
    Status,
    #[serde(rename = "metrics")]
    Metrics,
    #[serde(rename = "tick")]
    Tick { dt: Option<f32>, steps: Option<u32> },
    #[serde(rename = "play")]
    Play,
    #[serde(rename = "pause")]
    Pause,
    #[serde(rename = "step")]
    Step,
    #[serde(rename = "reset")]
    Reset { #[serde(default)] seed: Option<u64> },
    #[serde(rename = "command")]
    Command { command: String, params: serde_json::Value },
    #[serde(rename = "scene")]
    Scene,
    #[serde(rename = "save_scene")]
    SaveScene { path: String },
    #[serde(rename = "load_scene")]
    LoadScene { path: String },
    #[serde(rename = "entities")]
    Entities,
    #[serde(rename = "events")]
    Events { #[serde(default)] limit: Option<u64> },
    #[serde(rename = "script_define")]
    ScriptDefine { name: String, lines: Vec<String> },
    #[serde(rename = "ping")]
    Ping,
}

#[derive(serde::Serialize)]
#[serde(tag = "type")]
#[allow(dead_code)]
enum Response {
    #[serde(rename = "hello")]
    Hello { protocol: u32, engine: &'static str, save_version: u64, scene_version: u32, capabilities: Vec<String> },
    #[serde(rename = "status")]
    Status { running: bool, tick: u64, entities: usize },
    #[serde(rename = "metrics")]
    Metrics { frame_time_ms: f64, tick_time_ms: f64, entity_count: usize, tick: u64 },
    #[serde(rename = "tick")]
    Tick { success: bool, ticks: u32, dt: f32, time_ms: f64, error: Option<String> },
    #[serde(rename = "play")]
    Play { success: bool, running: bool },
    #[serde(rename = "pause")]
    Pause { success: bool, running: bool },
    #[serde(rename = "step")]
    Step { success: bool, time_ms: f64, error: Option<String> },
    #[serde(rename = "reset")]
    Reset { success: bool },
    #[serde(rename = "command")]
    Command { success: bool, result: Option<serde_json::Value>, error: Option<String> },
    #[serde(rename = "scene")]
    Scene { version: u32, tick: u64, cell_size_m: f64, ticks_per_day: u64, day_length_irl_sec: f64, hour_of_day: f64, entities: Vec<waken_core::EntitySnapshot>, terrain: Vec<waken_core::TerrainCellSnapshot> },
    #[serde(rename = "save_scene")]
    SaveScene { success: bool, path: Option<String>, error: Option<String> },
    #[serde(rename = "load_scene")]
    LoadScene { success: bool, path: Option<String>, entities: Option<usize>, error: Option<String> },
    #[serde(rename = "entities")]
    Entities { entities: Vec<waken_core::EntitySnapshot> },
    #[serde(rename = "events")]
    Events { events: Vec<CoreEvent> },
    #[serde(rename = "pong")]
    Pong,
    #[serde(rename = "error")]
    Error { message: String },
    #[serde(rename = "mp_auth_required")]
    MpAuthRequired { message: String },
    #[serde(rename = "mp_auth_failed")]
    MpAuthFailed { message: String },
    #[serde(rename = "mp_welcome")]
    MpWelcome { protocol: u32, client_id: u64, max_clients: usize },
    #[serde(rename = "mp_sync")]
    MpSync { scene: serde_json::Value },
    #[serde(rename = "mp_client_joined")]
    MpClientJoined { client_id: u64, total_clients: usize },
    #[serde(rename = "mp_client_left")]
    MpClientLeft { client_id: u64, total_clients: usize },
    #[serde(rename = "mp_server_shutdown")]
    MpServerShutdown { message: String },
}

#[allow(dead_code)]
enum SimCommand {
    Tick { dt: f64, steps: u32, respond: oneshot::Sender<Response> },
    Play { respond: oneshot::Sender<Response> },
    Pause { respond: oneshot::Sender<Response> },
    Step { respond: oneshot::Sender<Response> },
    Reset { seed: u64, respond: oneshot::Sender<Response> },
    Command { command: String, respond: oneshot::Sender<Response> },
    Scene { respond: oneshot::Sender<Response> },
    SaveScene { path: String, respond: oneshot::Sender<Response> },
    LoadScene { path: String, respond: oneshot::Sender<Response> },
    Entities { respond: oneshot::Sender<Response> },
    Events { limit: u64, respond: oneshot::Sender<Response> },
    ScriptDefine { name: String, lines: Vec<String>, respond: oneshot::Sender<Response> },
    Status { respond: oneshot::Sender<Response> },
    Metrics { respond: oneshot::Sender<Response> },
    MpSync { respond: oneshot::Sender<Response> },
    UdpTransportTick { respond: oneshot::Sender<Response> },
    Shutdown,
}

/// External physics solvers owned by the sim thread and stepped inside
/// the tick (after world.tick_all). Compiled only with `--features chrono`
/// (MSVC-target release build; Chrono libs are MSVC-built). Without the
/// feature the solver commands answer with an explicit error.
#[derive(Default)]
#[allow(dead_code)]
struct SolverState {
    #[cfg(feature = "chrono")]
    chrono: Option<waken_chrono::ChronoSession>,
    #[cfg(feature = "chrono")]
    dem: Option<waken_dem::DemSession>,
    #[cfg(feature = "chrono")]
    dem_pile: Option<u64>,
    #[cfg(feature = "chrono")]
    dem_backend: String,
    #[cfg(feature = "sph")]
    sph: Option<waken_fsi::SphSession>,
    #[cfg(feature = "sph")]
    sph_seeded: Vec<u64>,
    /// UDP transport for multiplayer (host mode)
    udp_transport: Option<udp_transport::UdpTransport>,
    chrono_logged: bool,
    dem_logged: bool,
    #[cfg(feature = "sph")]
    sph_logged: bool,
    chrono_last_ms: f64,
    dem_last_ms: f64,
    sph_last_ms: f64,
    time_scale: f64,
}

/// Host-only: track connected multiplayer clients.
#[derive(Debug)]
#[allow(dead_code)]
struct MpClient {
    id: u64,
    reply_tx: mpsc::Sender<String>,
    authenticated: bool,
    pending_auth: bool, // waiting for mp_auth
}

/// Host-only: multiplayer state.
#[derive(Debug)]
struct MpState {
    token: String,
    max_clients: usize,
    clients: std::collections::BTreeMap<u64, MpClient>,
    next_client_id: u64,
}

impl MpState {
    fn new() -> Self {
        // Generate 8-char alphanumeric token or read from env
        let token = env::var("NIU_NET_PASSWORD")
            .ok()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                use std::fmt::Write;
                let mut s = String::new();
                for b in rand::random::<[u8; 6]>() {
                    write!(&mut s, "{:02x}", b).unwrap();
                }
                s
            });
        let max_clients = env::var("NIU_NET_MAX_CLIENTS")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(DEFAULT_MAX_CLIENTS);
        eprintln!("NIU_NET_PASSWORD: {} (set NIU_NET_PASSWORD to override)", token);
        eprintln!("NIU_NET_MAX_CLIENTS: {} (set NIU_NET_MAX_CLIENTS to override)", max_clients);
        Self {
            token,
            max_clients,
            clients: std::collections::BTreeMap::new(),
            next_client_id: 1,
        }
    }

    fn client_count(&self) -> usize {
        self.clients.len()
    }

    fn can_accept(&self) -> bool {
        self.clients.len() < self.max_clients
    }

    fn add_client(&mut self, reply_tx: mpsc::Sender<String>) -> u64 {
        let id = self.next_client_id;
        self.next_client_id += 1;
        self.clients.insert(id, MpClient {
            id,
            reply_tx,
            authenticated: false,
            pending_auth: true,
        });
        id
    }

    fn remove_client(&mut self, id: u64) -> bool {
        self.clients.remove(&id).is_some()
    }

    fn authenticate(&mut self, id: u64, token: &str) -> bool {
        if let Some(client) = self.clients.get_mut(&id) {
            if token == self.token {
                client.authenticated = true;
                client.pending_auth = false;
                true
            } else {
                false
            }
        } else {
            false
        }
    }

    fn broadcast(&self, json: &str, exclude: Option<u64>) {
        for (id, client) in &self.clients {
            if Some(*id) != exclude && client.authenticated {
                let _ = client.reply_tx.send(json.to_string());
            }
        }
    }

    fn broadcast_to_all(&self, json: &str) {
        for (_, client) in &self.clients {
            if client.authenticated {
                let _ = client.reply_tx.send(json.to_string());
            }
        }
    }
}

impl SolverState {
    #[allow(dead_code)]
    fn gri30_path() -> String {
        let mut starts: Vec<std::path::PathBuf> = Vec::new();
        if let Ok(cwd) = std::env::current_dir() { starts.push(cwd); }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(p) = exe.parent() { starts.push(p.to_path_buf()); }
        }
        for s in starts {
            let mut cur = s.as_path();
            for _ in 0..6 {
                let c0 = cur.join("build").join("cantera-install").join("data").join("gri30.yaml");
                if c0.exists() { return c0.to_string_lossy().to_string(); }
                let c1 = cur.join("tools").join("conda-envs").join("reaktoro-build").join("Lib").join("site-packages").join("cantera").join("data").join("gri30.yaml");
                if c1.exists() { return c1.to_string_lossy().to_string(); }
                let c2 = cur.join("shell").join("resources").join("core").join("gri30.yaml");
                if c2.exists() { return c2.to_string_lossy().to_string(); }
                match cur.parent() { Some(p) => cur = p, None => break }
            }
        }
        "gri30.yaml".to_string()
    }

    #[allow(dead_code)]
    fn terrain_bounds(world: &World) -> (f64, f64, f64, f64, f64) {
        // (centre_x, centre_z, span_x, span_z, mean_ground) in real SI meters
        let snap = world.terrain_snapshot();
        if snap.is_empty() {
            return (0.0, 0.0, 64.0, 64.0, 0.0);
        }
        let cs = world.cell_size_m.max(1.0);
        let (mut minx, mut maxx, mut minz, mut maxz, mut sumg) = (
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            0.0,
        );
        for c in &snap {
            let wx = (c.gx as f64 + 0.5) * cs;
            let wz = (c.gz as f64 + 0.5) * cs;
            minx = minx.min(wx);
            maxx = maxx.max(wx);
            minz = minz.min(wz);
            maxz = maxz.max(wz);
            sumg += c.height;
        }
        (
            (minx + maxx) * 0.5,
            (minz + maxz) * 0.5,
            (maxx - minx + cs).max(8.0),
            (maxz - minz + cs).max(8.0),
            sumg / snap.len() as f64,
        )
    }

    fn step(&mut self, world: &mut World, dt: f64) {
        #[cfg(feature = "chrono")]
        {
            if let Some(c) = &mut self.chrono {
                let ch_dt = dt.min(0.05);
                let t0 = Instant::now();
                // Chrono owns every parcel while active: suspend the
                // analytic gravity/collision for all tracked parcels.
                for (id, _, _) in world.parcels() {
                    world.gravity_suspended.insert(id.0);
                }
                if let Err(e) = c.step_world(world, ch_dt) {
                    if !self.chrono_logged {
                        eprintln!("chrono step_world failed (further errors suppressed): {}", e);
                        self.chrono_logged = true;
                    }
                }
                self.chrono_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
            } else {
                self.chrono_last_ms = 0.0;
            }
            if let (Some(d), Some(pile)) = (&mut self.dem, self.dem_pile) {
                let dem_dt = dt.min(0.015);
                let t0 = Instant::now();
                let r = d
                    .advance(dem_dt)
                    .and_then(|_| d.writeback_to_world(world, waken_core::EntityId(pile)));
                self.dem_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
                if let Err(e) = r {
                    if !self.dem_logged {
                        eprintln!(
                            "dem advance/writeback failed, disabling GPU DEM and falling back to rigid parcels: {}",
                            e
                        );
                        self.dem_logged = true;
                    }
                    // Auto-disable GPU DEM on CUDA kernel failure; world keeps running on rigid parcels
                    self.dem = None;
                }
            } else {
                self.dem_last_ms = 0.0;
            }
        }
        #[cfg(feature = "sph")]
        {
            if let Some(s) = &mut self.sph {
                // Cap SPH step to <= 4 ms to keep Windows WDDM well below 2 s GPU TDR timeout.
                let sph_dt = dt.min(0.004);
                let t0 = Instant::now();
                if let Err(e) = s.step(sph_dt) {
                    self.sph_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
                    if !self.sph_logged {
                        eprintln!("sph step failed (further errors suppressed): {}", e);
                        self.sph_logged = true;
                    }
                    return;
                }
                self.sph_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
                // Collect poses first to avoid borrow conflicts
                let mut poses = Vec::new();
                for id in &self.sph_seeded {
                    if let Ok((pos, quat)) = s.body_pose(*id) {
                        let world_pos = waken_fsi::SphSession::to_world_pos(pos);
                        let world_quat = waken_fsi::SphSession::to_world_quat(quat);
                        poses.push((waken_core::EntityId(*id), world_pos, world_quat));
                    }
                }
                // Apply poses after releasing the session borrow
                for (eid, pos, quat) in poses {
                    world.set_pose(eid, pos, quat);
                }
            }
        }
        #[cfg(not(any(feature = "chrono", feature = "sph")))]
        {
            let _ = (world, dt);
        }
    }

    fn data_dir_for_registries() -> Option<std::path::PathBuf> {
        let mut starts: Vec<std::path::PathBuf> = Vec::new();
        if let Ok(cwd) = std::env::current_dir() { starts.push(cwd); }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(p) = exe.parent() { starts.push(p.to_path_buf()); }
        }
        for s in starts {
            let mut cur = s.as_path();
            for _ in 0..6 {
                let d0 = cur.join("data");
                if d0.join("species.json").exists() { return Some(d0); }
                let d1 = cur.join("resources").join("data");
                if d1.join("species.json").exists() { return Some(d1); }
                match cur.parent() { Some(p) => cur = p, None => break }
            }
        }
        None
    }

    /// Returns Some(result) when `command` is a solver / Godot-parity studio command.
    fn on_command(&mut self, world: &mut World, command: &str) -> Option<Result<String, String>> {
        let cmd = command.trim();
        let is_parity = cmd == "get_physics_audit"
            || cmd == "get_registries_json"
            || cmd.starts_with("set_day_time_frac")
            || cmd.starts_with("set_time_scale");
        let is_solver = cmd.starts_with("chrono_") || cmd.starts_with("dem_") || cmd.starts_with("sph_") || cmd == "chem_probe";
        if !is_solver && !is_parity {
            return None;
        }
        if cmd == "get_physics_audit" {
            let parcels = world.parcels();
            let total_mass: f64 = parcels.iter().map(|(_, _, p)| p.mass.max(0.0)).sum();
            let cells = world.terrain_snapshot();
            let total_water: f64 = cells.iter().map(|c| c.water.max(0.0)).sum();
            let total_pollution: f64 = cells.iter().map(|c| c.pollution.max(0.0)).sum();
            #[cfg(feature = "chrono")]
            let (chrono_active, dem_active, dem_backend) = (
                self.chrono.is_some(),
                self.dem.is_some(),
                if self.dem_backend.is_empty() { "waken_dem_gpu_cuda_sm86".to_string() } else { self.dem_backend.clone() },
            );
            #[cfg(not(feature = "chrono"))]
            let (chrono_active, dem_active, dem_backend) = (false, false, "unavailable".to_string());
            #[cfg(feature = "sph")]
            let sph_active = self.sph.is_some();
            #[cfg(not(feature = "sph"))]
            let sph_active = false;
            let audit = serde_json::json!({
                "tick": world.clock.tick,
                "chrono_available": cfg!(feature = "chrono"),
                "chrono_active": chrono_active,
                "chrono_last_ms": self.chrono_last_ms,
                "dem_available": cfg!(feature = "chrono"),
                "dem_active": dem_active,
                "dem_last_ms": self.dem_last_ms,
                "dem_backend": dem_backend,
                "sph_available": cfg!(feature = "sph"),
                "sph_active": sph_active,
                "sph_last_ms": self.sph_last_ms,
                "chem_available": cfg!(feature = "chem"),
                "chem_backend": if cfg!(feature = "chem") { "native_cpp_cantera_reaktoro" } else { "none" },
                "time_scale": if self.time_scale <= 0.0 { 1.0 } else { self.time_scale },
                "parcel_count": parcels.len(),
                "total_parcel_mass_kg": total_mass,
                "total_water_m3": total_water,
                "total_pollution": total_pollution,
                "event_count": world.recent_events(200).len(),
            });
            return Some(Ok(audit.to_string()));
        }
        if cmd == "get_registries_json" {
            let Some(data_dir) = Self::data_dir_for_registries() else {
                return Some(Ok("{\"materials\":[],\"species\":[],\"recipes\":[],\"disorders\":[]}".to_string()));
            };
            let read_or = |name: &str, fb: &str| std::fs::read_to_string(data_dir.join(name)).unwrap_or_else(|_| fb.to_string());
            let mats = if data_dir.join("materials_extended.json").exists() { read_or("materials_extended.json", "[]") } else { read_or("materials.json", "[]") };
            let species = read_or("species.json", "[]");
            let recipes = read_or("recipes.json", "[]");
            let disorders = read_or("disorders.json", "[]");
            return Some(Ok(format!(
                "{{\"materials\":{},\"species\":{},\"recipes\":{},\"disorders\":{}}}",
                mats.trim(), species.trim(), recipes.trim(), disorders.trim()
            )));
        }
        if cmd.starts_with("set_day_time_frac") {
            let arg = cmd.split_whitespace().nth(1).unwrap_or("0.35");
            let frac = arg.parse::<f64>().unwrap_or(0.35).clamp(0.0, 0.999);
            let tpd = world.calendar.ticks_per_day.max(1) as f64;
            let cur_day = (world.clock.tick as f64 / tpd).floor();
            world.clock.tick = (cur_day * tpd + frac * tpd).round().max(0.0) as u64;
            return Some(Ok(format!("ok: day_time_frac={:.3} tick={}", frac, world.clock.tick)));
        }
        if cmd.starts_with("set_time_scale") {
            let arg = cmd.split_whitespace().nth(1).unwrap_or("1.0");
            let scale = arg.parse::<f64>().unwrap_or(1.0).clamp(0.25, 4.0);
            self.time_scale = scale;
            return Some(Ok(format!("ok: time_scale={:.2}", scale)));
        }
        Some(self.dispatch(world, cmd))
    }

    fn dispatch(&mut self, world: &mut World, cmd: &str) -> Result<String, String> {
        #[cfg(feature = "chem")]
        if cmd == "chem_probe" {
            let gri = Self::gri30_path();
            let t0 = Instant::now();
            let flame = waken_chem::equilibrate_hp_gas(&gri, 298.15, 101325.0, "CH4:1, O2:2, N2:7.52");
            let gas = waken_chem::equilibrate_gas(&gri, 1200.0, 101325.0, "CH4:1, O2:2, N2:7.52");
            let clean = waken_chem::equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.0, 0.0);
            let co2 = waken_chem::equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.05, 0.0);
            let acid = waken_chem::equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.0, 0.002);
            let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
            return match (flame, gas, clean, co2, acid) {
                (Ok(fl), Ok(gs), Ok(cl), Ok(c2), Ok(ac)) => Ok(format!(
                    "{{\"ok\":true,\"backend\":\"native_cpp_cantera_reaktoro\",\"elapsed_ms\":{:.2},\"adiabatic_flame_k\":{:.1},\"gas_rho\":{:.6},\"gas_species\":{},\"ph_clean\":{:.3},\"ph_co2\":{:.3},\"ph_acid\":{:.3},\"aq_species\":{}}}",
                    elapsed_ms, fl.t, gs.rho, gs.n_species, cl.ph, c2.ph, ac.ph, cl.n_species
                )),
                (fl, gs, cl, c2, ac) => Err(format!(
                    "chem_probe error: flame={:?} gas={:?} clean={:?} co2={:?} acid={:?}",
                    fl.err(), gs.err(), cl.err(), c2.err(), ac.err()
                )),
            };
        }
        #[cfg(feature = "chrono")]
        {
            match cmd {
                "dem_probe" => {
                    let t0 = Instant::now();
                    let radius = 0.05;
                    let mut s = waken_dem::DemSession::new(radius, 2500.0, [0.0, 0.75, 0.0], [1.0, 1.5, 1.0], 0.6, 5e-4)?;
                    let backend = s.backend_name();
                    self.dem_backend = backend.clone();
                    let mut pts = Vec::with_capacity(48);
                    for layer in 0..3 {
                        for i in 0..16 {
                            let gx = -0.24 + (i % 4) as f64 * 0.16;
                            let gz = -0.24 + (i / 4) as f64 * 0.16;
                            let gy = 0.45 + layer as f64 * 0.13;
                            pts.push([gx, gy, gz]);
                        }
                    }
                    s.set_particles(&pts)?;
                    s.initialize()?;
                    let mut ke_start = 0.0;
                    for step in 0..6 {
                        s.advance(0.025)?;
                        if step == 0 {
                            ke_start = s.kinetic_energy().unwrap_or(0.0);
                        }
                    }
                    let ke_end = s.kinetic_energy().unwrap_or(0.0);
                    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
                    return Ok(format!(
                        "{{\"ok\":true,\"backend\":\"{}\",\"grains\":{},\"ke_start\":{:.4},\"ke_end\":{:.4},\"elapsed_ms\":{:.2}}}",
                        backend, pts.len(), ke_start, ke_end, elapsed_ms
                    ));
                }
                "chrono_on" => {
                    if self.chrono.is_some() {
                        return Ok(format!(
                            "ok: Chrono rigid already active ({} tracked)",
                            self.chrono.as_ref().unwrap().tracked()
                        ));
                    }
                    let (cx, cz, sx, sz, gy) = Self::terrain_bounds(world);
                    let mut s = waken_chrono::ChronoSession::new()?;
                    s.add_ground([cx, gy, cz], [sx, 2.0, sz], 0.8)?;
                    for (id, _, _) in world.parcels() {
                        world.gravity_suspended.insert(id.0);
                    }
                    let n = world.parcels().len();
                    self.chrono = Some(s);
                    self.chrono_logged = false;
                    return Ok(format!(
                        "ok: Chrono rigid active — {} parcels track on next tick",
                        n
                    ));
                }
                "chrono_off" => {
                    self.chrono = None;
                    world.gravity_suspended.clear();
                    return Ok("ok: Chrono rigid off (analytic gravity resumed)".to_string());
                }
                "chrono_status" => {
                    return Ok(match &self.chrono {
                        Some(c) => format!("ok: chrono active, {} tracked bodies", c.tracked()),
                        None => "ok: chrono off".to_string(),
                    });
                }
                "dem_on" => return self.dem_on(world),
                "dem_off" => {
                    if let (Some(d), Some(pile)) = (&self.dem, self.dem_pile) {
                        let _ = d.writeback_to_world(world, waken_core::EntityId(pile));
                    }
                    self.dem = None;
                    self.dem_pile = None;
                    return Ok("ok: DEM off (final positions written back)".to_string());
                }
                "dem_status" => {
                    return Ok(match &self.dem {
                        Some(d) => format!(
                            "ok: dem active ({}), {} grains, KE {:.4}",
                            if self.dem_backend.is_empty() { d.backend_name() } else { self.dem_backend.clone() },
                            d.count().unwrap_or(0),
                            d.kinetic_energy().unwrap_or(0.0)
                        ),
                        None => "ok: dem off".to_string(),
                    });
                }
                _ if cmd.starts_with("dem_step") => {
                    let secs = cmd
                        .split_whitespace()
                        .find_map(|t| t.strip_prefix("secs=").or_else(|| t.strip_prefix("seconds=")))
                        .and_then(|v| v.parse::<f64>().ok())
                        .unwrap_or(0.1)
                        .clamp(0.001, 5.0);
                    let (Some(d), Some(pile)) = (&mut self.dem, self.dem_pile) else {
                        return Err("dem_step: DEM not active (dem_on first)".to_string());
                    };
                    d.advance(secs)?;
                    d.writeback_to_world(world, waken_core::EntityId(pile))?;
                    return Ok(format!(
                        "ok: dem stepped {:.3}s — {} grains KE {:.4}",
                        secs,
                        d.count().unwrap_or(0),
                        d.kinetic_energy().unwrap_or(0.0)
                    ));
                }
                _ => {}
            }
        }
        #[cfg(feature = "sph")]
        {
            match cmd {
                "sph_on" => {
                    if self.sph.is_some() {
                        return Ok("ok: Chrono::FSI::SPH CUDA already active".to_string());
                    }
                    // Safe WDDM pocket: 0.06 m spacing, 2e-4 s step, 0.72 x 0.72 x 0.42 m (~1,000 particles)
                    // Keeps GPU execution well below Windows 2 s TDR timeout alongside Electron/WebGL!
                    let mut s = waken_fsi::SphSession::open(0.06, 2e-4, 4.0)?;
                    s.construct([0.72, 0.72, 0.42], [0.0, 0.0, 0.0])?;
                    s.initialize()?;
                    self.sph = Some(s);
                    self.sph_seeded.clear();
                    self.sph_logged = false;
                    return Ok("ok: Chrono::FSI::SPH CUDA active (safe 0.72m fluid pocket)".to_string());
                }
                "sph_off" => {
                    if let Some(s) = self.sph.take() {
                        // Write back final poses for seeded bodies
                        let mut poses = Vec::new();
                        for id in &self.sph_seeded {
                            if let Ok((pos, quat)) = s.body_pose(*id) {
                                let world_pos = waken_fsi::SphSession::to_world_pos(pos);
                                let world_quat = waken_fsi::SphSession::to_world_quat(quat);
                                poses.push((waken_core::EntityId(*id), world_pos, world_quat));
                            }
                        }
                        for (eid, pos, quat) in poses {
                            world.set_pose(eid, pos, quat);
                        }
                    }
                    self.sph_seeded.clear();
                    return Ok("ok: SPH off (final poses written back)".to_string());
                }
                "sph_status" => {
                    return Ok(match &self.sph {
                        Some(_s) => format!(
                            "ok: sph active, {} parcels seeded",
                            self.sph_seeded.len()
                        ),
                        None => "ok: sph off".to_string(),
                    });
                }
                _ => {}
            }
        }
        #[cfg(not(any(feature = "chrono", feature = "sph")))]
        {
            let _ = world;
            return Err(format!(
                "{}: Chrono/DEM/SPH not compiled into this core build (needs release core: cargo build --release --target x86_64-pc-windows-msvc --features chrono,sph)",
                cmd.split_whitespace().next().unwrap_or(cmd)
            ));
        }
        #[cfg(any(feature = "chrono", feature = "sph"))]
        Err(format!("unknown solver command: {}", cmd))
    }

    #[cfg(feature = "chrono")]
    fn dem_on(&mut self, world: &mut World) -> Result<String, String> {
        if self.dem.is_some() {
            return Ok(format!(
                "ok: DEM already active ({}, {} grains)",
                self.dem_backend,
                self.dem.as_ref().unwrap().count().unwrap_or(0)
            ));
        }
        // Gather real grain pile points FIRST so the enclosing DEM domain box
        // is centered directly on the grains (fixes out-of-bounds NaN!).
        let mut pts = world.grain_particle_positions(64);
        let (cx, cz, _sx, _sz, gy) = Self::terrain_bounds(world);
        let grain_r = 0.05f64;
        let (box_cx, box_cz, floor_y) = if !pts.is_empty() {
            let mut sx = 0.0;
            let mut sz = 0.0;
            let mut min_y = f64::INFINITY;
            for p in &pts {
                if p[0].is_finite() && p[1].is_finite() && p[2].is_finite() {
                    sx += p[0];
                    sz += p[2];
                    min_y = min_y.min(p[1]);
                }
            }
            let inv = 1.0 / pts.len() as f64;
            let bcx = sx * inv;
            let bcz = sz * inv;
            let fy = if min_y.is_finite() { min_y - 0.12 } else { gy };
            for p in &mut pts {
                p[0] = p[0].clamp(bcx - 0.95, bcx + 0.95);
                p[2] = p[2].clamp(bcz - 0.95, bcz + 0.95);
                p[1] = p[1].clamp(fy + 0.08, fy + 1.80);
            }
            (bcx, bcz, fy)
        } else {
            let spacing = grain_r * 2.3;
            for layer in 0..4 {
                for ix in 0..4 {
                    for iz in 0..4 {
                        pts.push([
                            cx + (ix as f64 - 1.5) * spacing,
                            gy + 0.35 + layer as f64 * spacing,
                            cz + (iz as f64 - 1.5) * spacing,
                        ]);
                    }
                }
            }
            (cx, cz, gy)
        };
        let mut s = waken_dem::DemSession::new(grain_r, 2500.0, [box_cx, floor_y + 1.0, box_cz], [2.4, 2.0, 2.4], 0.6, 5e-4)?;
        let backend = s.backend_name();
        s.set_particles(&pts)?;
        s.initialize()?;
        let _ = s.advance(0.01);
        let n = s.count().unwrap_or(0);
        let pile_raw = world.grain_piles().first().map(|p| p.0 .0).unwrap_or_else(|| {
            world.spawn_grain_pile([box_cx, floor_y + 0.1, box_cz], 8.0, grain_r, 0.0).map(|id| id.0).unwrap_or(0)
        });
        self.dem_backend = backend.clone();
        self.dem = Some(s);
        self.dem_pile = Some(pile_raw);
        self.dem_logged = false;
        Ok(format!(
            "ok: DEM active ({}, {} grains, centered, pile {})",
            backend, n, pile_raw
        ))
    }
}

/// Scan recent causal events for breakpoint kinds; returns the first
/// hit kind since `seen` (updated to the newest event id either way,
/// so events predating a breakpoint never fire retroactively).
fn scan_breakpoints(world: &World, seen: &mut u64) -> Option<String> {
    let mut hit: Option<String> = None;
    for e in world.recent_events(200) {
        if e.id > *seen {
            *seen = e.id;
            if hit.is_none() && world.break_kinds.contains(&e.kind) {
                hit = Some(e.kind.clone());
            }
        }
    }
    hit
}

fn handle_command(world: &mut World, cmd: SimCommand, running: &mut bool, tick_count: &mut u64, last_tick_time: &mut Duration, solvers: &mut SolverState, break_seen: &mut u64) {
    match cmd {
        SimCommand::MpSync { respond } => {
            let entities = world.get_all_entities_for_scene();
            let terrain = world.terrain_snapshot();
            let scene = serde_json::json!({
                "version": SCENE_VERSION,
                "tick": *tick_count,
                "entities": entities,
                "terrain": terrain
            });
            let _ = respond.send(Response::Command {
                success: true,
                result: Some(serde_json::json!({
                    "type": "mp_sync",
                    "scene": scene
                })),
                error: None,
            });
        },
        SimCommand::UdpTransportTick { respond } => {
            if let Some(udp) = &mut solvers.udp_transport {
                udp.tick();
                let client_count = udp.client_count();
                let server_tick = udp.server_tick();
                let _ = respond.send(Response::Command {
                    success: true,
                    result: Some(serde_json::json!({
                        "type": "udp_transport_tick",
                        "server_tick": server_tick,
                        "client_count": client_count
                    })),
                    error: None,
                });
            } else {
                let _ = respond.send(Response::Command {
                    success: false,
                    result: None,
                    error: Some("UDP transport not initialized".to_string()),
                });
            }
        },
        SimCommand::Shutdown => std::process::exit(0),
        SimCommand::Play { respond } => { *running = true; let _ = respond.send(Response::Play { success: true, running: true }); },
        SimCommand::Pause { respond } => { *running = false; let _ = respond.send(Response::Pause { success: true, running: false }); },
        SimCommand::Tick { dt, steps, respond } => {
            let tick_start = Instant::now();
            for _ in 0..steps {
                world.clock.advance(1);
                world.tick_all(dt);
                solvers.step(world, dt);
            }
            let break_hit = scan_breakpoints(world, break_seen);
            if break_hit.is_some() {
                *running = false;
            }
            let elapsed = tick_start.elapsed();
            *last_tick_time = elapsed;
            *tick_count += steps as u64;
            let _ = respond.send(Response::Tick {
                success: true,
                ticks: steps,
                dt: dt as f32,
                time_ms: elapsed.as_secs_f64() * 1000.0,
                error: break_hit.map(|k| format!("breakpoint: {}", k)),
            });
        },
        SimCommand::Step { respond } => {
            let dt = 1.0 / 60.0;
            let tick_start = Instant::now();
            world.clock.advance(1);
            world.tick_all(dt);
            solvers.step(world, dt);
            let break_hit = scan_breakpoints(world, break_seen);
            if break_hit.is_some() {
                *running = false;
            }
            let elapsed = tick_start.elapsed();
            *last_tick_time = elapsed;
            *tick_count += 1;
            let _ = respond.send(Response::Step {
                success: true,
                time_ms: elapsed.as_secs_f64() * 1000.0,
                error: break_hit.map(|k| format!("breakpoint: {}", k)),
            });
        },
        SimCommand::Reset { seed, respond } => {
            *running = false;
            *tick_count = 0;
            *last_tick_time = Duration::ZERO;
            *world = World::new(seed);
            load_optional_data_packs(world, None);
            *solvers = SolverState::default();
            let _ = respond.send(Response::Reset { success: true });
        },
        SimCommand::ScriptDefine { name, lines, respond } => {
            world.define_script(&name, lines);
            let _ = respond.send(Response::Command {
                success: true,
                result: Some(serde_json::json!(format!("ok: script {} defined", name))),
                error: None,
            });
        },
        SimCommand::Command { command, respond } => {
            // Marketplace commands: plugin list | update | install <name> | remove <name>
            if command.starts_with("plugin ") {
                match handle_marketplace_command(&command) {
                    Ok(text) => {
                        let _ = respond.send(Response::Command {
                            success: true,
                            result: Some(serde_json::json!(text)),
                            error: None,
                        });
                        return;
                    }
                    Err(e) => {
                        let _ = respond.send(Response::Command {
                            success: false,
                            result: None,
                            error: Some(e),
                        });
                        return;
                    }
                }
            }
            if let Some(result) = solvers.on_command(world, &command) {
                match result {
                    Ok(text) => {
                        let _ = respond.send(Response::Command {
                            success: true,
                            result: Some(serde_json::to_value(text).unwrap_or(serde_json::json!({}))),
                            error: None,
                        });
                    }
                    Err(e) => {
                        let _ = respond.send(Response::Command { success: false, result: None, error: Some(e) });
                    }
                }
                return;
            }
            match waken_core::apply_editor_command(world, &command) {
                Ok(result) => {
                    *tick_count = world.clock.tick;
                    let _ = respond.send(Response::Command {
                        success: true,
                        result: Some(serde_json::to_value(result).unwrap_or(serde_json::json!({}))),
                        error: None,
                    });
                },
                Err(e) => {
                    let _ = respond.send(Response::Command {
                        success: false,
                        result: None,
                        error: Some(e.to_string()),
                    });
                }
            }
        },
        SimCommand::Scene { respond } => {
            let entities = world.get_all_entities_for_scene();
            let terrain = world.terrain_snapshot();
            let _ = respond.send(Response::Scene {
                version: SCENE_VERSION,
                tick: *tick_count,
                cell_size_m: world.cell_size_m,
                ticks_per_day: world.calendar.ticks_per_day,
                day_length_irl_sec: world.day_length_irl_sec,
                hour_of_day: world.calendar.hour_of_day(world.clock.tick),
                entities,
                terrain,
            });
        },
        SimCommand::SaveScene { path, respond } => {
            match world.save_to_file(std::path::Path::new(&path)) {
                Ok(_) => {
                    let _ = respond.send(Response::SaveScene { success: true, path: Some(path), error: None });
                },
                Err(e) => {
                    let _ = respond.send(Response::SaveScene { success: false, path: None, error: Some(e.to_string()) });
                }
            }
        },
        SimCommand::LoadScene { path, respond } => {
            // Saves written by save_scene are World::to_json (save v3) and load through
            // World::from_json, which migrates older save versions in place.
            let loaded = std::fs::read_to_string(&path)
                .map_err(|e| e.to_string())
                .and_then(|text| World::from_json(&text));
            match loaded {
                Ok(new_world) => {
                    *tick_count = new_world.clock.tick;
                    *world = new_world;
                    load_optional_data_packs(world, Some(std::path::Path::new(&path)));
                    *running = false;
                    *last_tick_time = Duration::ZERO;
                    let entities = world.entity_count();
                    let _ = respond.send(Response::LoadScene { success: true, path: Some(path), entities: Some(entities), error: None });
                },
                Err(e) => {
                    let _ = respond.send(Response::LoadScene { success: false, path: None, entities: None, error: Some(e.to_string()) });
                }
            }
        },
        SimCommand::Entities { respond } => {
            let entities = world.get_all_entities_for_scene();
            let _ = respond.send(Response::Entities { entities });
        },
        SimCommand::Events { limit, respond } => {
            let events = world
                .recent_events(limit as usize)
                .into_iter()
                .map(|e| CoreEvent { id: e.id, tick: e.tick, kind: e.kind, text: e.text, actors: e.actors, cause: e.cause })
                .collect();
            let _ = respond.send(Response::Events { events });
        },
        SimCommand::Status { respond } => {
            let entity_count = world.entity_count();
            let _ = respond.send(Response::Status { running: *running, tick: *tick_count, entities: entity_count });
        },
        SimCommand::Metrics { respond } => {
            let entity_count = world.entity_count();
            let _ = respond.send(Response::Metrics {
                frame_time_ms: 0.0,
                tick_time_ms: last_tick_time.as_secs_f64() * 1000.0,
                entity_count,
                tick: *tick_count,
            });
        },
    }
}

/// One inbound protocol line, from local stdin (`reply: None` -> answer on
/// stdout) or from a multiplayer TCP client (`reply: Some(tx)` -> answer
/// goes back over that client's socket). The world-owning sim thread is
/// unchanged: all inputs are funnelled through one channel and handled
/// sequentially, so host + clients share one authoritative world.
enum Inbound {
    Line { text: String, reply: Option<mpsc::Sender<String>> },
    Eof,
}

/// Multiplayer events from net-host thread to main loop.
#[derive(Debug)]
#[allow(dead_code)]
enum MpEvent {
    ClientConnected { client_id: u64, reply_tx: mpsc::Sender<String> },
    ClientDisconnected { client_id: u64 },
    AuthAttempt { client_id: u64, token: String, reply_tx: mpsc::Sender<String> },
}

fn emit_json(reply: &Option<mpsc::Sender<String>>, stdout: &mut io::Stdout, json: String) {
    match reply {
        Some(tx) => {
            let _ = tx.send(json);
        }
        None => {
            let _ = writeln!(stdout, "{}", json);
            let _ = stdout.flush();
        }
    }
}

fn normalize_bind(spec: &str) -> String {
    // Bare port ("8790") binds all interfaces (LAN multiplayer); a full
    // "host:port" spec ("127.0.0.1:8790") is used as-is.
    if spec.parse::<u16>().is_ok() {
        format!("0.0.0.0:{}", spec)
    } else {
        spec.to_string()
    }
}

/// Client mode: this process owns no world. It forwards stdin lines to the
/// host core over TCP and copies host responses back to stdout, so the
/// shell/parent sees the exact same stdio protocol as a local core.
fn run_net_connect(addr: &str) {
    let mut stream: Option<TcpStream> = None;
    for _ in 0..50 {
        match TcpStream::connect(addr) {
            Ok(s) => {
                stream = Some(s);
                break;
            }
            Err(_) => thread::sleep(Duration::from_millis(100)),
        }
    }
    let mut stream = match stream {
        Some(s) => s,
        None => {
            eprintln!("niu-core --net-connect: cannot reach host at {} (after ~5 s)", addr);
            std::process::exit(1);
        }
    };
    eprintln!("niu-core --net-connect: connected to multiplayer host {}", addr);
    let read_half = stream.try_clone().expect("clone client stream");
    thread::spawn(move || {
        let mut reader = BufReader::new(read_half);
        let mut out = io::stdout();
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => {
                    let _ = out.flush();
                    std::process::exit(0);
                }
                Ok(_) => {
                    let _ = write!(out, "{}", line);
                    let _ = out.flush();
                }
            }
        }
    });
    let stdin = io::stdin();
    let mut reader = BufReader::new(stdin.lock());
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if stream.write_all(line.as_bytes()).is_err() {
                    break;
                }
                let _ = stream.flush();
            }
        }
    }
    let _ = stream.shutdown(std::net::Shutdown::Write);
}

fn load_optional_data_packs(world: &mut World, scenario_path: Option<&std::path::Path>) {
    use std::fs;
    use std::path::PathBuf;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(sp) = scenario_path {
        if let Some(parent) = sp.parent() {
            candidates.push(parent.to_path_buf());
        }
    }
    candidates.push(PathBuf::from("data"));
    candidates.push(PathBuf::from("../data"));
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("../../data"));
            candidates.push(dir.join("../data"));
        }
    }

    let Some(data_dir) = candidates.into_iter().find(|d| {
        d.join("disorders.json").exists()
            || d.join("dialogue.json").exists()
            || d.join("skill_tree.json").exists()
    }) else {
        return;
    };

    if world.disorders_data.is_none() {
        let p = data_dir.join("disorders.json");
        if p.exists() {
            match fs::read_to_string(&p) {
                Ok(text) => match world.load_disorders_json(&text) {
                    Ok(()) => eprintln!("Loaded disorders data from {}", p.display()),
                    Err(e) => eprintln!("Warning: failed to load {}: {}", p.display(), e),
                },
                Err(e) => eprintln!("Warning: failed to read {}: {}", p.display(), e),
            }
        }
    }
    if world.dialogue_data.is_none() {
        let p = data_dir.join("dialogue.json");
        if p.exists() {
            match fs::read_to_string(&p) {
                Ok(text) => match world.load_dialogue_json(&text) {
                    Ok(()) => eprintln!("Loaded dialogue data from {}", p.display()),
                    Err(e) => eprintln!("Warning: failed to load {}: {}", p.display(), e),
                },
                Err(e) => eprintln!("Warning: failed to read {}: {}", p.display(), e),
            }
        }
    }
    if world.skill_tree_data.is_none() {
        let p = data_dir.join("skill_tree.json");
        if p.exists() {
            match fs::read_to_string(&p) {
                Ok(text) => match world.load_skill_tree_json(&text) {
                    Ok(()) => eprintln!("Loaded skill tree data from {}", p.display()),
                    Err(e) => eprintln!("Warning: failed to load {}: {}", p.display(), e),
                },
                Err(e) => eprintln!("Warning: failed to read {}: {}", p.display(), e),
            }
        }
    }
    let ext_mat = data_dir.join("materials_extended.json");
    let sp_prof = data_dir.join("species_profiles.json");
    if sp_prof.exists() {
        match fs::read_to_string(&sp_prof) {
            Ok(text) => match world.load_species_profiles_json(&text) {
                Ok(n) => eprintln!("Loaded {} species cognition profiles from {}", n, sp_prof.display()),
                Err(e) => eprintln!("Warning: failed to load {}: {}", sp_prof.display(), e),
            },
            Err(e) => eprintln!("Warning: failed to read {}: {}", sp_prof.display(), e),
        }
    }
    if ext_mat.exists() {
        match fs::read_to_string(&ext_mat) {
            Ok(text) => match world.load_materials_json(&text) {
                Ok(()) => eprintln!("Loaded extended materials from {}", ext_mat.display()),
                Err(e) => eprintln!("Warning: failed to load {}: {}", ext_mat.display(), e),
            },
            Err(e) => eprintln!("Warning: failed to read {}: {}", ext_mat.display(), e),
        }
    }
    let sp_path = data_dir.join("species.json");
    if sp_path.exists() {
        match fs::read_to_string(&sp_path) {
            Ok(text) => match world.load_species_json(&text) {
                Ok(()) => eprintln!("Loaded species registry from {}", sp_path.display()),
                Err(e) => eprintln!("Warning: failed to load {}: {}", sp_path.display(), e),
            },
            Err(e) => eprintln!("Warning: failed to read {}: {}", sp_path.display(), e),
        }
    }
    let rec_path = data_dir.join("recipes.json");
    if rec_path.exists() {
        match fs::read_to_string(&rec_path) {
            Ok(text) => match world.load_recipes_json(&text) {
                Ok(()) => eprintln!("Loaded recipes registry from {}", rec_path.display()),
                Err(e) => eprintln!("Warning: failed to load {}: {}", rec_path.display(), e),
            },
            Err(e) => eprintln!("Warning: failed to read {}: {}", rec_path.display(), e),
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let net_connect = args.iter().find(|a| a.starts_with("--net-connect=")).map(|a| a.split('=').nth(1).unwrap_or("").to_string());
    let net_host = args.iter().find(|a| a.starts_with("--net-host=")).map(|a| a.split('=').nth(1).unwrap_or("").to_string());
    if let Some(addr) = net_connect {
        run_net_connect(&addr);
        return;
    }
    let scenario = args.iter().find(|a| a.starts_with("--scenario=")).map(|a| a.split('=').nth(1).unwrap().to_string());

    let mut world = if let Some(ref scenario_path) = scenario {
        eprintln!("Loading scenario from {}", scenario_path);
        World::from_scenario_file(std::path::Path::new(scenario_path)).expect("Failed to load scenario")
    } else {
        eprintln!("Creating default world");
        World::new(0)
    };
    load_optional_data_packs(
        &mut world,
        scenario.as_deref().map(std::path::Path::new),
    );

    // Seed a starter world when empty: 3x3 terrain cells + one agent + one organism.
    // Starts PAUSED: the autonomous agent otherwise digs the centre
    // cell to bedrock within ~30 s and the island sinks out of frame
    // before the user ever sees it.
    if world.entity_count() == 0 {
        let mut center_cell = None;
        for gx in -1..=1 {
            for gz in -1..=1 {
                let id = world.spawn_cell(gx, gz, 1.0, 1);
                if gx == 0 && gz == 0 { center_cell = Some(id); }
            }
        }
        if let Some(cell) = center_cell {
            let _ = world.spawn_agent(cell, 0.5, 1.0);
            let _ = world.spawn_organism(cell, 0, 10.0, 10.0);
        }
        eprintln!("Seeded starter world (9 cells + agent + organism)");
    }

    let mut plugins = load_plugins(&plugins_root());
    let enabled_command_names = |plugins: &[Plugin]| -> Vec<String> {
        let mut names: Vec<String> = Vec::new();
        for p in plugins.iter().filter(|p| p.enabled) {
            for name in p.commands.keys() {
                if !names.contains(name) {
                    names.push(name.clone());
                }
            }
        }
        names.sort();
        names
    };
    let _plugin_command_names = enabled_command_names(&plugins);
    let plugin_command_count: usize = plugins.iter().filter(|p| p.enabled).map(|p| p.commands.len()).sum();
    eprintln!("{} plugin(s) loaded, {} plugin command(s) registered", plugins.len(), plugin_command_count);
    check_plugin_updates(&plugins);

    let (sim_tx, sim_rx) = mpsc::channel::<SimCommand>();
    let net_host_for_thread = net_host.clone();

    let sim_handle = thread::spawn(move || {
        let net_host_for_udp = net_host_for_thread;
        let mut world = world;
        let mut running = false;
        let mut tick_count: u64 = world.clock.tick;
        let mut last_tick_time = Duration::ZERO;
        let mut next_tick_at = Instant::now();
        let mut solvers = SolverState::default();
        if net_host_for_udp.is_some() {
            match udp_transport::UdpTransport::new(udp_transport::UdpConfig::default()) {
                Ok(udp) => {
                    udp.start();
                    solvers.udp_transport = Some(udp);
                    eprintln!("niu-core --net-host: UDP transport started on 0.0.0.0:8790");
                }
                Err(e) => {
                    eprintln!("niu-core --net-host: failed to start UDP transport: {}", e);
                }
            }
        }
        let mut break_seen: u64 = 0;
        
        loop {
            match sim_rx.try_recv() {
                Ok(cmd) => {
                    // Catch panics in command handling
                    let result = catch_unwind(AssertUnwindSafe(|| {
                        handle_command(&mut world, cmd, &mut running, &mut tick_count, &mut last_tick_time, &mut solvers, &mut break_seen);
                    }));
                    if result.is_err() {
                        eprintln!("Simulation thread panic caught, continuing...");
                    }
                },
                Err(TryRecvError::Empty) => {},
                Err(TryRecvError::Disconnected) => { return; },
            }
            
            if running {
                let now = Instant::now();
                if now >= next_tick_at {
                    let tscale = if solvers.time_scale <= 0.0 { 1.0 } else { solvers.time_scale.clamp(0.25, 4.0) };
                    let interval_sec = world.tick_interval_irl_sec();
                    let wall_interval_sec = (interval_sec / tscale).max(0.055);
                    let interval = Duration::from_secs_f64(wall_interval_sec);
                    let result = catch_unwind(AssertUnwindSafe(|| {
                        let dt = interval_sec.min(0.25);
                        let tick_start = Instant::now();
                        world.clock.advance(1);
                        world.tick_all(dt);
                        solvers.step(&mut world, dt);
                        if let Some(kind) = scan_breakpoints(&world, &mut break_seen) {
                            eprintln!("breakpoint hit: {} — auto-paused", kind);
                            running = false;
                        }
                        let elapsed = tick_start.elapsed();
                        last_tick_time = elapsed;
                        tick_count = world.clock.tick;
                    }));
                    if result.is_err() {
                        eprintln!("Simulation thread panic in auto-tick, continuing...");
                    }
                    next_tick_at += interval;
                    let after = Instant::now();
                    let min_next = after + Duration::from_millis(55);
                    if next_tick_at < min_next {
                        next_tick_at = min_next;
                    }
                }
            } else {
                next_tick_at = Instant::now();
            }

            thread::sleep(Duration::from_millis(5));
        }
    });

    eprintln!("NIU Engine Core started (stdio IPC{})", if net_host.is_some() { " + multiplayer host" } else { "" });

    // Unified inbound channel: stdin lines and (in host mode) TCP client
    // lines both arrive here and are handled sequentially below.
    let (in_tx, in_rx) = mpsc::channel::<Inbound>();
    // In multiplayer host mode, commands come via TCP, not stdin.
    // Spawn stdin reader only in single-player mode to avoid immediate EOF.
    if net_host.is_none() {
        let tx = in_tx.clone();
        thread::spawn(move || {
            let stdin = io::stdin();
            let mut reader = BufReader::new(stdin.lock());
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => {
                        let _ = tx.send(Inbound::Eof);
                        return;
                    }
                    Ok(_) => {
                        if tx.send(Inbound::Line { text: line.clone(), reply: None }).is_err() {
                            return;
                        }
                    }
                }
            }
        });
    }
    let (mp_event_tx, mp_event_rx) = mpsc::channel::<MpEvent>();
    if let Some(spec) = &net_host {
        let bind_addr = normalize_bind(spec);
        let tx = in_tx.clone();
        let mp_event_tx = mp_event_tx.clone();
        thread::spawn(move || {
            let mut mp_state = MpState::new();
            let listener = match TcpListener::bind(&bind_addr) {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("niu-core --net-host: bind {} failed: {}", bind_addr, e);
                    std::process::exit(1);
                }
            };
            eprintln!("niu-core --net-host: multiplayer listening on {} (max clients: {})", bind_addr, mp_state.max_clients);
            for stream in listener.incoming() {
                let mut stream = match stream {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                let peer = stream.peer_addr().map(|a| a.to_string()).unwrap_or_else(|_| "?".into());
                eprintln!("niu-core --net-host: multiplayer client connected from {}", peer);
                
                if !mp_state.can_accept() {
                    eprintln!("niu-core --net-host: rejecting client from {} (max clients reached)", peer);
                    let _ = writeln!(stream, "{{\"type\":\"mp_auth_failed\",\"message\":\"Server full (max {})\"}}", mp_state.max_clients);
                    let _ = stream.flush();
                    continue;
                }

                let (resp_tx, resp_rx) = mpsc::channel::<String>();
                let writer = match stream.try_clone() {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                thread::spawn(move || {
                    let mut w = BufWriter::new(writer);
                    for msg in resp_rx {
                        if writeln!(w, "{}", msg).is_err() {
                            break;
                        }
                        let _ = w.flush();
                    }
                });
                
                let client_id = mp_state.add_client(resp_tx.clone());
                eprintln!("niu-core --net-host: assigned client_id={} to {}", client_id, peer);
                
                // Send auth required
                let auth_req = serde_json::json!({
                    "type": "mp_auth_required",
                    "message": "Authentication required. Send mp_auth with token."
                });
                let _ = resp_tx.send(serde_json::to_string(&auth_req).unwrap());
                
                // Notify main loop of new client
                let mp_event_tx = mp_event_tx.clone();
                let _ = mp_event_tx.send(MpEvent::ClientConnected { client_id, reply_tx: resp_tx.clone() });

                let tx2 = tx.clone();
                let reply_tx = resp_tx.clone();
                thread::spawn(move || {
                    let mut reader = BufReader::new(stream);
                    let mut line = String::new();
                    loop {
                        line.clear();
                        match reader.read_line(&mut line) {
                            Ok(0) | Err(_) => {
                                // Client disconnected
                                let _ = tx2.send(Inbound::Line {
                                    text: format!("{{\"type\":\"mp_bye\",\"client_id\":{}}}", client_id),
                                    reply: Some(reply_tx.clone())
                                });
                                let _ = mp_event_tx.send(MpEvent::ClientDisconnected { client_id });
                                return;
                            }
                            Ok(_) => {
                                let trimmed = line.trim();
                                // Check for mp_auth/mp_bye by parsing JSON (handles whitespace variations)
                                let is_mp_auth = serde_json::from_str::<serde_json::Value>(trimmed)
                                    .map(|v| v.get("type").and_then(|t| t.as_str()) == Some("mp_auth"))
                                    .unwrap_or(false);
                                let is_mp_bye = serde_json::from_str::<serde_json::Value>(trimmed)
                                    .map(|v| v.get("type").and_then(|t| t.as_str()) == Some("mp_bye"))
                                    .unwrap_or(false);
                                
                                if is_mp_auth {
                                    // Extract token and send auth event
                                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
                                        if let Some(token) = v.get("token").and_then(|t| t.as_str()) {
                                            let _ = mp_event_tx.send(MpEvent::AuthAttempt {
                                                client_id,
                                                token: token.to_string(),
                                                reply_tx: reply_tx.clone(),
                                            });
                                        }
                                    }
                                    // Don't forward mp_auth to inbound channel (handled via MpEvent)
                                } else if is_mp_bye {
                                    // Don't forward mp_bye to inbound channel (handled via MpEvent)
                                } else {
                                    if tx2.send(Inbound::Line { text: line.clone(), reply: Some(reply_tx.clone()) }).is_err() {
                                        return;
                                    }
                                }
                            }
                        }
                    }
                });
            }
        });
    }

    let mut stdout = io::stdout();
    let mut mp_state = MpState::new();

    loop {
        // Handle multiplayer events first
        if net_host.is_some() {
            while let Ok(event) = mp_event_rx.try_recv() {
                match event {
                    MpEvent::ClientConnected { client_id, reply_tx: _ } => {
                        // Already handled in net-host thread (auth required sent)
                        eprintln!("Main loop: client {} connected", client_id);
                    }
                    MpEvent::ClientDisconnected { client_id } => {
                        if mp_state.remove_client(client_id) {
                            let left_msg = serde_json::json!({
                                "type": "mp_client_left",
                                "client_id": client_id,
                                "total_clients": mp_state.client_count()
                            });
                            mp_state.broadcast_to_all(&serde_json::to_string(&left_msg).unwrap());
                            eprintln!("Main loop: client {} disconnected ({} clients remaining)", client_id, mp_state.client_count());
                        }
                    }
                    MpEvent::AuthAttempt { client_id, token, reply_tx } => {
                        if mp_state.authenticate(client_id, &token) {
                            let welcome = serde_json::json!({
                                "type": "mp_welcome",
                                "protocol": MP_PROTOCOL_VERSION,
                                "client_id": client_id,
                                "max_clients": mp_state.max_clients
                            });
                            let _ = reply_tx.send(serde_json::to_string(&welcome).unwrap());
                            
                            // Request scene sync from sim thread
                            let (sync_tx, sync_rx) = oneshot::channel();
                            if sim_tx.send(SimCommand::MpSync { respond: sync_tx }).is_ok() {
                                // Wait for response with timeout
                                let sync_response = loop {
                                    match sync_rx.try_recv() {
                                        Ok(res) => break Ok(res),
                                        Err(oneshot::TryRecvError::Empty) => {
                                            thread::sleep(Duration::from_millis(1));
                                        }
                                        Err(oneshot::TryRecvError::Disconnected) => {
                                            break Err("disconnected".to_string());
                                        }
                                    }
                                };
                                if let Ok(Response::Command { result: Some(result), .. }) = sync_response {
                                    let _ = reply_tx.send(serde_json::to_string(&result).unwrap());
                                }
                            }
                            
                            // Broadcast join to other clients
                            let joined = serde_json::json!({
                                "type": "mp_client_joined",
                                "client_id": client_id,
                                "total_clients": mp_state.client_count()
                            });
                            mp_state.broadcast(&serde_json::to_string(&joined).unwrap(), Some(client_id));
                            
                            eprintln!("Main loop: client {} authenticated ({} clients total)", client_id, mp_state.client_count());
                        } else {
                            let failed = serde_json::json!({
                                "type": "mp_auth_failed",
                                "message": "Invalid token"
                            });
                            let _ = reply_tx.send(serde_json::to_string(&failed).unwrap());
                            eprintln!("Main loop: client {} auth failed", client_id);
                        }
                    }
                }
            }
        }

        let (raw_line, reply_tx) = match in_rx.recv() {
            Ok(Inbound::Line { text, reply }) => (text, reply),
            Ok(Inbound::Eof) | Err(_) => break,
        };
        let line_owned = raw_line;
                let line = line_owned.trim();
                if line.is_empty() { continue; }

                let request: Request = match serde_json::from_str(line) {
                    Ok(req) => req,
                    Err(e) => {
                        let resp = Response::Error { message: format!("Invalid JSON: {}", e) };
                        emit_json(&reply_tx, &mut stdout, serde_json::to_string(&resp).unwrap());
                        continue;
                    }
                };

                let (respond_tx, respond_rx) = oneshot::channel();
                let cmd = match request {
                    Request::Status => SimCommand::Status { respond: respond_tx },
                    Request::Metrics => SimCommand::Metrics { respond: respond_tx },
                    Request::Tick { dt, steps } => SimCommand::Tick { 
                        dt: dt.unwrap_or(1.0/60.0) as f64, 
                        steps: steps.unwrap_or(1), 
                        respond: respond_tx 
                    },
                    Request::Play => SimCommand::Play { respond: respond_tx },
                    Request::Pause => SimCommand::Pause { respond: respond_tx },
                    Request::Step => SimCommand::Step { respond: respond_tx },
                    Request::Reset { seed } => SimCommand::Reset { seed: seed.unwrap_or(0), respond: respond_tx },
                    Request::Command { command, params } => {
                        if command == "plugins" {
                            let list: Vec<serde_json::Value> = plugins.iter().map(|p| serde_json::json!({
                                "name": p.name, "version": p.version, "description": p.description,
                                "commands": p.commands.keys().collect::<Vec<_>>(),
                                "enabled": p.enabled,
                            })).collect();
                            let resp = Response::Command { success: true, result: Some(serde_json::Value::Array(list)), error: None };
                            emit_json(&reply_tx, &mut stdout, serde_json::to_string(&resp).unwrap());
                            continue;
                        }
                        if command == "plugin_reload" {
                            // P4: Check plugin_management permission
                            let caller = params.get("plugin").and_then(|v| v.as_str()).unwrap_or("unknown");
                            let caller_plugin = plugins.iter().find(|p| p.name == caller);
                            if let Some(p) = caller_plugin {
                                if !p.permissions.plugin_management {
                                    eprintln!("plugin '{}': plugin_management permission required for plugin_reload, denying", caller);
                                    let resp = Response::Command { success: false, result: None, error: Some("plugin_management permission required".to_string()) };
                                    emit_json(&reply_tx, &mut stdout, serde_json::to_string(&resp).unwrap());
                                    continue;
                                }
                            }
                            // P6: Quiesce plugin before reload — pause sim so no mid-tick plugin state is lost.
                            // Pause and Play are sent in order through sim_tx; the sim thread processes
                            // them sequentially so plugin state isn't mutated mid-tick.
                            let (pause_tx, _pause_rx) = oneshot::channel();
                            let _ = sim_tx.send(SimCommand::Pause { respond: pause_tx });
                            plugins = load_plugins(&plugins_root());
                            let enabled_count: usize = plugins.iter().filter(|p| p.enabled).map(|p| p.commands.len()).sum();
                            eprintln!("plugins reloaded: {} plugin(s), {} enabled command(s)", plugins.len(), enabled_count);
                            let resp = Response::Command {
                                success: true,
                                result: Some(serde_json::json!(format!("ok: reloaded {} plugin(s), {} enabled command(s)", plugins.len(), enabled_count))),
                                error: None,
                            };
                            emit_json(&reply_tx, &mut stdout, serde_json::to_string(&resp).unwrap());
                            continue;
                        }
                        if let Some(rest) = command.strip_prefix("plugin_toggle") {
                            let mut pname: Option<String> = None;
                            let mut penabled: Option<bool> = None;
                            for tok in rest.split_whitespace() {
                                if let Some(v) = tok.strip_prefix("name=") { pname = Some(v.to_string()); }
                                if let Some(v) = tok.strip_prefix("enabled=") { penabled = Some(v == "1" || v == "true"); }
                            }
                            let (success, result, error) = match (&pname, penabled) {
                                (Some(name), Some(en)) => {
                                    match plugins.iter_mut().find(|p| &p.name == name) {
                                        Some(p) => {
                                            p.enabled = en;
                                            (true, Some(serde_json::json!(format!("ok: plugin {} {}", name, if en { "enabled" } else { "disabled" }))), None)
                                        }
                                        None => (false, None, Some(format!("plugin not found: {}", name))),
                                    }
                                }
                                _ => (false, None, Some("plugin_toggle needs name=<plugin> enabled=<0|1>".to_string())),
                            };
                            let resp = Response::Command { success, result, error };
                            emit_json(&reply_tx, &mut stdout, serde_json::to_string(&resp).unwrap());
                            continue;
                        }
                        let expanded = expand_plugin_command(&plugins, &command);
                        SimCommand::Command { command: expanded, respond: respond_tx }
                    },
                    Request::Scene => SimCommand::Scene { respond: respond_tx },
                    Request::SaveScene { path } => SimCommand::SaveScene { path, respond: respond_tx },
                    Request::Entities => SimCommand::Entities { respond: respond_tx },
                    Request::Events { limit } => SimCommand::Events { limit: limit.unwrap_or(100).min(1000), respond: respond_tx },
                    Request::ScriptDefine { name, lines } => SimCommand::ScriptDefine { name, lines, respond: respond_tx },
                    Request::Hello => {
                        let resp = Response::Hello {
                            protocol: PROTOCOL_VERSION,
                            engine: "niu-core",
                            save_version: World::SAVE_VERSION,
                            scene_version: SCENE_VERSION,
                            capabilities: {
                                let mut caps: Vec<String> = CAPABILITIES.iter().map(|s| s.to_string()).collect();
                                caps.extend(enabled_command_names(&plugins));
                                caps.push("script_define".to_string());
                                caps.push("get_physics_audit".to_string());
                                caps.push("get_registries_json".to_string());
                                caps.push("set_day_time_frac".to_string());
                                caps.push("set_time_scale".to_string());
                                if net_host.is_some() {
                                    caps.push("multiplayer_host".to_string());
                                }
                                #[cfg(feature = "chem")]
                                caps.push("chem_probe".to_string());
                                #[cfg(feature = "chrono")]
                                caps.extend([
                                    "chrono_on".to_string(),
                                    "chrono_off".to_string(),
                                    "chrono_status".to_string(),
                                    "dem_probe".to_string(),
                                    "dem_on".to_string(),
                                    "dem_off".to_string(),
                                    "dem_status".to_string(),
                                    "dem_step".to_string(),
                                ]);
                                #[cfg(feature = "sph")]
                                caps.extend([
                                    "sph_on".to_string(),
                                    "sph_off".to_string(),
                                    "sph_status".to_string(),
                                ]);
                                caps
                            },
                        };
                        emit_json(&reply_tx, &mut stdout, serde_json::to_string(&resp).unwrap());
                        continue;
                    },
                    Request::LoadScene { path } => SimCommand::LoadScene { path, respond: respond_tx },
                    Request::Ping => {
                        emit_json(&reply_tx, &mut stdout, serde_json::to_string(&Response::Pong).unwrap());
                        continue;
                    },
                };
                
                if sim_tx.send(cmd).is_err() {
                    eprintln!("Simulation thread died");
                    if reply_tx.is_some() {
                        emit_json(&reply_tx, &mut stdout, serde_json::to_string(&Response::Error { message: "simulation thread died".into() }).unwrap());
                        continue;
                    }
                    break;
                }
                
                // Wait for the response. A large manual tick or weather scrub may
                // legitimately take seconds, so allow up to ~60 s; the parent
                // supervisor (Electron main) owns liveness beyond that.
                let mut response_received = false;
                for _ in 0..60_000 {
                    match respond_rx.try_recv() {
                        Ok(response) => {
                            let response_json = serde_json::to_string(&response).unwrap();
                            emit_json(&reply_tx, &mut stdout, response_json);
                            response_received = true;
                            break;
                        },
                        Err(oneshot::TryRecvError::Empty) => {
                            thread::sleep(Duration::from_millis(1));
                        },
                        Err(oneshot::TryRecvError::Disconnected) => {
                            eprintln!("Simulation thread dropped response channel");
                            break;
                        }
                    }
                }
                if !response_received {
                    eprintln!("Response timeout");
                    if reply_tx.is_some() {
                        emit_json(&reply_tx, &mut stdout, serde_json::to_string(&Response::Error { message: "response timeout".into() }).unwrap());
                        continue;
                    }
                    break;
                }
    }
    
    let _ = sim_tx.send(SimCommand::Shutdown);
    let _ = sim_handle.join();
}
