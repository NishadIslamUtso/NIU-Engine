---
name: "NIU Engine Studio"
description: "Dense, dark desktop simulation-game engine workbench with cool slate surfaces, muted steel warnings, and semantic status/axis accents."
---

# NIU Engine Studio — Design System (`DESIGN.md`)

## 1. Visual Theme and Atmosphere
NIU Engine is a dense, dark desktop simulation-game engine workbench inspired by Godot 4's clarity and CAD tool precision. Root surfaces are deep cool slate (`#0F141A`) stepping cleanly up to elevated dock headers, containers, and popovers without drop shadows or glossy clutter. Warnings deliberately avoid orange/amber and use muted steel (`#A9BED4`) instead, keeping high-contrast color strictly for semantic status (success green, error coral, primary sky blue) and 3D axis gizmos (X red, Y green, Z blue). Every dock, sidebar, and inner split pane uses uniform 8px `<||>` `<PanelResizeRail>` resize handles.

## 2. Color Palette and Roles
### Primary Foundation (Cool Slate Neutrals)
- **Void Slate (`#0A0E15`)**: Lowest input fields, checkboxes, code/viewport recessed wells.
- **Obsidian Canvas (`#0F141A`)**: Root application background (`bg-surface-dim`).
- **Panel Slate (`#181C23`)**: Header bar, docks, tab strips, scrollbar tracks (`bg-surface-container-low`).
- **Card Slate (`#1C2027`)**: Standard dock cards and panel interiors (`bg-surface-container`).
- **Raised Slate (`#262A31`)**: Hover rows, active controls, slider tracks, dropdown menus (`bg-surface-container-high`).
- **Bright Slate (`#31353C`)**: Tooltips, highest surfaces, secondary button hover (`bg-surface-container-highest`).
- **Hairline Divider (`#363C45`)**: 1px structural borders (`border-outline-variant`).
- **Steel Outline (`#717781`)**: Strong focus/inactive control outlines (`border-outline`).

### Accent and Interactive
- **Sky Signal (`#9ECAFF`)**: Primary accent, active tab indicators, focus rings, key icons (`--color-primary`).
- **Azure Fill (`#3A7AB9`)**: Primary CTA fill, checked boxes, active badge containers (`--color-primary-container`).
- **Deep Harbour (`#004A77`)**: Active nav pill / secondary selection container (`--color-secondary-container`).
- **Ice Ink (`#CFE5FF`)**: Text on secondary/tertiary containers.
- **Slate Blue (`#7FB2E5`)**: Tertiary accents and simulation tags (`--color-tertiary`).

### Typography Hierarchy
- **Crisp Cloud (`#DFE2EC`)**: Primary readable text (`--color-on-surface`).
- **Fog Grey (`#A8ABB4`)**: Secondary labels, metadata, inactive tabs (`--color-on-surface-variant`).
- **Pure White (`#FFFFFF`)**: High-emphasis text on `#3A7AB9` fills.

### Functional Status & 3D Axes
- **Live Emerald (`#63B85A`)**: Running simulation, healthy bridge, positive emotion valence (`--color-success`, Y-axis).
- **Emerald Deep (`#1E4D22`)**: Running Play button background container.
- **Coral Alert (`#FF897D`)**: Errors, stop-destructive hover, negative emotion valence (`--color-error`).
- **Crimson Well (`#93000A`)**: Error banner container.
- **Muted Steel Warning (`#A9BED4`)**: Warnings and neutral emotion valence (NO orange/amber anywhere).
- **Axis Red (`#E05A5A`)** / **Axis Green (`#63B85A`)** / **Axis Blue (`#4E8FE8`)**: 3D transform axes.

```yaml
colors:
  surface-dim: "#0F141A"
  surface: "#0F141A"
  on-surface: "#DFE2EC"
  on-surface-variant: "#A8ABB4"
  surface-container-lowest: "#0A0E15"
  surface-container-low: "#181C23"
  surface-container: "#1C2027"
  surface-container-high: "#262A31"
  surface-container-highest: "#31353C"
  outline-variant: "#363C45"
  outline: "#717781"
  primary: "#9ECAFF"
  on-primary: "#0A0E15"
  primary-container: "#3A7AB9"
  on-primary-container: "#FFFFFF"
  secondary: "#9ECAFF"
  on-secondary: "#0A0E15"
  secondary-container: "#004A77"
  on-secondary-container: "#CFE5FF"
  tertiary: "#7FB2E5"
  on-tertiary: "#0A0E15"
  tertiary-container: "#004A77"
  on-tertiary-container: "#CFE5FF"
  success: "#63B85A"
  on-success: "#0A0E15"
  success-container: "#1E4D22"
  on-success-container: "#DFE2EC"
  error: "#FF897D"
  on-error: "#0A0E15"
  error-container: "#93000A"
  on-error-container: "#DFE2EC"
  warning: "#A9BED4"
  on-warning: "#0A0E15"
  axis-x: "#E05A5A"
  axis-y: "#63B85A"
  axis-z: "#4E8FE8"
```

## 3. Typography Rules
- **Headlines & Panel Titles**: `Red Hat Text`, semibold (`600`).
  - `headline-md`: `16px / 22px`, `-0.1px` tracking
  - `headline-sm`: `13px / 18px`
  - `title-sm`: `12px / 16px`, `+0.1px` tracking
- **Body & Controls**: `Lato`, regular (`400`) / medium (`500`) / semibold (`600`).
  - `body-md`: `13px / 18px`
  - `body-sm`: `12px / 16px`
  - `label-md`: `12px / 16px`, `600`, `+0.1px` tracking
  - `label-sm`: `12px / 14px`, `500`, `+0.2px` tracking
- **Numeric Readouts, Logs & Code**: `Spline Sans Mono`, regular (`400`) / medium (`500`), `12px / 15px`, always `tabular-nums`.
- **Icons**: `Material Symbols Outlined` at `13px–18px` inline with labels (never cramped).

```yaml
typography:
  headline-md:
    fontFamily: "Red Hat Text"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  headline-sm:
    fontFamily: "Red Hat Text"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  title-sm:
    fontFamily: "Red Hat Text"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.1px
  body-md:
    fontFamily: "Lato"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Lato"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-md:
    fontFamily: "Lato"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Lato"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono:
    fontFamily: "Spline Sans Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 15px
    letterSpacing: 0px
```

## 4. Component Stylings
- **Corner Radius**: Tight desktop tool geometry — `2px` (`rounded-xs`) for buttons, inputs, tabs, badges; `4px` (`rounded-sm`) for modals/dropdowns.
- **Borders**: Crisp `1px solid #363C45` everywhere; no heavy drop shadows. Active/focused elements switch border to `#9ECAFF`.
- **Buttons**: Compact (`24px–26px` tall), `whitespace-nowrap`, clear icon + label spacing, never clipped or overlapping neighbors. Primary uses `#3A7AB9` fill / `#FFFFFF` text; secondary uses `#0A0E15` or `#181C23` with `#363C45` border.
- **Inputs & Sliders**: Recessed `#0A0E15` fill with `#363C45` border; checkboxes `13px` square with `#3A7AB9` checked state; range tracks `4px` tall `#262A31` with `10px` square `#9ECAFF` thumb.
- **Mode Tabs & Sub-Lab Navigation**: Flat horizontal strip with bottom `2px` `#9ECAFF` active underline on primary tabs, and pill highlight (`#004A77` / `#CFE5FF`) on Sub-Lab bar. Never clip labels horizontally at `1440×900` — use grouped overflow menu or icon-compact spacing when needed.
- **Docks & Modals**: Resizable edge-to-edge split panes with thin `1px` rails; modals centered over `#0F141A/80` backdrop with header bar, scrolling body, and crisp right-aligned action footer.

```yaml
rounded:
  none: 0px
  xs: 2px
  sm: 4px
  DEFAULT: 2px
```

## 5. Layout Principles
- **Target Desktop Viewport**: `1440×900` minimum (must fit with ZERO horizontal button overlap or label clipping).
- **Spacing Unit**: `4px` base (`2px`, `4px`, `8px`, `12px`, `16px`, `24px` gutters).
- **Frameless Top Header (`32px–36px`)**: Left = Brand + compact grouped menus (`Scene`, `Project`, `Tools`, `Layout`, `Labs`, `Help`); Center = concise primary mode tabs (`3D`, `Shaders`, `Animate`, `Visual`, `Script`, `Assets`, `Debug`, `Settings`); Right = Undo/Redo, Play/Pause/Step/Stop transport, Save, Window Controls. Core status badge moves cleanly to the Bottom Status/Dock bar so the header breathes.
- **3D Viewport Toolbars**: Two ultra-clean non-overlapping rows — Row 1 (Mode: Objects/Terrain/Chunks + Transform tools + Grid/Snap/Terrain indicator), Row 2 (Camera preset + Render flags grouped cleanly with `flex-wrap`/dropdown overflow so nothing clips at 1440px).
- **3-Column + Bottom Dock Shell**: Left Dock (`~248px`: Scene Tree, FileSystem, Palette), Fluid Center (`1fr`: 3D Canvas or Active Lab), Right Dock (`~300px`: Inspector/Node/History/NIU), Bottom Dock (`~170px`: Output/Debugger/Audio/Animation/Engine Live + slim status line).

```yaml
spacing:
  gutter-xxs: 2px
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
```

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## 6. Stitch Generation Notes
- Atmosphere: precision desktop game-engine IDE, ultra-crisp dark slate, zero orange/amber, high information density without crowding or clipped text.
- Canonical palette: Obsidian Canvas `#0F141A`, Panel Slate `#181C23`, Card Slate `#1C2027`, Raised Slate `#262A31`, Hairline Divider `#363C45`, Sky Signal `#9ECAFF`, Azure Fill `#3A7AB9`, Live Emerald `#63B85A`, Coral Alert `#FF897D`, Muted Steel Warning `#A9BED4`, Crisp Cloud `#DFE2EC`, Fog Grey `#A8ABB4`.
- All screens must strictly fit `1440×900` desktop frames with zero overlapping buttons or truncated text labels.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`

## 7. v3 Implementation Parity Notes (2026-12-27)
- Added missing Tailwind v4 `@theme` tokens in `frontend/src/index.css` (`--text-title-md: 13px`, `--text-body-xs: 11px`, `--text-mono-xs: 10.5px`, `--text-mono-lg: 13px`, `--spacing-gutter-xxs: 2px`) so all compact controls match this scale instead of falling back to `16px`.
- Removed cluttered instructional banners and floating viewport hints (`ShadersWorkspace`, `PluginManagerWorkspace`, `LeftDock` `"Measured"` rows, `SceneViewport3D` hint box).
- Every dock and workspace split pane uses the rewritten `PanelResizeRail` (horizontal/vertical, `invert` for right-side rails) with widened clamp ranges (`160..520`, `220..620`, `60..420`).
- Default 3D scene boots `data/village.json` paused at Tick 0 with realistic PBR lighting, grounded organisms/agents, basin water surface, architectural parcel/market/well meshes, and `proxies: false`.
