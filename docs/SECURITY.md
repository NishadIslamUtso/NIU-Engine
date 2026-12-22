# Security notes (NIU Engine)

Scope: editor shell (Electron) + Rust core (niu-core/waken-core) as shipped
in this folder. Desktop tool; multi-instance use is possible only in the
explicit multiplayer host mode below (trusted LAN). Revisit before any
internet-facing use.

## Trust boundaries

- **Core transport**: by default niu-core speaks **stdio JSON-lines to its
  parent process only** (no ports). Optional multiplayer host mode
  (`--net-host=<port|host:port>`, shell env `NIU_NET_HOST`) also listens on
  TCP and serves the same protocol to `NIU_NET_CLIENT` instances; the host
  world is authoritative. There is **no authentication yet** (join
  password planned, see `COMPLETION_PLAN_2026-12-16.md` step 6): anyone who
  can reach the port can send core commands, so host mode is trusted-LAN
  only. Never port-forward it to the internet.
- **Renderer**: sandboxed (`contextIsolation: true`, `nodeIntegration:
  false`, `sandbox: true`). The only bridge surface is
  `window.niu = {call, saveScene, loadScenePath}`. No filesystem, no Node,
  no network APIs exposed beyond what the packed frontend itself contains.
- **Native dialogs**: save/open paths come from the OS dialogs in the main
  process; the renderer cannot choose arbitrary paths silently except via
  explicit `save_scene`/`load_scene` calls it already controls.

## Plugins (data / WASM / native)

Manifests are parsed as JSON; expansions run as ordinary editor commands
(same authority as typing them in the Agent CLI). Three kinds:

- **Data macros**: expansions only. No code executes.
- **WASM**: sandboxed via wasmi. The host linker defines **no imports**,
  so a module cannot reach the filesystem, network, or host memory
  except through the single `niu_expand` call; execution is fuel-capped
  per expansion (100M units) and input/output sizes are capped (1 MiB).
  Modules are pre-compiled at startup; a module that fails to compile or
  instantiate is disabled with a log line, core keeps running.
- **Native**: loaded in-process via libloading and executed with the
  **full privileges of niu-core**. Treat native plugins exactly like
  installing software: load only your own or audited libraries, from
  directories you control (plugins root / `NIU_PLUGINS_DIR`). There is
  no sandbox, permission prompt, or revocation for native code.

## Code signing (Windows releases)

Release binaries (`niu-core.exe`, the example native plugin DLL, the
packaged app and NSIS installer) are Authenticode-signed with a
**self-signed** certificate, subject `CN=Nishad Islam Utso` (created
2026-12-14, 10-year validity, private key only in the owner's
`CurrentUser\My` store — never commit key material; there is none in
this tree). Sign with `tools/sign_release.ps1`; the public cert is
exported at `certs/NishadIslamUtso.cer` (thumbprint in
`certs/thumbprint.txt`).

Honest limits: self-signed means Windows displays the publisher name
but warns "unknown publisher" and SmartScreen may still prompt until
the cer is imported into Trusted Root Certification Authorities (or a
purchased OV/EV certificate replaces it — same script, just install
that cert in the store and re-run). Signing proves publisher identity
and file integrity **only as far as the trust chain goes**; do not
present self-signed builds as commercially certified.

## Files and saves

- Save files are JSON (serde). They are parsed on load with version
  migration; malformed files produce errors, not crashes (command handlers
  are panic-caught in the sim thread).
- Saves are not size-capped: a hostile/huge save can allocate large memory.
  Only open saves from trusted sources until size limits land.
- Autosave (`userData/niu-autosave.json`) is written by the shell every
  2 minutes and overwritten (previous kept as `.bak`). It is never loaded
  silently on startup.

## Dependencies

- Inventory with licenses: `docs/LICENSES.md` (generated from cargo metadata).
- Electron/Chromium and three.js are the main supply-chain surface;
  `niu-shell` pins Electron 28. Update deliberately with a full retest
  (protocol test + app launch), not automatically.

## Reporting

Local project: report issues to the repo owner. The only network endpoint
is the optional multiplayer host listener above (owner-enabled, trusted
LAN); do not add telemetry without an explicit decision. This project has
no GitHub remote (local-only); upload only when the owner decides.
