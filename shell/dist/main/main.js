"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const child_process_1 = require("child_process");
const crypto_1 = require("crypto");
const crypto = __importStar(require("crypto"));
const path_1 = __importDefault(require("path"));
const fs = __importStar(require("fs"));
const readline_1 = __importDefault(require("readline"));
// Enable WebGPU hardware/software adapter access in Electron 32
electron_1.app.commandLine.appendSwitch('enable-unsafe-webgpu');
// Game-only player mode: NIU_PLAYER=1 (playable-export start.bat) or
// --player. Editor chrome/IPC writes are disabled; scene autoload runs.
const PLAYER_MODE = process.env.NIU_PLAYER === '1' || process.argv.includes('--player');
// One app: the shell owns the embedded Rust core in-process as a child
// engine (started/stopped with the window). No web server, no dev-server
// mode. Multiplayer lives INSIDE the core itself (see below) — there is
// no separate relay/server product to install.
// Multiplayer (in-core TCP transport, same JSON-lines protocol):
//  NIU_NET_HOST=<port|host:port>   this instance's core also listens for
//                                  other NIU instances (players/editors).
//  NIU_NET_CLIENT=<host:port>      this instance's core forwards every
//                                  call to the host instance's core; the
//                                  host world is authoritative and shared.
const NET_HOST = (process.env.NIU_NET_HOST || '').trim();
const NET_CLIENT = (process.env.NIU_NET_CLIENT || '').trim();
// Embedded game engine host (spawned/managed by the shell itself).
class EngineHost {
    proc = null;
    pending = [];
    rl = null;
    corePath() {
        if (process.env.NIU_CORE_PATH)
            return process.env.NIU_CORE_PATH;
        const coreName = process.platform === 'win32' ? 'niu-core.exe' : 'niu-core';
        const packaged = path_1.default.join(process.resourcesPath, coreName);
        if (fs.existsSync(packaged))
            return packaged;
        // Dev candidates: MSVC chrono-feature release first (full solver
        // set; DLLs staged beside it by tools/build_release_core.ps1),
        // then GNU debug inner-loop core, then other cargo outputs.
        // On macOS/Linux the same relative layout applies under
        // target/<triple>/release once the core is built on that host.
        const root = path_1.default.join(__dirname, '..', '..', '..');
        const candidates = [
            // Staged by `npm run stage:core` together with its Chrono/MSVC DLLs.
            path_1.default.join(__dirname, '..', '..', 'resources', 'core', coreName),
            path_1.default.join(root, 'target', 'x86_64-pc-windows-msvc', 'release', coreName),
            path_1.default.join(root, 'target', 'release', coreName),
            path_1.default.join(root, 'target', 'debug', coreName),
            path_1.default.join(root, 'target', 'x86_64-pc-windows-msvc', 'debug', coreName),
        ];
        for (const c of candidates)
            if (fs.existsSync(c))
                return c;
        return candidates[0];
    }
    start() {
        if (this.proc)
            return;
        const exe = this.corePath();
        const coreArgs = [];
        if (NET_CLIENT)
            coreArgs.push(`--net-connect=${NET_CLIENT}`);
        else if (NET_HOST)
            coreArgs.push(`--net-host=${NET_HOST}`);
        if (!NET_CLIENT && !process.env.NIU_AUTOLOAD_SCENE && process.env.NIU_EMPTY_WORLD !== '1') {
            const grandScenario = this.resolveScenarioPath('grand_village_150km2') ?? this.resolveScenarioPath('village');
            if (grandScenario)
                coreArgs.push(`--scenario=${grandScenario}`);
        }
        this.proc = (0, child_process_1.spawn)(exe, coreArgs, { stdio: ['pipe', 'pipe', 'pipe'], cwd: path_1.default.dirname(exe) });
        console.log(`[niu] core: ${exe}`);
        // Missing/unlaunchable core must not crash the shell (unhandled 'error'
        // on a ChildProcess kills the main process before the window shows).
        this.proc.on('error', (err) => {
            console.error(`[niu] failed to start core (${exe}): ${err.message}`);
            const resp = { type: 'error', message: `niu-core failed to start: ${err.message}` };
            for (const r of this.pending.splice(0))
                r(resp);
            this.proc = null;
            this.rl = null;
        });
        this.proc.stdin?.on('error', () => { });
        this.proc.stderr?.on('data', (d) => process.stderr.write(`[niu-core] ${d.toString()}`));
        this.rl = readline_1.default.createInterface({ input: this.proc.stdout });
        this.rl.on('line', (line) => {
            const next = this.pending.shift();
            if (!next)
                return;
            try {
                next(JSON.parse(line));
            }
            catch {
                next({ type: 'error', message: `Bad core response: ${line.slice(0, 120)}` });
            }
        });
        this.proc.on('exit', (code) => {
            const err = { type: 'error', message: `niu-core exited (${code})` };
            for (const r of this.pending.splice(0))
                r(err);
            this.proc = null;
            this.rl = null;
        });
    }
    call(req) {
        this.start();
        return new Promise((resolve) => {
            if (!this.proc?.stdin) {
                resolve({ type: 'error', message: 'niu-core stdin unavailable' });
                return;
            }
            this.pending.push(resolve);
            this.proc.stdin.write(JSON.stringify(req) + '\n');
            // No per-call timeout: responses are matched FIFO, so abandoning a
            // pending call would hand its late response to the NEXT caller.
            // Liveness comes from the exit handler above (and the core's own
            // supervisor logic); a wedged core surfaces as process exit.
        });
    }
    resolveScenarioPath(name) {
        const map = {
            grand_village_150km2: 'grand_village_150km2.json',
            village: 'village.json',
            big_village: 'big_village.json',
            minimal: 'minimal.json',
        };
        const file = map[name];
        if (!file)
            return null;
        const candidates = [
            path_1.default.join(process.resourcesPath, 'data', file),
            path_1.default.join(__dirname, '..', '..', '..', 'data', file),
        ];
        for (const c of candidates)
            if (fs.existsSync(c))
                return c;
        return null;
    }
    async loadScenario(name) {
        if (name === 'empty') {
            const r = await this.call({ type: 'reset', seed: 0 });
            if (r.type === 'error')
                return r;
            await this.call({ type: 'command', command: 'expand_terrain dir=all cells=10', params: {} });
            return r;
        }
        const scenarioPath = this.resolveScenarioPath(name);
        if (!scenarioPath) {
            return { type: 'error', message: `Scenario not found: ${name}` };
        }
        return this.call({ type: 'command', command: `scenario ${scenarioPath}`, params: {} });
    }
    async saveScene() {
        const win = electron_1.BrowserWindow.getFocusedWindow() ?? electron_1.BrowserWindow.getAllWindows()[0];
        const res = await electron_1.dialog.showSaveDialog(win, {
            filters: [{ name: 'NIU Scene', extensions: ['niu', 'json'] }],
        });
        if (res.canceled || !res.filePath) {
            return { type: 'save_scene', success: false, path: null, error: 'cancelled' };
        }
        return this.call({ type: 'save_scene', path: res.filePath });
    }
    async loadScenePath() {
        const win = electron_1.BrowserWindow.getFocusedWindow() ?? electron_1.BrowserWindow.getAllWindows()[0];
        const res = await electron_1.dialog.showOpenDialog(win, {
            properties: ['openFile'],
            filters: [{ name: 'NIU Scene', extensions: ['niu', 'json'] }],
        });
        if (res.canceled || !res.filePaths.length) {
            return { type: 'load_scene', success: false, path: null, entities: null, error: 'cancelled' };
        }
        return this.call({ type: 'load_scene', path: res.filePaths[0] });
    }
    // S4: Load a specific scene path without dialog (used for autosave recovery)
    async loadSceneAt(filePath) {
        return this.call({ type: 'load_scene', path: filePath });
    }
    // Play-mode snapshot (Unity-style): taken on first Play, restored on
    // Stop so play-session edits never leak into the edited scene.
    playSnapshotFile() {
        return path_1.default.join(electron_1.app.getPath('userData'), 'niu-play-snapshot.json');
    }
    async savePlaySnapshot() {
        return this.call({ type: 'save_scene', path: this.playSnapshotFile() });
    }
    async loadPlaySnapshot() {
        return this.call({ type: 'load_scene', path: this.playSnapshotFile() });
    }
    // ---- Project bundle (.niuproject): exact core scene save embedded
    // with editor meta (settings/rig/scripts/prefabs/graphs). ----
    async exportProject(meta) {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: project export disabled' };
        const win = electron_1.BrowserWindow.getFocusedWindow() ?? electron_1.BrowserWindow.getAllWindows()[0];
        const res = await electron_1.dialog.showSaveDialog(win, {
            filters: [{ name: 'NIU Project', extensions: ['niuproject'] }],
        });
        if (res.canceled || !res.filePath)
            return { ok: false, error: 'cancelled' };
        const tmp = path_1.default.join(electron_1.app.getPath('userData'), 'niu-project-tmp.json');
        const saved = await this.call({ type: 'save_scene', path: tmp });
        if (saved.type !== 'save_scene' || !saved.success) {
            return { ok: false, error: `core save_scene refused: ${String(saved.error ?? saved.type)}` };
        }
        const coreScene = JSON.parse(fs.readFileSync(tmp, 'utf8'));
        const bundle = {
            format: 'niu-project-v1',
            exportedAt: new Date().toISOString(),
            coreScene,
            meta: meta ?? {},
        };
        fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2));
        return { ok: true, path: res.filePath };
    }
    async importProject() {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: project import disabled' };
        const win = electron_1.BrowserWindow.getFocusedWindow() ?? electron_1.BrowserWindow.getAllWindows()[0];
        const res = await electron_1.dialog.showOpenDialog(win, {
            filters: [{ name: 'NIU Project', extensions: ['niuproject'] }],
            properties: ['openFile'],
        });
        if (res.canceled || !res.filePaths.length)
            return { ok: false, error: 'cancelled' };
        let bundle;
        try {
            bundle = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
        }
        catch (err) {
            return { ok: false, error: `not a valid project file: ${err instanceof Error ? err.message : String(err)}` };
        }
        if (bundle.format !== 'niu-project-v1' || !bundle.coreScene) {
            return { ok: false, error: 'unsupported project format (expected niu-project-v1)' };
        }
        const tmp = path_1.default.join(electron_1.app.getPath('userData'), 'niu-project-import.json');
        fs.writeFileSync(tmp, JSON.stringify(bundle.coreScene));
        const loaded = await this.call({ type: 'load_scene', path: tmp });
        if (loaded.type !== 'load_scene' || !loaded.success) {
            return { ok: false, error: `core load_scene refused: ${String(loaded.error ?? loaded.type)}` };
        }
        return { ok: true, meta: bundle.meta ?? {} };
    }
    // ---- Playable build export: copy the packaged app layout + the
    // current scene; start.bat loads it via NIU_AUTOLOAD_SCENE. ----
    async exportGame() {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: build export disabled' };
        if (!electron_1.app.isPackaged) {
            return { ok: false, error: 'Playable export needs the packaged app (run from the installed NIU Engine)' };
        }
        const win = electron_1.BrowserWindow.getFocusedWindow() ?? electron_1.BrowserWindow.getAllWindows()[0];
        const res = await electron_1.dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
        if (res.canceled || !res.filePaths.length)
            return { ok: false, error: 'cancelled' };
        const dest = res.filePaths[0];
        try {
            fs.mkdirSync(path_1.default.join(dest, 'resources'), { recursive: true });
            fs.copyFileSync(process.execPath, path_1.default.join(dest, 'NIU Engine.exe'));
            // In packaged app, extraResources (core, frontend, plugins) are placed
            // alongside the app.asar at resourcesPath/../, not inside app.asar.unpacked.
            // The asar-unpacked only contains explicitly unpacked dirs, not extraResources.
            const resourcesSrc = electron_1.app.isPackaged
                ? path_1.default.join(path_1.default.dirname(process.resourcesPath)) // root resources dir (contains core/, frontend/, plugins/)
                : process.resourcesPath;
            fs.cpSync(resourcesSrc, path_1.default.join(dest, 'resources'), { recursive: true });
            const saved = await this.call({ type: 'save_scene', path: path_1.default.join(dest, 'scene.niu.json') });
            if (saved.type !== 'save_scene' || !saved.success) {
                return { ok: false, error: `core save_scene refused: ${String(saved.error ?? saved.type)}` };
            }
            fs.writeFileSync(path_1.default.join(dest, 'start.bat'), '@echo off\r\nset NIU_AUTOLOAD_SCENE=%~dp0scene.niu.json\r\nset NIU_PLAYER=1\r\nstart "" "%~dp0NIU Engine.exe"\r\n');
            fs.writeFileSync(path_1.default.join(dest, 'README.txt'), 'NIU Engine playable export.\r\nRun start.bat — it launches in player mode (editor hidden, simulation auto-plays) with the bundled scene (scene.niu.json).\r\nScene edits in this copy do not affect the original project.\r\nMultiplayer (same machine/LAN, trusted network only):\r\n  Host player:  set NIU_NET_HOST=8790  then start.bat\r\n  Other players: set NIU_NET_CLIENT=<host-ip>:8790  then start.bat\r\nAll connected players share the host world (host is authoritative).\r\n');
            return { ok: true, path: dest };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    }
    stop() {
        try {
            this.proc?.stdin?.end();
            this.proc?.kill();
        }
        catch {
            /* noop */
        }
        this.proc = null;
    }
}
const core = new EngineHost();
function pluginsRoot() {
    if (electron_1.app.isPackaged)
        return path_1.default.join(process.resourcesPath, 'plugins');
    return path_1.default.join(__dirname, '..', '..', '..', 'plugins');
}
function assetsRoot() {
    return path_1.default.join(electron_1.app.getPath('userData'), 'assets');
}
const gotLock = electron_1.app.requestSingleInstanceLock();
if (!gotLock)
    electron_1.app.quit();
// GPU: keep hardware acceleration ON by default — the 3D viewport needs WebGL.
// (Disabling the GPU *and* the software rasterizer leaves Chromium with no way
// to draw WebGL/compositor output, which is what produced blank windows.)
// Escape hatch for broken drivers: NIU_DISABLE_GPU=1 (or --disable-gpu) falls
// back to CPU rendering; WebGL then runs on SwiftShader (slow but visible).
if (process.env.NIU_DISABLE_GPU === '1' || process.argv.includes('--disable-gpu')) {
    electron_1.app.disableHardwareAcceleration();
}
electron_1.app.on('second-instance', () => {
    const win = electron_1.BrowserWindow.getAllWindows()[0];
    if (win) {
        if (win.isMinimized())
            win.restore();
        win.focus();
    }
});
function createWindow() {
    const win = new electron_1.BrowserWindow({
        width: 1440,
        height: 900,
        // Frameless: the app draws its own title bar + window controls in
        // the editor top bar (single visible window, no OS chrome).
        frame: false,
        // Fullscreen disabled on some GPU/driver combos; use in-app F11 instead.
        // fullscreen: true,
        title: PLAYER_MODE ? 'NIU Player' : 'NIU Engine',
        backgroundColor: '#0F141A',
        show: true,
        webPreferences: {
            preload: path_1.default.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
        },
    });
    // Forward renderer console + crashes to the terminal so a blank window is
    // never silent (run `npm start` from a terminal to see these).
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
        if (level >= 2)
            console.log(`[renderer] ${message} (${path_1.default.basename(sourceId || '')}:${line})`);
    });
    win.webContents.on('render-process-gone', (_e, details) => {
        console.error(`[renderer] process gone: ${details.reason} (exit ${details.exitCode})`);
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
        console.error(`[renderer] failed to load ${url}: ${desc} (${code})`);
    });
    const pushMaximized = () => {
        for (const w of electron_1.BrowserWindow.getAllWindows()) {
            if (!w.webContents.isDestroyed())
                w.webContents.send('niu:winMaximized', w.isMaximized());
        }
    };
    win.on('maximize', pushMaximized);
    win.on('unmaximize', pushMaximized);
    win.once('ready-to-show', () => {
        if (!win.isDestroyed()) {
            if (win.isMinimized())
                win.restore();
            win.show();
            win.focus();
        }
    });
    // One app, always: load the built frontend embedded in the package.
    // (No dev-server/web mode — the desktop app is the whole product.)
    const loadPromise = electron_1.app.isPackaged
        ? win.loadFile(path_1.default.join(process.resourcesPath, 'frontend', 'index.html'))
        : win.loadFile(path_1.default.join(__dirname, '..', '..', '..', 'frontend', 'dist', 'index.html'));
    void loadPromise.then(() => {
        if (!win.isDestroyed()) {
            if (win.isMinimized())
                win.restore();
            win.show();
            win.focus();
        }
    });
    return win;
}
electron_1.app.whenReady().then(() => {
    if (!gotLock)
        return;
    core.start();
    // Playable-export autoload: start.bat sets NIU_AUTOLOAD_SCENE.
    const autoloadScene = process.env.NIU_AUTOLOAD_SCENE;
    if (autoloadScene) {
        core
            .call({ type: 'load_scene', path: autoloadScene })
            .then((r) => console.log(`[niu] autoload ${autoloadScene}: ${r.type} success=${String(r.success)}`))
            .catch(() => undefined);
    }
    electron_1.ipcMain.handle('niu:call', (_e, req) => core.call(req));
    electron_1.ipcMain.handle('niu:netInfo', () => ({
        host: NET_HOST || null,
        client: NET_CLIENT || null,
    }));
    electron_1.ipcMain.handle('niu:playerMode', () => PLAYER_MODE);
    // Frameless window controls (drawn in the editor top bar).
    electron_1.ipcMain.handle('niu:winMinimize', (e) => {
        electron_1.BrowserWindow.fromWebContents(e.sender)?.minimize();
    });
    electron_1.ipcMain.handle('niu:winToggleMaximize', (e) => {
        const w = electron_1.BrowserWindow.fromWebContents(e.sender);
        if (!w)
            return false;
        if (w.isMaximized())
            w.unmaximize();
        else
            w.maximize();
        return w.isMaximized();
    });
    electron_1.ipcMain.handle('niu:winToggleFullscreen', (e) => {
        const win = electron_1.BrowserWindow.fromWebContents(e.sender);
        if (!win)
            return false;
        const next = !win.isFullScreen();
        win.setFullScreen(next);
        return next;
    });
    electron_1.ipcMain.handle('niu:winClose', (e) => {
        electron_1.BrowserWindow.fromWebContents(e.sender)?.close();
    });
    electron_1.ipcMain.handle('niu:winIsMaximized', (e) => electron_1.BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false);
    electron_1.ipcMain.handle('niu:saveScene', () => PLAYER_MODE ? Promise.resolve({ type: 'save_scene', success: false, error: 'player mode: editing disabled' }) : core.saveScene());
    electron_1.ipcMain.handle('niu:loadScenePath', () => PLAYER_MODE ? Promise.resolve({ type: 'load_scene', success: false, error: 'player mode: editing disabled' }) : core.loadScenePath());
    // S4: Recover autosave — load the last autosave without a dialog
    electron_1.ipcMain.handle('niu:recoverAutosave', () => PLAYER_MODE
        ? Promise.resolve({ type: 'load_scene', success: false, error: 'player mode: editing disabled' })
        : core.loadSceneAt(path_1.default.join(electron_1.app.getPath('userData'), 'niu-autosave.json')));
    electron_1.ipcMain.handle('niu:loadScenario', (_e, name) => PLAYER_MODE
        ? Promise.resolve({ type: 'error', message: 'player mode: editing disabled' })
        : core.loadScenario(String(name ?? 'village')));
    electron_1.ipcMain.handle('niu:playSnapshotSave', () => core.savePlaySnapshot());
    electron_1.ipcMain.handle('niu:playSnapshotLoad', () => core.loadPlaySnapshot());
    electron_1.ipcMain.handle('niu:exportProject', (_e, meta) => core.exportProject(meta));
    electron_1.ipcMain.handle('niu:importProject', () => core.importProject());
    electron_1.ipcMain.handle('niu:exportGame', () => core.exportGame());
    // Plugin install: pick a plugin folder (must contain plugin.json), copy
    // it into the plugins root the core scans; renderer then sends the
    // core's plugin_reload command. Returns {ok, name?, error?}.
    electron_1.ipcMain.handle('niu:installPlugin', async () => {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: editing disabled' };
        const win = electron_1.BrowserWindow.getFocusedWindow() ?? electron_1.BrowserWindow.getAllWindows()[0];
        const res = await electron_1.dialog.showOpenDialog(win, { properties: ['openDirectory'] });
        if (res.canceled || !res.filePaths.length)
            return { ok: false, error: 'cancelled' };
        const src = res.filePaths[0];
        try {
            if (!fs.existsSync(path_1.default.join(src, 'plugin.json'))) {
                return { ok: false, error: 'selected folder has no plugin.json' };
            }
            const destRoot = pluginsRoot();
            fs.mkdirSync(destRoot, { recursive: true });
            const dest = path_1.default.join(destRoot, path_1.default.basename(src));
            fs.cpSync(src, dest, { recursive: true, force: true });
            return { ok: true, name: path_1.default.basename(src) };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    });
    const indexPath = () => path_1.default.join(electron_1.app.getPath('userData'), 'assets-index.json');
    const readIndex = () => {
        try {
            const parsed = JSON.parse(fs.readFileSync(indexPath(), 'utf8'));
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            return [];
        }
    };
    const writeIndex = (list) => {
        try {
            fs.writeFileSync(indexPath(), JSON.stringify(list, null, 2));
        }
        catch { /* index is best-effort; assets still list from disk */ }
    };
    const contentHashOf = (filePath) => {
        try {
            const buf = fs.readFileSync(filePath);
            const hash = crypto.createHash('sha256').update(buf).digest('hex');
            return hash;
        }
        catch {
            return '';
        }
    };
    const upsertIndex = (name, filePath, size) => {
        const list = readIndex();
        const contentHash = contentHashOf(filePath);
        // D6: Use content hash (SHA256) as GUID; name is display-only
        const existing = list.find((e) => e.contentHash === contentHash);
        if (existing) {
            existing.size = size;
            existing.importedAt = new Date().toISOString();
            writeIndex(list);
            return existing;
        }
        const entry = {
            guid: contentHash || (0, crypto_1.randomUUID)(),
            name,
            contentHash,
            size,
            importedAt: new Date().toISOString(),
            scale: 1,
            register: true,
        };
        list.push(entry);
        writeIndex(list);
        return entry;
    };
    // Dependency scan: external URIs referenced by glTF/GLB/OBJ assets
    // (buffers/images/mtllib), as basenames. Self-contained assets -> [].
    const assetDeps = (p, name) => {
        const deps = new Set();
        const addUri = (uri) => {
            if (typeof uri !== 'string' || !uri || uri.startsWith('data:'))
                return;
            let base = uri.split(/[?#]/)[0];
            try {
                base = decodeURIComponent(base);
            }
            catch { /* keep raw */ }
            base = base.split(/[\\/]/).pop() ?? '';
            if (base && base !== name)
                deps.add(base);
        };
        const scanGltf = (jsonText) => {
            const doc = JSON.parse(jsonText);
            (doc.buffers ?? []).forEach((b) => addUri(b?.uri));
            (doc.images ?? []).forEach((im) => addUri(im?.uri));
        };
        try {
            const ext = path_1.default.extname(name).toLowerCase();
            const size = fs.statSync(p).size;
            if (ext === '.gltf' || ext === '.json') {
                if (size <= 4 * 1024 * 1024)
                    scanGltf(fs.readFileSync(p, 'utf8'));
            }
            else if (ext === '.glb') {
                const buf = fs.readFileSync(p);
                if (buf.byteLength >= 20) {
                    const chunkLen = buf.readUInt32LE(8);
                    const chunkType = buf.readUInt32LE(12);
                    if (chunkType === 0x4e4f534a && chunkLen > 0 && chunkLen <= 4 * 1024 * 1024 && 20 + chunkLen <= buf.byteLength) {
                        scanGltf(buf.subarray(20, 20 + chunkLen).toString('utf8'));
                    }
                }
            }
            else if (ext === '.obj') {
                if (size <= 4 * 1024 * 1024) {
                    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
                        const m = /^mtllib\s+(.+)$/.exec(line.trim());
                        if (m)
                            addUri(m[1].trim());
                    }
                }
            }
        }
        catch { /* unparseable asset: no deps reported */ }
        return [...deps];
    };
    electron_1.ipcMain.handle('niu:saveAssetBytes', (_e, name, bytes) => {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: editing disabled' };
        try {
            const base = path_1.default.basename(String(name ?? 'asset.glb'));
            const ext = path_1.default.extname(base).toLowerCase();
            if (!['.glb', '.gltf', '.obj', '.fbx', '.json', '.bin', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
                return { ok: false, error: `extension not allowed: ${ext || '(none)'}` };
            }
            if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) {
                return { ok: false, error: 'empty asset bytes' };
            }
            const dir = assetsRoot();
            fs.mkdirSync(dir, { recursive: true });
            const dest = path_1.default.join(dir, base);
            fs.writeFileSync(dest, Buffer.from(bytes));
            const entry = upsertIndex(base, dest, bytes.byteLength);
            return { ok: true, path: dest, name: base, guid: entry.guid };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    });
    electron_1.ipcMain.handle('niu:listAssets', () => {
        try {
            const dir = assetsRoot();
            fs.mkdirSync(dir, { recursive: true });
            const index = new Map(readIndex().map((e) => [e.name, e]));
            return fs
                .readdirSync(dir, { withFileTypes: true })
                .filter((d) => d.isFile())
                .map((d) => {
                const p = path_1.default.join(dir, d.name);
                const entry = index.get(d.name);
                let thumb;
                if (entry?.thumb) {
                    try {
                        const tp = path_1.default.join(electron_1.app.getPath('userData'), entry.thumb);
                        const buf = fs.readFileSync(tp);
                        if (buf.byteLength <= 512 * 1024)
                            thumb = `data:image/png;base64,${buf.toString('base64')}`;
                    }
                    catch { /* thumbnail missing */ }
                }
                return {
                    name: d.name,
                    path: p,
                    size: fs.statSync(p).size,
                    guid: entry?.guid,
                    scale: entry?.scale ?? 1,
                    register: entry?.register ?? true,
                    deps: assetDeps(p, d.name),
                    thumb,
                };
            });
        }
        catch {
            return [];
        }
    });
    electron_1.ipcMain.handle('niu:setAssetSettings', (_e, name, settings) => {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: editing disabled' };
        try {
            const base = path_1.default.basename(String(name ?? ''));
            const s = (settings && typeof settings === 'object' ? settings : {});
            const list = readIndex();
            let entry = list.find((e) => e.name === base);
            if (!entry) {
                const p = path_1.default.join(assetsRoot(), base);
                entry = upsertIndex(base, p, fs.existsSync(p) ? fs.statSync(p).size : 0);
            }
            if (typeof s.scale === 'number' && Number.isFinite(s.scale))
                entry.scale = Math.min(100, Math.max(0.01, s.scale));
            if (typeof s.register === 'boolean')
                entry.register = s.register;
            writeIndex(list);
            return { ok: true, guid: entry.guid, scale: entry.scale, register: entry.register };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    });
    electron_1.ipcMain.handle('niu:assetDataUrl', async (_e, name) => {
        try {
            const base = path_1.default.basename(String(name ?? ''));
            const ext = path_1.default.extname(base).toLowerCase();
            if (!base || !['.png', '.jpg', '.jpeg', '.webp'].includes(ext))
                return null;
            const p = path_1.default.join(assetsRoot(), base);
            const buf = await fs.promises.readFile(p);
            if (buf.byteLength > 2 * 1024 * 1024)
                return null;
            const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
            return `data:${mime};base64,${buf.toString('base64')}`;
        }
        catch {
            return null;
        }
    });
    electron_1.ipcMain.handle('niu:saveThumb', (_e, guid, bytes) => {
        if (PLAYER_MODE)
            return { ok: false, error: 'player mode: editing disabled' };
        try {
            const id = String(guid ?? '').replace(/[^A-Za-z0-9-]/g, '');
            if (!id || !(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) {
                return { ok: false, error: 'bad thumb payload' };
            }
            const rel = path_1.default.join('thumbs', `${id}.png`);
            const dest = path_1.default.join(electron_1.app.getPath('userData'), rel);
            fs.mkdirSync(path_1.default.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, Buffer.from(bytes));
            const list = readIndex();
            const entry = list.find((e) => e.guid === id);
            if (entry) {
                entry.thumb = rel;
                writeIndex(list);
            }
            return { ok: true, thumb: rel };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    });
    createWindow();
    startLocalLlmIfPresent();
    // Autosave: every 2 minutes, snapshot via the core to userData (previous
    // autosave kept as .bak). Recovery is explicit (Open dialog on the
    // autosave file) — never a silent load on startup.
    const autosavePath = path_1.default.join(electron_1.app.getPath('userData'), 'niu-autosave.json');
    const autosaveTimer = setInterval(() => {
        try {
            if (fs.existsSync(autosavePath))
                fs.copyFileSync(autosavePath, autosavePath + '.bak');
        }
        catch { /* noop */ }
        core.call({ type: 'save_scene', path: autosavePath }).catch(() => { });
    }, 120_000);
    autosaveTimer.unref?.();
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0)
            createWindow();
    });
});
electron_1.app.on('window-all-closed', () => {
    if (process.platform !== 'darwin')
        electron_1.app.quit();
});
let localLlmProc = null;
function findLocalLlmPaths() {
    const candidates = [
        path_1.default.resolve(__dirname, '..', '..', '..', 'tools', 'llm'),
        path_1.default.resolve(process.resourcesPath || '', '..', '..', '..', 'tools', 'llm'),
        path_1.default.resolve(process.cwd(), 'tools', 'llm'),
        'c:/hermes/Workspace/Waken World/engine/tools/llm',
    ];
    for (const dir of candidates) {
        const exe = path_1.default.join(dir, 'bin', 'llama-server.exe');
        const model = path_1.default.join(dir, 'models', 'qwen2.5-1.5b-instruct-q4_k_m.gguf');
        if (fs.existsSync(exe) && fs.existsSync(model)) {
            return { exe, model };
        }
    }
    return null;
}
function startLocalLlmIfPresent() {
    if (localLlmProc || process.env.NIU_DISABLE_LLM === '1')
        return;
    const found = findLocalLlmPaths();
    if (!found) {
        console.log('[llm] Local llama-server/model not found; NPCs will use Offline Cognitive fallback.');
        return;
    }
    try {
        const child = (0, child_process_1.spawn)(found.exe, ['-m', found.model, '--host', '127.0.0.1', '--port', '11435', '-c', '2048', '-t', '6', '--log-disable'], { stdio: 'ignore', windowsHide: true });
        child.on('error', (err) => {
            console.warn('[llm] Failed to start llama-server:', err.message);
            if (localLlmProc === child)
                localLlmProc = null;
        });
        child.on('exit', () => {
            if (localLlmProc === child)
                localLlmProc = null;
        });
        localLlmProc = child;
        console.log('[llm] Started local llama-server on http://127.0.0.1:11435');
    }
    catch (err) {
        console.warn('[llm] Spawn error:', err);
    }
}
function stopLocalLlm() {
    if (!localLlmProc)
        return;
    try {
        localLlmProc.kill();
    }
    catch { /* noop */ }
    localLlmProc = null;
}
electron_1.app.on('before-quit', () => {
    stopLocalLlm();
    core.stop();
});
//# sourceMappingURL=main.js.map