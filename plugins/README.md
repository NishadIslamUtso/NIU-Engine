# NIU Engine plugins

Drop a folder here with a `plugin.json` manifest; niu-core loads it at
startup (sorted by folder name; later packs win command-name collisions).
No core rebuild needed for data packs. The core also accepts
`NIU_PLUGINS_DIR` to point at a different root (used by tests).

## Plugin marketplace / auto-update (local-only, no network)

The engine includes a local plugin marketplace system. Plugin packages live
in `plugins/packages/<name>/` and the catalog is `plugins/registry.json`.
There is no network access — packages are copied locally from `packages/`.

Editor commands (via stdio IPC or the editor UI):

| Command | Description |
|---------|-------------|
| `plugin list` | List installed plugins with versions, and check registry for updates |
| `plugin update` | Check registry and install any available updates |
| `plugin install <name>` | Install a plugin from the registry (package must exist in `plugins/packages/`) |
| `plugin remove <name>` | Remove an installed plugin (example plugins are protected) |

At startup, niu-core automatically checks the registry and prints a notice
if updates are available (run `plugin update` to apply them).

## Manifest kinds

```json
{
  "name": "my-pack",
  "version": "1",
  "description": "...",
  "commands": [{ "name": "raise2", "expand": "raise {args}" }],
  "wasm":    { "module": "plugin.wasm", "entry": "niu_expand", "commands": ["wasm_raise"] },
  "native":  { "module": "plugin.dll",  "entry": "niu_expand", "commands": ["native_flatten"] }
}
```

### 1. Data macros (`commands[].expand`)

`{args}` is replaced by the tokens after the command name; without
`{args}`, remaining tokens are appended. The expansion runs as an
ordinary core editor command. Example: `example-terrace-pack/`
(`flatten3`, `pond`, `raise3`).

### 2. WASM (`wasm` section) — sandboxed

The host (wasmi) instantiates the module with **no imports defined** —
the module cannot reach the host filesystem, network, or memory except
through the expansion call, and each call is fuel-capped.

ABI: host writes `{"command":<name>,"args":<rest>}` JSON at linear
memory offset 1024, calls `entry(ptr, len) -> i64` packed as
`(out_ptr << 32) | out_len`; the module writes `{"expand":"..."}`
JSON at `out_ptr`. See `example-wasm/src/lib.rs`.

### 3. Native (`native` section) — FULL TRUST

The DLL/shared library is loaded in-process. **Native plugins can do
anything the core process can do.** Load only your own/audited code.

ABI: `int32_t entry(const char* name, const char* args, char* out,
int32_t cap)` — write the expansion to `out` (always NUL-terminate
when capacity allows) and return its length excluding NUL, or -1 for
unknown commands. The host retries with a larger buffer when needed.
See `example-native/src/lib.rs`. Build with the same toolchain family
as niu-core (GNU/MinGW here) so the library loads cleanly.

## Shipped examples

| Folder | Kind | Commands |
|---|---|---|
| `example-terrace-pack/` | data macros | `flatten3`, `pond`, `raise3` |
| `example-wasm/` | WASM | `wasm_raise`, `wasm_flatten` |
| `example-native/` | native | `native_flatten`, `native_raise` |

Rebuild the examples:

```powershell
# native (GNU/MinGW on PATH)
cd plugins\example-native; cargo build --release
Copy-Item target\release\niu_example_native_plugin.dll plugin.dll

# wasm
rustup target add wasm32-unknown-unknown
cd plugins\example-wasm
$env:RUSTFLAGS = "-C link-arg=--export-memory"
cargo build --target wasm32-unknown-unknown --release
Copy-Item target\wasm32-unknown-unknown\release\niu_example_wasm_plugin.wasm plugin.wasm
```

Verified end-to-end by `crates/niu-core/tests/stdio_protocol.rs`
(`data_plugins_expand_commands`, `code_plugins_wasm_and_native_expand`).

## Plugin registry (`plugins/registry.json`)

The registry lists available plugins with their versions, checksums,
signatures, and required permissions. Example:

```json
{
  "registry_version": 1,
  "plugins": [
    {
      "name": "example-terrace-pack",
      "version": "1",
      "description": "Example data plugin: convenience terrain commands.",
      "package": "example-terrace-pack.zip",
      "checksum": "",
      "signature": "D404AFBC69CAFFDAD09BD7A18508CC5AAFBF97D3",
      "permissions": { "filesystem": false, "network": false, "native_code": false, "plugin_management": false, "engine_api": false }
    }
  ]
}
```

The `signature` field should match the owner's cert thumbprint
(`certs/thumbprint.txt`). Plugins with mismatched or missing signatures
produce warnings at load time.

## Plugin package structure (`plugins/packages/<name>/`)

To make a plugin available for installation via the marketplace, place its
files in `plugins/packages/<name>/`:

```
plugins/packages/<name>/
├── plugin.json          # manifest (must include "signature")
├── plugin.wasm          # (for WASM plugins)
├── plugin.dll           # (for native plugins)
└── ...other files...
```

Then `plugin install <name>` will copy it from `packages/` to `plugins/`
and verify its signature against the owner's cert.
