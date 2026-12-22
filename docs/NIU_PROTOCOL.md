# NIU wire protocol — shell ↔ core contract (v1)

The Electron shell supervises `niu-core.exe` as a child process and talks to it
over **stdio JSON-lines**: UTF-8, one JSON object per line, exactly one response
per request, responses in strict request order (FIFO). No HTTP server, no port.
Core logs go to stderr only; stdout carries protocol frames exclusively.
Mirrors: `FRONTEND/.../src/bridge/protocol.ts` (renderer types),
`crates/niu-core/src/main.rs` (Request/Response enums — source of truth).

## Versions

| Version | Value | Meaning |
|---|---|---|
| protocol | 1 | This framing + message set. Bump on breaking change. |
| scene_version | 4 | `scene` payload format. v2 (2026-12-13) added `terrain[]`; v3 (2026-12-14) adds per-entity `parent_id`/`visible`/`components`; v4 (2026-12-14) adds per-entity `mass` (kg). |
| save_version | 3 | On-disk save format (`World::SAVE_VERSION` in waken-core). Older saves migrate in place on load. |

`hello` returns all three plus `capabilities` (request type names). Call it
first; refuse to drive a core whose `protocol` you don't understand.

## Messages

Requests (`type` tag): `hello`, `status`, `metrics`, `tick`, `play`, `pause`,
`step`, `reset`, `command`, `scene`, `save_scene`, `load_scene`, `entities`, `ping`, `events`.

| Request | Response | Notes |
|---|---|---|
| `hello` | `{protocol, engine, save_version, scene_version, capabilities[]}` | Answered on the I/O thread. |
| `ping` | `{type:"pong"}` | Answered on the I/O thread. |
| `status` | `{running, tick, entities}` | `tick` = session tick counter. |
| `metrics` | `{frame_time_ms, tick_time_ms, entity_count, tick}` | `frame_time_ms` is reserved and always 0 (frames are renderer-owned). `tick_time_ms` = duration of the last tick batch. |
| `tick {dt?, steps?}` | `{success, ticks, dt, time_ms, error}` | Defaults dt=1/60, steps=1. Steps run synchronously in the sim thread. |
| `play` / `pause` | `{success, running}` | Always respond; safe to call repeatedly. |
| `step` | `{success, time_ms, error}` | One tick at dt=1/60; does not change running state. |
| `reset {seed?}` | `{success}` | Fresh empty world, paused, tick counter 0. Seed default 0. |
| `command {command, params}` | `{success, result, error}` | `params` is reserved and currently ignored — the command string is self-contained (see Editor commands). |
| `scene` | `{version, tick, entities[], terrain[]}` | Full editor snapshot. `terrain[]` = `{gx, gz, height, water, material, heat, pollution}` per cell (material is the core material id). Empty world → empty arrays. |
| `entities` | `{entities[]}` | Same entities as `scene`, without terrain. |
| `events {limit?}` | `{events[]}` | Most recent causal events, chronological: `{id, tick, kind, text, actors[]}`. Default limit 100, max 1000. |
| `save_scene {path}` | `{success, path, error}` | Writes Rust save format (save v3). Parent dirs must exist. |
| `load_scene {path}` | `{success, path, entities, error}` | Reads save format (`World::from_json`, migrates older versions). Pauses; session tick syncs from the world's clock. |

Invalid JSON lines get `{type:"error", message}` and the core keeps running.
Unknown request types likewise. Command failures return `success:false` with
the core's error string in `error`.

## Session semantics

- **Boot**: world starts `running=true` and auto-ticks at 60 Hz (dt=1/60)
  until paused. With no `--scenario=<path>` argument an empty world is seeded
  with a starter 3×3 terrain + one agent + one organism so the viewport is
  never blank; `--scenario=<path>` loads a scenario instead.
- **EOF on stdin** = shutdown (parent closes the pipe; core exits cleanly).
- **Long operations**: the core waits up to ~60 s for a sim response (large
  manual ticks, big weather scrubs). Electron main deliberately has **no**
  per-call timeout — abandoning a queued call would desync FIFO matching.
  Liveness = core process exit, surfaced as an error response to all pending.
- **Tick counter**: counts `tick_all` calls (auto + manual). After
  `load_scene` it syncs from the loaded world's clock.

## Editor commands (`command` payloads)

Space-separated text language; full list in `EDITOR_HELP`
(`crates/waken-core/src/lib.rs`). Every edit is **one undoable transaction**
in the core (`undo` / `redo` commands); simulation ticks are never
transactions. Path arguments may contain spaces (tokens are re-joined).

Highlights: `help`, `stats`, `raise|lower|dig|flatten|smooth`, `paint`,
`water|pour|pollute`, `place|placebox|placesphere`, `plant`, `agent`,
`move|duplicate|delete|ignite <parcel id>`, `cast`, `market`, `grain`,
`crumble`, `solidify`, `terrace`, `climate`, `craft`, `bond|unbond`,
`school|shrine|well`, `assets`, `importgltf`, `character`,
`undo|redo`, `save|load <path>`, `scenario <path>`.

- `weather_scrub years=<n> [tide=<m>]` — the frontend weather control.
  Years advance the simulation in Rust in weekly steps (aging/seasons/
  ecology run exactly as under `tick`); that time advance is a simulation
  pass, **not undoable** (like `tick`). Tide (metres, ±50) shifts every
  cell's standing water (clamped ≥ 0) as one undoable transaction.
  Years range 0–200.
- `save`/`load` use the **save format**; `scenario` uses the **scenario
  format** (heights/water/plants/agents JSON). Don't feed one to the other.
- Not in the core model (by design, not oversights): generic `spawn`
  (use `place*`/`plant`/`agent`), `rotate`/`scale` of existing parcels
  (rotation exists only at placement; parcel size is fixed at creation),
  `reparent` (parcels have no hierarchy).

## Determinism (measured 2026-12-13)

- **Bit-exact replay contract**: an identical input tape — same
  `command`/`tick`/`reset`/`load_scene` sequence with the sim **paused**
  (manual ticks only) — replays bit-identically across processes and
  across save/load. Proven by `crates/niu-core/tests/stdio_protocol.rs`
  (byte-identical saves from two fresh processes) and the in-process
  double-build test in waken-core. Tick paths iterate only ordered maps
  (BTreeMap/BTreeSet); there is no HashMap/HashSet in the simulation path.
- **Live auto-tick sessions are wall-clock driven** (60 Hz loop in the sim
  thread): how many auto-ticks land between two editor commands depends on
  scheduling, exactly like any running game loop. Replay guarantees cover
  paused input tapes, not live sessions. In-session save→load is always
  bit-exact regardless.

## Plugins (data + WASM + native)

The core loads plugins at startup from the plugins root
(`NIU_PLUGINS_DIR` env, else `<engine>/plugins` in dev, or
`plugins/` next to the packaged exe). Each subdirectory with a
`plugin.json` contributes named commands that expand into the core
editor language — a project extends the engine without core edits.
Three kinds (full contract + ABIs in `plugins/README.md`):

```json
{ "name": "my-pack", "version": "1", "description": "...",
  "commands": [ { "name": "raise2", "expand": "raise {args}" } ],
  "wasm":    { "module": "plugin.wasm", "entry": "niu_expand", "commands": ["wasm_raise"] },
  "native":  { "module": "plugin.dll",  "entry": "niu_expand", "commands": ["native_flatten"] } }
```

- **Data macros**: `{args}` in the expansion is replaced by the tokens
  after the command name; without `{args}`, remaining tokens are appended.
- **WASM**: sandboxed (wasmi; no host imports defined, fuel-capped per
  expansion). Host writes `{"command":..,"args":..}` JSON at memory
  offset 1024, calls `entry(ptr,len) -> i64` packed
  `(out_ptr << 32) | out_len`; module writes `{"expand":"..."}` there.
- **Native**: C ABI `int32_t entry(const char* name, const char* args,
  char* out, int32_t cap)` returning expansion length or -1. Native
  code runs with **full process trust** — load only your own/audited
  libraries. See `docs/SECURITY.md`.
- Load order is sorted by directory name (deterministic); later packs win
  on command-name collisions.
- Plugin command names of **enabled** packs are appended to
  `hello.capabilities`.
- `command` with payload `"plugins"` lists loaded packs:
  `[{name, version, description, commands:[...], enabled}]`.
- Runtime management (no restart): `command` payload
  `plugin_toggle name=<pack> enabled=<0|1>` enables/disables a pack
  (disabled packs neither advertise nor expand); `plugin_reload`
  rescans the plugins root (the shell's Install Folder copies a
  picked folder there first).
- Ships: `plugins/example-terrace-pack/` (macros `flatten3`, `pond`,
  `raise3`), `plugins/example-wasm/` (`wasm_raise`, `wasm_flatten`),
  `plugins/example-native/` (`native_flatten`, `native_raise`).
  Verified by `code_plugins_wasm_and_native_expand` in
  `crates/niu-core/tests/stdio_protocol.rs`.

## Editor commands (shell vocabulary)

Beyond terrain/agent basics (`help` lists all), the core implements the
Electron shell's key=value vocabulary — with or without the
`apply_editor_command` wrapper prefix:

`transform id=.. pos=x,y,z rot=x,y,z(deg) scale=x,y,z` ·
`move_entity id=.. x=.. y=.. z=..` ·
`spawn_entity kind=<agent|plant|fungi|barrel|crate|prop|structure|house|sphere> x=.. z=.. [name=..]` ·
`duplicate_entity src=<id>` ·
`delete_entity id=<id>[,<id>...]` (terrain cells skipped) ·
`reparent_entity id=<id> parent=<id|root>` (cycle-refused) ·
`update_entity id=<id> name=..` ·
`set_visibility id=<id> visible=<bool>` ·
`add_component|remove_component id=<id> component=<tag>` ·
`set_exposure id=<parcel> [material=..] years=.. sunUv=.. hydration=.. saltMolKg=..` ·
`clear_colonization id=<parcel>` ·
`expand_terrain dir=<east|west|north|south|all> cells=<n>` ·
`set_mass id=<parcel> massKg=<kg>` · `step_sim ticks=<n>` ·
`batch_macro kind=<moss_timber|salt_expose_all|ground_all_props>` ·
`replace_placeholder assetId=<type_id> source=<path>` · `materials`

Semantics limits (honest errors, never silent fakes): transform position
works for parcels (placement-validated move) and agents/organisms
(cell relink); terrain/market/grain positions are derived and refuse.
Rotation/scale/name/visibility/component tags are persisted editor state
(in save v3 as additive optional keys; exposure doses on parcels/cells
are persisted in appended save-row fields). Full text: `EDITOR_HELP` in
`crates/waken-core/src/lib.rs`.

## Running it

1. Core: `cargo build --manifest-path crates/niu-core/Cargo.toml`
   (on this host, MinGW-w64 must be on PATH for the C++ solver crates:
   `$env:PATH = "C:\mingw64\bin;" + $env:PATH` in PowerShell).
2. Frontend: in `FRONTEND/untitled-dec-13-2026-7-12-42-pm/` —
   `npm install`, `npm run build` (Electron-ready `dist/`).
3. Shell: in `niu-shell/` — `npm install`, `npm run build:main`, `npm start`
   (loads the built frontend from `../FRONTEND/untitled-dec-13-2026-7-12-42-pm/dist`;
   packaged builds load `resources/frontend`). Other override: `NIU_CORE_PATH`.
4. Packaged: electron-builder extraResources ships `niu-core.exe` +
   the FRONTEND `dist/` (see `niu-shell/package.json`).

There is no dev-server mode in the shipped app: the shell always loads the
built frontend (`--dev` / `NIU_DEV_URL` / Vite on 127.0.0.1:3000 were removed
in the 2026-12-15 one-app consolidation). Opening the frontend outside the
desktop app shows a "launch the desktop app" screen, not a mock editor.

Multiplayer transport (in-core, 2026-12-16): the same JSON-lines protocol
can run over TCP. `--net-host=<port|host:port>` on niu-core makes it serve
clients; `--net-connect=<host:port>` makes an instance forward to a host.
The shell passes `NIU_NET_HOST` / `NIU_NET_CLIENT` env vars through to its
embedded core. Host world is authoritative, trusted LAN only, no auth yet
(join password is planned in `COMPLETION_PLAN_2026-12-16.md` step 6).

## Tests

- `cargo test --manifest-path crates/niu-core/Cargo.toml` — headless stdio
  proof: handshake, play/pause, scenario load, weather_scrub + undo,
  save/reset/load round-trip, structural replay equivalence.
- `cargo test --manifest-path crates/waken-core/Cargo.toml sparse_flow` —
  terrain-flow regression guard.
