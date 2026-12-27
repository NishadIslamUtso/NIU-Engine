# NIU Engine — editor frontend (renderer)

Electron renderer for the NIU Engine editor: Godot-4-style single-window workbench
(3D viewport, docks, Inspector, Scene Tree, NIU Palette, and the specialized workspaces).
**This folder is UI only.** All simulation, world state, saving and undo live in the Rust
core; the renderer talks to it through `src/bridge/` (stdio protocol v1, no HTTP).

See [FRONTEND_FIXES.md](FRONTEND_FIXES.md) for the fixed Google Studio mistakes, the
Rust-first boundary, and the Electron implementation contract.

## Run

Prerequisites: Node.js 18+.

1. Install: `npm install`
2. Production build (Electron `file://`-ready, relative paths): `npm run build`
3. Typecheck: `npm run lint`

There is no browser/mock mode in the shipped app: launch the desktop NIU
Engine app (Electron shell + embedded Rust core). Opening this frontend
outside the app shows a "launch the desktop app" screen. Play/step/save
need the Electron shell + `niu-core` (stdio), wired through the bridge.

## Layout

- `src/bridge/` — wire protocol mirror + Electron/Mock transports (only world channel)
- `src/state/useNiuEngine.tsx` — editor UI state; world snapshots come from Rust
- `src/components/` — docks, viewport, workspaces, modals
- `src/data/initialWorld.ts` — DEMO/PREVIEW pack data only (blank start; real packs via Rust)
- `design/`, `Uploads/` — Stitch design prototypes + owner screenshots (reference)
