# Waken World — Complete 3D Asset Inventory (AI-ready)

> Status 2026-12-16: design inventory (what could be built), not a list of
> shipped assets. Implementation status is tracked in `PLAN.md` and
> `COMPLETION_PLAN_2026-12-16.md` at the engine root.

Every named master asset from the merged master document, with **scale, origin, material, poly budget, interactivity/physics and animation** so an AI (or a modeler) can build it. NPC character/people models (`CHAR_*`) are excluded per request; creatures (`CREA_*`) are included. Section 8 is non-3D, listed for completeness. Machine-readable copy: `assets/3d/asset_register.csv`.

## Global conventions

- **Units:** metres (1 unit = 1 m). **Up:** +Y. **Origin:** model base (ground/feet contact) by default; `center` where noted. **Format:** single-scene `.glb`, meters, Y-up, PBR or flat-toon.
- **Poly budgets:** per asset at delivered LOD. Characters 1,500–15,000; props 100–3,000; buildings 1,000–25,000; landmarks 5,000–50,000+; creatures 300–25,000.
- **Textures:** 512–1024 albedo/normal/roughness (or 2–3 band toon). Palette: warm Albion earthy (amber `#b07030`, tan `#d09050`, brown `#503010`, olive `#705030`, dark `#1a1510`, teal shadow `#103030`); banner accents red/green/cream.
- **Scale reference:** adult 1.80 m; door 2.0–2.4 m; crate 0.3–0.5 m; barrel 0.7–0.9 m; stall 3×2×2.5 m; street 8–12 m.
- **Dimension derivation:** archetype-derived from the `Class` column + reference scale; named species use species data size/mass. Review hero items against the source spec. `—` = state/material/non-3D, not a single mesh.

## 1. GLOBAL WORLD, TERRAIN, WATER & CLIMATE

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `WorldMap_SevenRegions_EmberSea` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `WorldMap_135km2_PlayEnvelope` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Alveria_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Jinwa_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Kaigan_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Zaravara_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Vishala_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Vanga_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Angkoria_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `KharSe_IslandShore` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `IronIsles_Landform` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `OuterWaters_Straits` | route | 0–20 × 2–20 × 50–500 | base | terrain / path | 1,000–10,000 | static; walkable/floodable | none | — | linear corridor (road/river/strait) |
| `MountainPass_RouteSet` | route | 0–20 × 2–20 × 50–500 | base | terrain / path | 1,000–10,000 | static; walkable/floodable | none | — | linear corridor (road/river/strait) |
| `DesertCaravan_RouteSet` | route | 0–20 × 2–20 × 50–500 | base | terrain / path | 1,000–10,000 | static; walkable/floodable | none | — | linear corridor (road/river/strait) |
| `RiverCrossing_RouteSet` | route | 0–20 × 2–20 × 50–500 | base | terrain / path | 1,000–10,000 | static; walkable/floodable | none | — | linear corridor (road/river/strait) |
| `SeaLane_RouteSet` | route | 0–20 × 2–20 × 50–500 | base | terrain / path | 1,000–10,000 | static; walkable/floodable | none | — | linear corridor (road/river/strait) |
| `EmberVeil_NavigationHazard` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `EmberSea_Bathymetry` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Coastline_Eroded` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Delta_ChannelNetwork` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Island_ReefShelf` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Riverbank_Cutaway` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Floodplain_ElevationBands` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Marsh_CausewayGround` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Karst_CaveInterior` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `RockCliff_Overhang` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Quarry_Face` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Mudflat_Tidal` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Snowline_HighMountain` | geo_landform | 0–80 × 20–500 × 20–500 | base | terrain / ground | 5,000–50,000 | static collision; erosion/weather states | none | — | map-relative; 135 km² play envelope |
| `Topsoil_DryLoam` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Topsoil_WetLoam` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Clay_Bar` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Alluvial_Silt` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Peat_Marsh` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `River_Mud` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Packed_Earth` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Laterite` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Desert_Sand` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Gravel_Bed` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Limestone_Bedrock` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Granite_Bedrock` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Sandstone_Bedrock` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Slate_Rock` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Volcanic_Rock` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `River_Scree` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Snow_Crust` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Seasonal_Ice` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Paddy_Mud` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Brick_Rubble` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Ash_Deposit` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Charcoal_Soil` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `SaltCrust` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Wetland_ReedMat` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Forest_Litter` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Terracotta_Soil` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Coral_Rubble` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Shore_Pebble` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Plastered_Surface` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `Stone_Paving_Set` | surface_material | 0.05–0.5 × 2–4 × 2–4 | base | texture material | 200–1,000 | none | none | — | tileable ground-material patch |
| `EmberSea_CalmSurface` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `EmberSea_StormSurface` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `River_Current_Slow` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `River_Current_Fast` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `River_Backwater` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Flood_RiseState` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Flood_RecessionState` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Monsoon_Channel_Full` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Monsoon_Channel_Low` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Reservoir_Full` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Reservoir_Silted` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Canal_Flow` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Sluice_Gate_Flow` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Well_WaterColumn` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Spring_Seep` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Waterfall_Small` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Tidal_Inlet` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Mangrove_Channel` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Ice_River` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Rain_Puddle` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Cistern_Water` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Aqueduct_Flow` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `WaterWheel_Stream` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `ContaminatedWater_VisualCue` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Drought_Waterline` | water_body | 0–20 × 20–200 × 20–200 | base | water shader | 2,000–20,000 | buoyancy / flow / level states | none | — | state or mesh |
| `Weather_Clear` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_CloudBank` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Drizzle` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_MonsoonRain` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Downpour` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Thunderstorm` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Hail` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Snowfall` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Blizzard` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_FogLowland` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_FogRiver` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_DustHaze` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_HeatHaze` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_Drought` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_ColdSnap` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_HighWind` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_CoastalSquall` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Weather_SeaMist` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `LightningStrike` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `FloodWarning_SkyCue` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `FireWeather_DryWind` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Season_SpringTransition` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Season_RainOnset` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Season_DrySeason` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Season_Winter` | weather_state | — × — × — | — | VFX / particles | — | affects visibility/weather | none | — | state set, not a unique mesh |
| `Alveria_Willow` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Alveria_Oak` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Alveria_HedgeRow` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Alveria_MoorGrass` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Alveria_IvyWall` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Jinwa_Ginkgo` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Jinwa_Plum` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Jinwa_Bamboo` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Jinwa_Mulberry` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Kaigan_BlackPine` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Kaigan_Maple` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Kaigan_Sakura` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Kaigan_BambooGrove` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Zaravara_DatePalm` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Zaravara_OasisShrub` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Zaravara_DuneGrass` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Vishala_Banyan` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Vishala_PalmyraPalm` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Vishala_SalForest` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Vishala_MonsoonGrass` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Vanga_Mangrove` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Vanga_ReedBed` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Vanga_WaterHyacinth` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Vanga_RicePaddy` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Angkoria_JungleCanopy` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Angkoria_Bamboo` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Angkoria_Fern` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Angkoria_FloodplainTree` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Common_CropPlot` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Common_Orchard` | veg_shrub | 0.5–3 × 1–4 × 1–4 | base | foliage | 300–1,500 | static | sway | — | planted shrub |
| `Common_WeedPatch` | veg_reed | 0.3–2 × 0.3–1 × 0.3–1 | base | reed/cane | 200–800 | static | sway | — | reed / grass / mat |
| `Common_Deadwood` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Common_RootMat` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |
| `Common_SeasonalLeafStates` | veg_tree | 0.5–25 × 1–15 × 1–15 | base | bark/leaf | 300–1,500 | static; collision trunk | wind sway | — | per-species size (see §1E) |

## 2. ARCHITECTURE — SHARED CONSTRUCTION COMPONENTS

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `Foundation_StoneFooting` | foundation | 1–2 × 4–12 × 4–12 | base | stone/brick | 500–3,000 | static; load-bearing | none | — | footprint 4–12 m |
| `Foundation_PileSet` | foundation | 1–2 × 4–12 × 4–12 | base | stone/brick | 500–3,000 | static; load-bearing | none | — | footprint 4–12 m |
| `Foundation_RaisedTimber` | foundation | 1–2 × 4–12 × 4–12 | base | stone/brick | 500–3,000 | static; load-bearing | none | — | footprint 4–12 m |
| `Wall_StoneRubble` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_CutStone` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_RammedEarth` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_BurntBrick` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_Adobe` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_TimberFrame` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_BambooWattle` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_StiltHouse` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_PlasterFinish` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_TerracottaPanel` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_MudBrick` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_CorbelledStone` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Wall_InteriorPartition` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Floor_Earth` | floor_module | 0.2–0.5 × 2–4 × 2–4 | base | wood/brick/stone | 500–2,000 | static; wear/damage | none | — | floor tile/module |
| `Floor_Plank` | floor_module | 0.2–0.5 × 2–4 × 2–4 | base | wood/brick/stone | 500–2,000 | static; wear/damage | none | — | floor tile/module |
| `Floor_Brick` | floor_module | 0.2–0.5 × 2–4 × 2–4 | base | wood/brick/stone | 500–2,000 | static; wear/damage | none | — | floor tile/module |
| `Floor_StoneFlag` | floor_module | 0.2–0.5 × 2–4 × 2–4 | base | wood/brick/stone | 500–2,000 | static; wear/damage | none | — | floor tile/module |
| `Floor_TatamiMat` | floor_module | 0.2–0.5 × 2–4 × 2–4 | base | wood/brick/stone | 500–2,000 | static; wear/damage | none | — | floor tile/module |
| `Floor_TerracottaTile` | floor_module | 0.2–0.5 × 2–4 × 2–4 | base | wood/brick/stone | 500–2,000 | static; wear/damage | none | — | floor tile/module |
| `Roof_Thatched` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_TimberShingle` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_ClayTile` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_CurvedTile` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_DomedMasonry` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_FlatTerrace` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_PagodaTier` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Roof_StiltHouse` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `Beam_Timber` | beam | 0.3 × 0.3 × 6 | base | timber/bamboo | 100–500 | static; structural | none | — | load-bearing member |
| `Beam_Bamboo` | beam | 0.3 × 0.3 × 6 | base | timber/bamboo | 100–500 | static; structural | none | — | load-bearing member |
| `Column_Wood` | column | 3–6 × 0.5–1 × 0.5–1 | base | wood/stone/brick | 200–1,000 | static; structural | none | — | load-bearing member |
| `Column_Stone` | column | 3–6 × 0.5–1 × 0.5–1 | base | wood/stone/brick | 200–1,000 | static; structural | none | — | load-bearing member |
| `Column_Brick` | column | 3–6 × 0.5–1 × 0.5–1 | base | wood/stone/brick | 200–1,000 | static; structural | none | — | load-bearing member |
| `Lintel_Stone` | lintel | 0.3 × 0.4 × 4 | base | stone/timber | 100–500 | static; structural | none | — | span member |
| `Lintel_Timber` | lintel | 0.3 × 0.4 × 4 | base | stone/timber | 100–500 | static; structural | none | — | span member |
| `Arch_Brick` | arch | 2–4 × 2–4 × 2 | base | brick/stone | 500–2,000 | static; structural | none | — | arch span |
| `Arch_Stone` | arch | 2–4 × 2–4 × 2 | base | brick/stone | 500–2,000 | static; structural | none | — | arch span |
| `Vault_Ribbed` | vault | 4–8 × 4–8 × 4–8 | base | stone/brick | 2,000–6,000 | static; structural | none | — | ribbed/barrel vault |
| `Vault_Barrel` | vault | 4–8 × 4–8 × 4–8 | base | stone/brick | 2,000–6,000 | static; structural | none | — | ribbed/barrel vault |
| `Dome_Masonry` | dome | 4–12 × 4–12 × 4–12 | base | masonry | 3,000–10,000 | static; structural | none | — | masonry dome |
| `Stair_Stone` | stair | 0.3–0.6 × 1.2–2.4 × 1–3 | base | stone/timber | 300–1,500 | walkable; step collision | none | — | step run/rise |
| `Stair_Timber` | stair | 0.3–0.6 × 1.2–2.4 × 1–3 | base | stone/timber | 300–1,500 | walkable; step collision | none | — | step run/rise |
| `Stair_Stepwell` | stair | 0.3–0.6 × 1.2–2.4 × 1–3 | base | stone/timber | 300–1,500 | walkable; step collision | none | — | step run/rise |
| `Ramp_Earth` | stair | 0.3–0.6 × 1.2–2.4 × 1–3 | base | stone/timber | 300–1,500 | walkable; step collision | none | — | step run/rise |
| `Bridge_Timber` | bridge_module | 0.3–1 × 1–3 × 4–20 | base | timber/stone/bamboo | 1,000–5,000 | walkable; load/collapse | none | — | span/deck |
| `Bridge_StoneArch` | arch | 2–4 × 2–4 × 2 | base | brick/stone | 500–2,000 | static; structural | none | — | arch span |
| `Bridge_SuspensionRope` | bridge_module | 0.3–1 × 1–3 × 4–20 | base | timber/stone/bamboo | 1,000–5,000 | walkable; load/collapse | none | — | span/deck |
| `Bridge_Bamboo` | bridge_module | 0.3–1 × 1–3 × 4–20 | base | timber/stone/bamboo | 1,000–5,000 | walkable; load/collapse | none | — | span/deck |
| `Causeway_Earth` | causeway | 0.5–2 × 2–6 × 4–30 | base | earth/stone | 1,000–4,000 | walkable; flood states | none | — | road/embankment |
| `Causeway_Stone` | causeway | 0.5–2 × 2–6 × 4–30 | base | earth/stone | 1,000–4,000 | walkable; flood states | none | — | road/embankment |
| `Drain_Stone` | drainage | 0.2–1 × 0.2–1 × 0.5–3 | base | stone/wood | 100–800 | flow/water | none | — | drain/gutter |
| `Gutter_Wood` | drainage | 0.2–1 × 0.2–1 × 0.5–3 | base | stone/wood | 100–800 | flow/water | none | — | drain/gutter |
| `Chimney_Masonry` | drainage | 0.2–1 × 0.2–1 × 0.5–3 | base | stone/wood | 100–800 | flow/water | none | — | drain/gutter |
| `Window_Shutter` | window | 1–2 × 0.8–1.5 × 0.05–0.2 | base | wood/glass/lattice/paper | 100–800 | view/light; breakable | none | — | open/closed variants |
| `Window_Lattice` | window | 1–2 × 0.8–1.5 × 0.05–0.2 | base | wood/glass/lattice/paper | 100–800 | view/light; breakable | none | — | open/closed variants |
| `Window_PaperScreen` | window | 1–2 × 0.8–1.5 × 0.05–0.2 | base | wood/glass/lattice/paper | 100–800 | view/light; breakable | none | — | open/closed variants |
| `Window_StainedGlass` | window | 1–2 × 0.8–1.5 × 0.05–0.2 | base | wood/glass/lattice/paper | 100–800 | view/light; breakable | none | — | open/closed variants |
| `Door_Plank` | gate | 3–5 × 2–4 × 0.5 | base | wood/metal/stone | 1,000–4,000 | open/close; bar | none | — | gatehouse leaf |
| `Door_Carved` | gate | 3–5 × 2–4 × 0.5 | base | wood/metal/stone | 1,000–4,000 | open/close; bar | none | — | gatehouse leaf |
| `Door_GateLeaf` | gate | 3–5 × 2–4 × 0.5 | base | wood/metal/stone | 1,000–4,000 | open/close; bar | none | — | gatehouse leaf |
| `Gatehouse_Arched` | arch | 2–4 × 2–4 × 2 | base | brick/stone | 500–2,000 | static; structural | none | — | arch span |
| `Gatehouse_Timber` | gate | 3–5 × 2–4 × 0.5 | base | wood/metal/stone | 1,000–4,000 | open/close; bar | none | — | gatehouse leaf |
| `Gate_Barred` | gate | 3–5 × 2–4 × 0.5 | base | wood/metal/stone | 1,000–4,000 | open/close; bar | none | — | gatehouse leaf |
| `Lock_Wooden` | hardware | 0.05–0.5 × 0.05–0.5 × 0.05–0.5 | base | wood/metal | 50–500 | static; interact | none | — | lock/hinge/peg/nail/rope |
| `Lock_Metal` | hardware | 0.05–0.5 × 0.05–0.5 × 0.05–0.5 | base | wood/metal | 50–500 | static; interact | none | — | lock/hinge/peg/nail/rope |
| `Hinge_Set` | hardware | 0.05–0.5 × 0.05–0.5 × 0.05–0.5 | base | wood/metal | 50–500 | static; interact | none | — | lock/hinge/peg/nail/rope |
| `Peg_Set` | hardware | 0.05–0.5 × 0.05–0.5 × 0.05–0.5 | base | wood/metal | 50–500 | static; interact | none | — | lock/hinge/peg/nail/rope |
| `Nail_Set` | hardware | 0.05–0.5 × 0.05–0.5 × 0.05–0.5 | base | wood/metal | 50–500 | static; interact | none | — | lock/hinge/peg/nail/rope |
| `Lashing_Rope` | hardware | 0.05–0.5 × 0.05–0.5 × 0.05–0.5 | base | wood/metal | 50–500 | static; interact | none | — | lock/hinge/peg/nail/rope |
| `Scaffold_Bamboo` | scaffold | 4–12 × 4–12 × 6–12 | base | bamboo/timber | 1,000–4,000 | static; climb/collapses | none | — | temporary structure |
| `Scaffold_Timber` | scaffold | 4–12 × 4–12 × 6–12 | base | bamboo/timber | 1,000–4,000 | static; climb/collapses | none | — | temporary structure |
| `Ladder_Rope` | scaffold | 4–12 × 4–12 × 6–12 | base | bamboo/timber | 1,000–4,000 | static; climb/collapses | none | — | temporary structure |
| `Ladder_Wood` | scaffold | 4–12 × 4–12 × 6–12 | base | bamboo/timber | 1,000–4,000 | static; climb/collapses | none | — | temporary structure |
| `Hoist_Capstan` | scaffold | 4–12 × 4–12 × 6–12 | base | bamboo/timber | 1,000–4,000 | static; climb/collapses | none | — | temporary structure |
| `RoofRepair_Patch` | roof_module | 1–2.5 × 4–8 × 4–8 | base | thatch/clay/timber | 1,000–3,000 | static; fire/flood states | none | — | roof module/span |
| `WallRepair_Patch` | wall_module | 1.0 × 2.0 × 0.5 | base | stone/wood/earth | 1,000–3,000 | static; damage states | none | — | modular wall module |
| `Rubble_Small` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `Rubble_Large` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `BurnDamage_Wood` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `SmokeDamage_Interior` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `FloodDamage_Plaster` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `RotDamage_Timber` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `StructuralCrack_Stone` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |
| `StructuralCrack_Brick` | damage_state | same as parent × same as parent × same as parent | base | damage variants | same as parent | static; damage overlays | none | — | repair/rubble/burn/rot/crack overlays |

## 3. ARCHITECTURE — REGIONAL BUILDINGS (by region)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `ALV_Vaelden_CathedralExterior` | building:cathedral | 60 × 40 × 30 | base | stone | 5,000–25,000 | static; enter/explore | ambient | — | tall nave + bell tower |
| `ALV_Cathedral_NaveInterior` | building:cathedral | 60 × 40 × 30 | base | stone | 5,000–25,000 | static; enter/explore | ambient | — | tall nave + bell tower |
| `ALV_Cathedral_Choir` | building:cathedral | 60 × 40 × 30 | base | stone | 5,000–25,000 | static; enter/explore | ambient | — | tall nave + bell tower |
| `ALV_Cathedral_ChapterHouse` | building:cathedral | 60 × 40 × 30 | base | stone | 5,000–25,000 | static; enter/explore | ambient | — | tall nave + bell tower |
| `ALV_Cathedral_BellTower` | building:cathedral | 60 × 40 × 30 | base | stone | 5,000–25,000 | static; enter/explore | ambient | — | tall nave + bell tower |
| `ALV_ParishChurch` | building:church | 20 × 15 × 12 | base | stone/wood | 3,000–10,000 | static; enter/explore | ambient | — | parish church |
| `ALV_AbbeyCloister` | building:abbey | 30 × 30 × 20 | base | stone | 5,000–15,000 | static; enter/explore | ambient | — | cloister/dormitory complex |
| `ALV_AbbeyDormitory` | building:abbey | 30 × 30 × 20 | base | stone | 5,000–15,000 | static; enter/explore | ambient | — | cloister/dormitory complex |
| `ALV_CastleKeep` | building:keep | 40 × 20 × 20 | base | stone | 5,000–15,000 | static; enter/explore | ambient | — | castle keep |
| `ALV_Castle_GreatHall` | building:great_hall | 18 × 30 × 15 | base | timber/stone | 3,000–10,000 | static; enter/explore | ambient | — | great hall |
| `ALV_Castle_Kitchen` | building:kitchen | 8 × 8 × 6 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | kitchen |
| `ALV_Castle_Gatehouse` | building:gatehouse | 10 × 8 × 6 | base | stone/wood | 2,000–6,000 | static; enter/explore | ambient | — | gatehouse |
| `ALV_CurtainWall` | building:curtain_wall | 3 × 200 × 2 | base | stone | 5,000–20,000 | static; enter/explore | ambient | — | long wall segment |
| `ALV_WatchTower` | building:watchtower | 22 × 8 × 8 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | watch tower |
| `ALV_TimberHouse` | building:timber_house | 6 × 8 × 8 | base | timber | 2,000–6,000 | static; enter/explore | ambient | — | timber-framed house |
| `ALV_ThatchedCottage` | building:cottage | 5 × 6 × 5 | base | thatch/wood | 1,500–4,000 | static; enter/explore | ambient | — | thatched cottage |
| `ALV_StoneTownhouse` | building:townhouse | 7 × 8 × 6 | base | stone/wood | 2,000–6,000 | static; enter/explore | ambient | — | stone townhouse |
| `ALV_Bakehouse` | building:bakehouse | 7 × 8 × 6 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | bakehouse |
| `ALV_ApothecaryShop` | building:apothecary | 7 × 8 × 6 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | apothecary shop |
| `ALV_Guildhall` | building:guildhall | 20 × 20 × 15 | base | stone/timber | 5,000–12,000 | static; enter/explore | ambient | — | guildhall |
| `ALV_MarketCross` | building:market_cross | 10 × 8 × 8 | base | stone | 2,000–5,000 | static; enter/explore | ambient | — | market cross |
| `ALV_MarketStall` | building:market_stall | 3 × 3 × 2 | base | wood/cloth | 500–2,000 | static; enter/explore | ambient | — | market stall |
| `ALV_TownHall` | building:town_hall | 20 × 25 × 15 | base | stone/timber | 5,000–12,000 | static; enter/explore | ambient | — | town hall |
| `ALV_Courtroom` | building:courtroom | 12 × 15 × 12 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | courtroom |
| `ALV_HospitalWard` | building:hospital_ward | 15 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | hospital ward |
| `ALV_Almshouse` | building:almshouse | 10 × 15 × 12 | base | stone/wood | 2,500–6,000 | static; enter/explore | ambient | — | almshouse |
| `ALV_Watermill` | building:watermill | 12 × 10 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | watermill |
| `ALV_MillRace` | building:mill_race | 0.5 × 2 × 100 | base | wood/stone | 1,000–4,000 | static; enter/explore | ambient | — | mill race (linear) |
| `ALV_BridgeGate` | building:bridge_gate | 10 × 10 × 8 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | bridge gate |
| `ALV_RiverQuay` | building:river_quay | 2 × 2 × 100 | base | stone | 2,000–6,000 | static; enter/explore | ambient | — | river quay (linear) |
| `ALV_CityWall_Walkway` | building:city_wall_walkway | 3 × 200 × 2 | base | stone | 5,000–20,000 | static; enter/explore | ambient | — | wall walkway (linear) |
| `ALV_GuildWorkshop` | building:guild_workshop | 12 × 12 × 10 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | guild workshop |
| `ALV_BrewHouse` | building:brewhouse | 10 × 10 × 8 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | brewhouse |
| `ALV_StableYard` | building:stable_yard | 6 × 20 × 15 | base | timber/stone | 3,000–8,000 | static; enter/explore | ambient | — | stable yard |
| `ALV_PublicOven` | building:public_oven | 6 × 6 × 5 | base | stone/wood | 1,500–4,000 | static; enter/explore | ambient | — | public oven |
| `ALV_WellHouse` | building:well_house | 5 × 6 × 5 | base | stone | 1,500–4,000 | static; enter/explore | ambient | — | well house |
| `ALV_CemeteryChapel` | building:cemetery_chapel | 8 × 12 × 10 | base | stone | 2,000–5,000 | static; enter/explore | ambient | — | cemetery chapel |
| `ALV_PoorhouseKitchen` | building:poorhouse_kitchen | 7 × 8 × 6 | base | stone/wood | 2,000–4,000 | static; enter/explore | ambient | — | poorhouse kitchen |
| `ALV_DetentionCell` | building:detention_cell | 4 × 3 × 3 | base | stone | 1,000–3,000 | static; enter/explore | ambient | — | detention cell |
| `JIN_Jinan_PalaceCompound` | building:palace_compound | 100 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; enter/explore | ambient | — | palace-city compound |
| `JIN_Palace_AudienceHall` | building:audience_hall | 15 × 30 × 20 | base | stone/wood | 8,000–20,000 | static; enter/explore | ambient | — | audience hall |
| `JIN_Palace_InnerCourt` | building:inner_court | 10 × 60 × 60 | base | stone/wood | 10,000–30,000 | static; enter/explore | ambient | — | inner court |
| `JIN_Palace_Archive` | building:archive | 12 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | archive |
| `JIN_Palace_GateTower` | building:gate_tower | 20 × 10 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | gate tower |
| `JIN_WardGate` | building:ward_gate | 10 × 8 × 6 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | ward gate |
| `JIN_RammedEarth_CityWall` | building:city_wall | 4 × 200 × 2 | base | stone | 5,000–20,000 | static; enter/explore | ambient | — | city wall |
| `JIN_CeremonialAxis_Road` | building:ceremonial_axis | 0.5 × 3 × 500 | base | earth/stone | 3,000–10,000 | static; enter/explore | ambient | — | ceremonial axis (linear) |
| `JIN_AncestralHall` | building:ancestral_hall | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | ancestral hall |
| `JIN_ConfucianSchool` | building:confucian_school | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | Confucian school |
| `JIN_BuddhistTemple` | building:buddhist_temple | 35 × 25 × 20 | base | wood/brick/stone | 8,000–20,000 | static; enter/explore | ambient | — | Buddhist temple |
| `JIN_DaoistShrine` | building:daoist_shrine | 16 × 12 × 10 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | Daoist shrine |
| `JIN_Pagoda_Timber` | building:pagoda_timber | 45 × 15 × 15 | base | timber | 8,000–20,000 | static; enter/explore | ambient | — | timber pagoda |
| `JIN_Pagoda_Brick` | building:pagoda_brick | 30 × 20 × 20 | base | brick/stone | 6,000–15,000 | static; enter/explore | ambient | — | brick pagoda |
| `JIN_RiverMarketHall` | building:river_market_hall | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | river market hall |
| `JIN_Granary_Imperial` | building:granary_imperial | 12 × 30 × 20 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | imperial granary |
| `JIN_Granary_Village` | building:granary_village | 8 × 10 × 10 | base | wood | 2,000–5,000 | static; enter/explore | ambient | — | village granary |
| `JIN_RiceMill` | building:rice_mill | 10 × 12 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | rice mill |
| `JIN_Waterwheel_Bamboo` | building:waterwheel_bamboo | 6 × 5 × 5 | base | bamboo/wood | 1,000–3,000 | static; enter/explore | ambient | — | bamboo waterwheel |
| `JIN_ArchBridge` | building:arch_bridge | 2 × 1.5 × 20 | base | stone/wood | 2,000–6,000 | static; enter/explore | ambient | — | arch bridge (span) |
| `JIN_FerryLanding` | building:ferry_landing | 2 × 30 × 20 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | ferry landing |
| `JIN_CourtyardHouse` | building:courtyard_house | 8 × 10 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | courtyard house |
| `JIN_TimberPavilion` | building:timber_pavilion | 10 × 8 × 8 | base | timber | 2,000–5,000 | static; enter/explore | ambient | — | timber pavilion |
| `JIN_TeaHouse` | building:tea_house | 8 × 8 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | tea house |
| `JIN_CalligraphyShop` | building:calligraphy_shop | 8 × 8 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | calligraphy shop |
| `JIN_HerbalistShop` | building:herbalist_shop | 8 × 8 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | herbalist shop |
| `JIN_Forge` | building:forge | 8 × 10 × 8 | base | stone/wood | 2,500–6,000 | static; enter/explore | ambient | — | forge |
| `JIN_Armory` | building:armory | 10 × 15 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | armory |
| `JIN_CommanderyFort` | building:commandery_fort | 15 × 30 × 25 | base | stone/earth | 8,000–20,000 | static; enter/explore | ambient | — | commandery fort |
| `JIN_TownGate` | building:town_gate | 8 × 8 × 6 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | town gate |
| `JIN_CanalSluice` | building:canal_sluice | 4 × 10 × 10 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | canal sluice |
| `JIN_LeveeWatchPost` | building:levee_watch | 12 × 8 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | levee watch post |
| `JIN_ObservatoryPlatform` | building:observatory | 15 × 10 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | observatory |
| `JIN_TombMound` | building:tomb_mound | 10 × 20 × 20 | base | earth/stone | 3,000–8,000 | static; enter/explore | ambient | — | tomb mound |
| `JIN_BurialChamber` | building:burial_chamber | 8 × 10 × 10 | base | stone/earth | 3,000–8,000 | static; enter/explore | ambient | — | burial chamber |
| `JIN_StoneStelePavilion` | building:stele_pavilion | 12 × 10 × 10 | base | stone | 2,500–6,000 | static; enter/explore | ambient | — | stele pavilion |
| `JIN_Warehouse` | building:warehouse | 10 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | warehouse |
| `JIN_StreetKitchen` | building:street_kitchen | 8 × 8 × 8 | base | wood/stone | 2,000–4,000 | static; enter/explore | ambient | — | street kitchen |
| `JIN_MarketLane` | building:market_lane | 3 × 200 × 10 | base | wood/stone | 3,000–10,000 | static; enter/explore | ambient | — | market lane (linear) |
| `KAI_Baikai_HarborGate` | building:harbor_gate | 12 × 10 × 8 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | harbor gate |
| `KAI_Baikai_Dockyard` | building:dockyard | 8 × 50 × 30 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | dockyard |
| `KAI_FishMarket` | building:fish_market | 10 × 15 × 12 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | fish market |
| `KAI_Castle_Tenshu` | building:tenshu | 40 × 20 × 20 | base | wood/stone | 10,000–25,000 | static; enter/explore | ambient | — | castle tenshu |
| `KAI_Castle_StoneBase` | building:stone_base | 10 × 20 × 15 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | castle stone base |
| `KAI_Castle_Yagura` | building:yagura | 25 × 15 × 15 | base | wood/stone | 6,000–15,000 | static; enter/explore | ambient | — | yagura tower |
| `KAI_Castle_MainGate` | building:main_gate | 12 × 8 × 6 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | main gate |
| `KAI_Castle_Moat` | building:moat | 2 × 3 × 500 | base | water/earth | 2,000–8,000 | static; enter/explore | ambient | — | moat (linear) |
| `KAI_Castle_Bailey` | building:bailey | 15 × 40 × 40 | base | stone/wood | 8,000–20,000 | static; enter/explore | ambient | — | castle bailey |
| `KAI_Castle_LordResidence` | building:lord_residence | 15 × 25 × 20 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | lord residence |
| `KAI_Castle_Storehouse` | building:storehouse | 10 × 15 × 12 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | storehouse |
| `KAI_Castle_Armory` | building:armory | 10 × 15 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | armory |
| `KAI_Castle_TeaRoom` | building:tea_room | 8 × 8 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | tea room |
| `KAI_SamuraiResidence` | building:samurai_residence | 15 × 20 × 15 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | samurai residence |
| `KAI_MerchantHouse` | building:merchant_house | 10 × 12 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | merchant house |
| `KAI_CraftStreet` | building:craft_street | 4 × 200 × 10 | base | wood/stone | 3,000–10,000 | static; enter/explore | ambient | — | craft street (linear) |
| `KAI_Smithy` | building:smithy | 8 × 10 × 8 | base | stone/wood | 2,500–6,000 | static; enter/explore | ambient | — | smithy |
| `KAI_CarpenterYard` | building:carpenter_yard | 8 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | carpenter yard |
| `KAI_SakeBrewery` | building:sake_brewery | 10 × 15 × 12 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | sake brewery |
| `KAI_TeaHouse` | building:tea_house | 8 × 8 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | tea house |
| `KAI_NohStage` | building:noh_stage | 8 × 12 × 8 | base | wood | 2,500–6,000 | static; enter/explore | ambient | — | Noh stage |
| `KAI_ShrineTorii` | building:torii | 10 × 4 × 4 | base | wood/stone | 1,000–3,000 | static; enter/explore | ambient | — | torii gate |
| `KAI_ShrineGrove` | building:shrine_grove | 15 × 30 × 30 | base | wood/stone/foliage | 3,000–8,000 | static; enter/explore | ambient | — | shrine grove |
| `KAI_BuddhistTemple` | building:buddhist_temple | 35 × 25 × 20 | base | wood/brick/stone | 8,000–20,000 | static; enter/explore | ambient | — | Buddhist temple |
| `KAI_TempleFortress` | building:temple_fortress | 25 × 40 × 30 | base | stone/wood | 10,000–25,000 | static; enter/explore | ambient | — | temple fortress |
| `KAI_Pagoda` | building:pagoda | 35 × 20 × 20 | base | wood/brick | 8,000–20,000 | static; enter/explore | ambient | — | pagoda |
| `KAI_RiceStorehouse` | building:rice_storehouse | 10 × 15 × 12 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | rice storehouse |
| `KAI_RicePaddyTerrace` | building:paddy_terrace | 0.5 × 3 × 200 | base | earth/stone | 2,000–8,000 | static; enter/explore | ambient | — | rice paddy terrace (linear) |
| `KAI_CharcoalKiln` | building:charcoal_kiln | 6 × 8 × 6 | base | stone/earth | 2,000–5,000 | static; enter/explore | ambient | — | charcoal kiln |
| `KAI_Bathhouse` | building:bathhouse | 10 × 12 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | bathhouse |
| `KAI_TownWall` | building:town_wall | 4 × 200 × 2 | base | stone | 5,000–20,000 | static; enter/explore | ambient | — | town wall (long) |
| `KAI_WatchBeacon` | building:watch_beacon | 20 × 6 × 6 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | watch beacon |
| `KAI_IslandLanding` | building:island_landing | 2 × 30 × 20 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | island landing |
| `KAI_RopeBridge` | building:rope_bridge | 1 × 1 × 30 | base | wood/rope | 2,000–6,000 | static; enter/explore | ambient | — | rope bridge (span) |
| `KAI_HotSpringBath` | building:hot_spring_bath | 10 × 20 × 15 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | hot spring bath |
| `KAI_CoastalWatchtower` | building:coastal_watchtower | 20 × 15 × 15 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | coastal watchtower |
| `KAI_RefugeeShelter` | building:refugee_shelter | 10 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | refugee shelter |
| `ZAR_Zaravana_Citadel` | building:citadel | 100 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; enter/explore | ambient | — | citadel |
| `ZAR_Citadel_NorthEnclosure` | building:enclosure | 50 × 50 × 50 | base | stone/earth | 10,000–30,000 | static; enter/explore | ambient | — | citadel enclosure |
| `ZAR_Citadel_SouthEnclosure` | building:enclosure | 50 × 50 × 50 | base | stone/earth | 10,000–30,000 | static; enter/explore | ambient | — | citadel enclosure |
| `ZAR_AblaqPalace` | building:ablaq_palace | 25 × 40 × 30 | base | stone/mosaic | 8,000–20,000 | static; enter/explore | ambient | — | Ablaq palace |
| `ZAR_GreatIwan_AudienceHall` | building:audience_hall | 15 × 30 × 20 | base | stone/wood | 8,000–20,000 | static; enter/explore | ambient | — | audience hall |
| `ZAR_AlNasir_Mosque` | building:mosque | 30 × 20 × 20 | base | stone/brick | 8,000–20,000 | static; enter/explore | ambient | — | mosque |
| `ZAR_Qalawun_Complex` | building:complex | 50 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; enter/explore | ambient | — | complex |
| `ZAR_Qalawun_Madrasa` | building:madrasa | 20 × 30 × 25 | base | stone/brick | 8,000–20,000 | static; enter/explore | ambient | — | madrasa |
| `ZAR_Qalawun_MaristanWard` | building:maristan | 20 × 40 × 30 | base | stone/brick | 10,000–25,000 | static; enter/explore | ambient | — | hospital/madrasa complex |
| `ZAR_Qalawun_Mausoleum` | building:mausoleum | 20 × 25 × 20 | base | stone/brick | 6,000–15,000 | static; enter/explore | ambient | — | mausoleum |
| `ZAR_Baybars_Mosque` | building:mosque | 30 × 20 × 20 | base | stone/brick | 8,000–20,000 | static; enter/explore | ambient | — | mosque |
| `ZAR_Baybars_Khanqah` | building:khanqah | 20 × 40 × 30 | base | stone/brick | 10,000–25,000 | static; enter/explore | ambient | — | khanqah |
| `ZAR_SultanHasan_MadrasaMosque` | building:madrasa | 20 × 30 × 25 | base | stone/brick | 8,000–20,000 | static; enter/explore | ambient | — | madrasa |
| `ZAR_Market_SuqStreet` | building:suq_street | 4 × 200 × 10 | base | wood/stone | 3,000–10,000 | static; enter/explore | ambient | — | suq street (linear) |
| `ZAR_Funduq_CourtyardInn` | building:funduq | 15 × 30 × 30 | base | stone/earth | 8,000–20,000 | static; enter/explore | ambient | — | courtyard inn/funduq |
| `ZAR_Caravanserai_Desert` | building:caravanserai | 15 × 60 × 60 | base | stone/earth | 15,000–30,000 | static; enter/explore | ambient | — | caravanserai |
| `ZAR_Khan_alTradeYard` | building:khan_al_trade | 15 × 40 × 30 | base | stone/earth | 8,000–20,000 | static; enter/explore | ambient | — | trade yard |
| `ZAR_Hammam` | building:hammam | 12 × 20 × 15 | base | stone/brick | 5,000–12,000 | static; enter/explore | ambient | — | hammam |
| `ZAR_Sabil_Fountain` | building:sabil_fountain | 15 × 10 × 10 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | sabil fountain |
| `ZAR_Cistern_Dome` | building:cistern_dome | 20 × 15 × 15 | base | stone | 6,000–15,000 | static; enter/explore | ambient | — | cistern dome |
| `ZAR_Aqueduct_Arcade` | building:aqueduct_arcade | 10 × 10 × 100 | base | stone | 10,000–30,000 | static; enter/explore | ambient | — | aqueduct arcade (linear) |
| `ZAR_WaterWheel` | building:water_wheel | 8 × 5 × 5 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | water wheel |
| `ZAR_RiverLanding` | building:river_landing | 2 × 40 × 20 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | river landing |
| `ZAR_MudbrickHouse` | building:mudbrick_house | 8 × 10 × 10 | base | mudbrick | 2,500–6,000 | static; enter/explore | ambient | — | mudbrick house |
| `ZAR_CourtyardHouse` | building:courtyard_house | 8 × 10 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | courtyard house |
| `ZAR_Madrasa_LectureIwan` | building:lecture_iwan | 15 × 20 × 15 | base | stone/mortar | 5,000–12,000 | static; enter/explore | ambient | — | lecture iwan |
| `ZAR_Scriptorium` | building:scriptorium | 10 × 15 × 12 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | scriptorium |
| `ZAR_ObservatoryTerrace` | building:observatory_terrace | 15 × 20 × 15 | base | stone/earth | 4,000–10,000 | static; enter/explore | ambient | — | observatory terrace |
| `ZAR_MetalForge` | building:metal_forge | 8 × 12 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | metal forge |
| `ZAR_TanneryYard` | building:tannery_yard | 10 × 20 × 15 | base | earth/wood | 3,000–8,000 | static; enter/explore | ambient | — | tannery yard |
| `ZAR_BreadOven_Tannur` | building:bread_oven_tannur | 6 × 4 × 4 | base | earth/stone | 1,500–4,000 | static; enter/explore | ambient | — | tannur oven |
| `ZAR_Mosque_Minaret` | building:minaret | 50 × 6 × 6 | base | stone/brick | 8,000–20,000 | static; enter/explore | ambient | — | minaret |
| `ZAR_Cemetery_Mausoleum` | building:cemetery_mausoleum | 20 × 30 × 20 | base | stone/brick | 6,000–15,000 | static; enter/explore | ambient | — | cemetery mausoleum |
| `ZAR_Barracks_Courtyard` | building:barracks | 15 × 40 × 30 | base | stone/wood | 8,000–20,000 | static; enter/explore | ambient | — | barracks |
| `ZAR_Citadel_Stable` | building:citadel_stable | 12 × 30 × 20 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | citadel stable |
| `ZAR_CaravanWell` | building:caravan_well | 3 × 10 × 10 | base | stone/earth | 1,500–4,000 | static; enter/explore | ambient | — | caravan well |
| `ZAR_OasisGarden` | building:oasis_garden | 10 × 30 × 30 | base | earth/plant | 5,000–12,000 | static; enter/explore | ambient | — | oasis garden |
| `VIS_Deogarh_TempleComplex` | building:complex | 50 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; enter/explore | ambient | — | complex |
| `VIS_Temple_Mandapa` | building:mandapa | 15 × 20 × 15 | base | stone | 5,000–12,000 | static; enter/explore | ambient | — | temple mandapa |
| `VIS_Temple_Sanctum` | building:sanctum | 15 × 10 × 10 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | temple sanctum |
| `VIS_Temple_Tower` | building:temple_tower | 40 × 15 × 15 | base | stone | 8,000–20,000 | static; enter/explore | ambient | — | temple tower |
| `VIS_Temple_Gateway` | building:gateway | 15 × 10 × 10 | base | stone | 4,000–10,000 | static; enter/explore | ambient | — | temple gateway |
| `VIS_Shrine_Courtyard` | building:shrine_courtyard | 15 × 30 × 30 | base | stone/plant | 5,000–12,000 | static; enter/explore | ambient | — | shrine courtyard |
| `VIS_Stepwell_Baoli` | building:baoli | 20 × 20 × 20 | base | stone | 8,000–20,000 | static; enter/explore | ambient | — | stepwell baoli |
| `VIS_Stepwell_StairFlight` | building:stair_flight | 15 × 10 × 10 | base | stone | 4,000–10,000 | static; enter/explore | ambient | — | stepwell stair flight |
| `VIS_Stepwell_WaterLanding` | building:water_landing | 5 × 20 × 20 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | stepwell water landing |
| `VIS_Stepwell_Pavilion` | building:stepwell_pavilion | 15 × 15 × 15 | base | stone | 5,000–12,000 | static; enter/explore | ambient | — | stepwell pavilion |
| `VIS_Tank_Ghat` | building:tank_ghat | 5 × 30 × 10 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | tank ghat |
| `VIS_Monastery_Courtyard` | building:monastery_courtyard | 15 × 40 × 40 | base | stone/wood | 8,000–20,000 | static; enter/explore | ambient | — | monastery courtyard |
| `VIS_Monastery_Cells` | building:monastery_cells | 5 × 4 × 4 | base | stone/wood | 1,000–3,000 | static; enter/explore | ambient | — | monastery cell |
| `VIS_Scriptorium` | building:scriptorium | 10 × 15 × 12 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | scriptorium |
| `VIS_VillageSabhaHall` | building:village_sabha | 12 × 20 × 15 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | village sabha hall |
| `VIS_MarketArcade` | building:market_arcade | 10 × 40 × 10 | base | stone/wood | 6,000–15,000 | static; enter/explore | ambient | — | market arcade |
| `VIS_CourtyardHouse` | building:courtyard_house | 8 × 10 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | courtyard house |
| `VIS_ArtisanWorkshop` | building:artisan_workshop | 10 × 12 × 10 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | artisan workshop |
| `VIS_StoneCarverYard` | building:stone_carver_yard | 10 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | stone carver yard |
| `VIS_IronworkingShop` | building:ironworking_shop | 10 × 15 × 12 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | ironworking shop |
| `VIS_BrickKiln` | building:brick_kiln | 8 × 10 × 8 | base | brick/stone | 2,500–6,000 | static; enter/explore | ambient | — | brick kiln |
| `VIS_WellPlatform` | building:well_platform | 8 × 10 × 10 | base | stone | 2,500–6,000 | static; enter/explore | ambient | — | well platform |
| `VIS_BanyanAssemblyGround` | building:banyan_assembly | 15 × 50 × 50 | base | plant/stone | 5,000–12,000 | static; enter/explore | ambient | — | banyan assembly ground |
| `VIS_RiverGhat` | building:river_ghat | 3 × 50 × 10 | base | stone | 4,000–10,000 | static; enter/explore | ambient | — | river ghat (linear) |
| `VIS_CremationGhat` | building:cremation_ghat | 3 × 50 × 10 | base | stone/earth | 3,000–8,000 | static; enter/explore | ambient | — | cremation ghat |
| `VIS_HaveliCourtyard` | building:haveli | 15 × 25 × 25 | base | stone/wood | 6,000–15,000 | static; enter/explore | ambient | — | haveli courtyard |
| `VIS_Granary` | building:granary | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | granary |
| `VIS_WeaversHouse` | building:weavers_house | 10 × 12 × 10 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | weavers house |
| `VIS_TempleKitchen` | building:temple_kitchen | 8 × 10 × 8 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | temple kitchen |
| `VIS_PilgrimRestHouse` | building:pilgrim_rest | 10 × 15 × 12 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | pilgrim rest house |
| `VIS_GardenPavilion` | building:garden_pavilion | 12 × 15 × 15 | base | stone/wood/plant | 4,000–10,000 | static; enter/explore | ambient | — | garden pavilion |
| `VIS_RockCutShrine` | building:rock_cut_shrine | 20 × 20 × 20 | base | stone | 6,000–15,000 | static; enter/explore | ambient | — | rock-cut shrine |
| `VAN_Tamra_RiverPort` | building:river_port | 5 × 60 × 30 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | river port |
| `VAN_RiverPier` | building:river_pier | 2 × 30 × 10 | base | wood/stone | 2,000–6,000 | static; enter/explore | ambient | — | river pier |
| `VAN_FerryGhat` | building:ferry_ghat | 3 × 40 × 20 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | ferry ghat |
| `VAN_Boatyard` | building:boatyard | 8 × 30 × 20 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | boatyard |
| `VAN_BoatShed` | building:boat_shed | 10 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | boat shed |
| `VAN_FishSmokehouse` | building:fish_smokehouse | 8 × 10 × 8 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | fish smokehouse |
| `VAN_RiceCourtyard` | building:rice_courtyard | 5 × 40 × 40 | base | earth/wood | 4,000–10,000 | static; enter/explore | ambient | — | rice courtyard |
| `VAN_RiceMill` | building:rice_mill | 10 × 12 × 10 | base | wood/stone | 2,500–6,000 | static; enter/explore | ambient | — | rice mill |
| `VAN_WeavingHouse` | building:weaving_house | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | weaving house |
| `VAN_LoomHall` | building:loom_hall | 12 × 30 × 20 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | loom hall |
| `VAN_TerracottaTemple` | building:terracotta_temple | 20 × 25 × 20 | base | terracotta/stone | 6,000–15,000 | static; enter/explore | ambient | — | terracotta temple |
| `VAN_Monastery_SomapuraInspired` | building:monastery_somapura | 20 × 50 × 50 | base | brick/stone | 10,000–25,000 | static; enter/explore | ambient | — | monastic complex |
| `VAN_Monastery_Cells` | building:monastery_cells | 5 × 4 × 4 | base | stone/wood | 1,000–3,000 | static; enter/explore | ambient | — | monastery cell |
| `VAN_Monastery_CentralShrine` | building:central_shrine | 25 × 20 × 20 | base | brick/stone | 8,000–20,000 | static; enter/explore | ambient | — | central shrine |
| `VAN_Monastery_Archive` | building:archive | 12 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | archive |
| `VAN_MudStiltHouse` | building:mudstilt_house | 8 × 10 × 10 | base | mud/bamboo | 2,500–6,000 | static; enter/explore | ambient | — | mud-stilt house |
| `VAN_BambooStiltHouse` | building:bamboo_stilt_house | 10 × 10 × 10 | base | bamboo/wood | 3,000–8,000 | static; enter/explore | ambient | — | bamboo-stilt house |
| `VAN_BrickMarketHall` | building:brick_market_hall | 12 × 20 × 15 | base | brick/stone | 4,000–10,000 | static; enter/explore | ambient | — | brick market hall |
| `VAN_EmbarkationSteps` | building:embarkation_steps | 5 × 20 × 10 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | embarkation steps |
| `VAN_DeltaWatchPlatform` | building:delta_watch | 15 × 15 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | delta watch platform |
| `VAN_ChannelSluice` | building:channel_sluice | 4 × 10 × 10 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | channel sluice |
| `VAN_Embankment` | building:embankment | 1 × 2 × 200 | base | earth/stone | 2,000–8,000 | static; enter/explore | ambient | — | embankment (linear) |
| `VAN_MangroveFishCamp` | building:mangrove_fish_camp | 10 × 20 × 20 | base | wood/plant | 3,000–8,000 | static; enter/explore | ambient | — | mangrove fish camp |
| `VAN_FloodSeasonGranary` | building:granary | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | granary |
| `VAN_VillageShrine` | building:village_shrine | 10 × 10 × 10 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | village shrine |
| `VAN_RiverMarketFloat` | building:river_market_float | 3 × 30 × 15 | base | wood | 2,000–6,000 | static; enter/explore | ambient | — | river market float |
| `VAN_MonasticKitchen` | building:monastic_kitchen | 8 × 10 × 8 | base | stone/wood | 2,000–5,000 | static; enter/explore | ambient | — | monastic kitchen |
| `VAN_ClayWorkshop` | building:clay_workshop | 10 × 15 × 12 | base | earth/wood | 3,000–8,000 | static; enter/explore | ambient | — | clay workshop |
| `VAN_CooperativeCourtyard` | building:cooperative_courtyard | 10 × 30 × 30 | base | stone/wood | 5,000–12,000 | static; enter/explore | ambient | — | cooperative courtyard |
| `VAN_Ropewalk` | building:ropewalk | 5 × 15 × 30 | base | wood | 2,000–5,000 | static; enter/explore | ambient | — | ropewalk |
| `VAN_BambooBridge` | building:bamboo_bridge | 1 × 1 × 30 | base | bamboo/wood | 2,000–6,000 | static; enter/explore | ambient | — | bamboo bridge (span) |
| `VAN_RainCatchment` | building:rain_catchment | 5 × 20 × 20 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | rain catchment |
| `VAN_RiverboatLanding` | building:riverboat_landing | 2 × 30 × 20 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | riverboat landing |
| `VAN_CharterHouse` | building:charter_house | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | charter house |
| `VAN_ForestEdgeShelter` | building:forest_edge_shelter | 10 × 15 × 15 | base | wood/plant | 2,500–6,000 | static; enter/explore | ambient | — | forest-edge shelter |
| `ANG_AngkorTown_RiverMarket` | building:angkor_town | 15 × 60 × 40 | base | stone/wood | 10,000–25,000 | static; enter/explore | ambient | — | Angkor town |
| `ANG_TempleMountain_OuterGallery` | building:outer_gallery | 30 × 100 × 80 | base | stone | 15,000–40,000 | static; enter/explore | ambient | — | outer gallery |
| `ANG_TempleMountain_CentralSanctum` | building:central_sanctum | 30 × 50 × 40 | base | stone | 15,000–40,000 | static; enter/explore | ambient | — | central sanctum |
| `ANG_TempleMountain_Causeway` | building:causeway | 2 × 2 × 200 | base | earth/stone | 3,000–10,000 | static; enter/explore | ambient | — | causeway |
| `ANG_TempleMountain_Gopura` | building:gopura | 20 × 15 × 12 | base | stone | 8,000–20,000 | static; enter/explore | ambient | — | gopura gateway |
| `ANG_BayonInspired_FaceTower` | building:face_tower | 18 × 10 × 10 | base | stone | 6,000–15,000 | static; enter/explore | ambient | — | face tower |
| `ANG_Baray_Reservoir` | building:baray | 5 × 200 × 200 | base | water/earth | 10,000–30,000 | static; enter/explore | ambient | — | baray reservoir |
| `ANG_Baray_Sluice` | building:baray | 5 × 200 × 200 | base | water/earth | 10,000–30,000 | static; enter/explore | ambient | — | baray reservoir |
| `ANG_Canal_Main` | building:canal_main | 2 × 10 × 500 | base | water/stone | 5,000–15,000 | static; enter/explore | ambient | — | canal (linear) |
| `ANG_Canal_Silted` | building:canal_silted | 2 × 10 × 500 | base | water/earth | 5,000–15,000 | static; enter/explore | ambient | — | silted canal (linear) |
| `ANG_Causeway_Road` | building:causeway_road | 1 × 2 × 500 | base | earth/stone | 3,000–10,000 | static; enter/explore | ambient | — | causeway road (linear) |
| `ANG_CityGate_FiveTower` | building:city_gate_five | 25 × 20 × 15 | base | stone | 10,000–25,000 | static; enter/explore | ambient | — | five-tower city gate |
| `ANG_StiltHouse_River` | building:stilt_house_river | 10 × 10 × 10 | base | wood/stilt | 3,000–8,000 | static; enter/explore | ambient | — | river stilt house |
| `ANG_StiltHouse_Floodplain` | building:stilt_house_floodplain | 10 × 10 × 10 | base | wood/stilt | 3,000–8,000 | static; enter/explore | ambient | — | floodplain stilt house |
| `ANG_SpiritHouse` | building:spirit_house | 5 × 3 × 3 | base | wood/stone | 1,000–3,000 | static; enter/explore | ambient | — | spirit house |
| `ANG_Shrine_Courtyard` | building:shrine_courtyard | 15 × 30 × 30 | base | stone/plant | 5,000–12,000 | static; enter/explore | ambient | — | shrine courtyard |
| `ANG_BronzeDrumHall` | building:bronze_drum_hall | 15 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | bronze drum hall |
| `ANG_RicePaddy_WaterGrid` | building:paddy | 0.5 × 3 × 200 | base | earth/stone | 2,000–8,000 | static; enter/explore | ambient | — | rice paddy |
| `ANG_FishSmokingRack` | building:fish_smoking_rack | 5 × 5 × 3 | base | wood | 1,000–3,000 | static; enter/explore | ambient | — | fish smoking rack |
| `ANG_Longhouse` | building:longhouse | 8 × 30 × 10 | base | wood | 3,000–8,000 | static; enter/explore | ambient | — | longhouse |
| `ANG_BambooBridge` | building:bamboo_bridge | 1 × 1 × 30 | base | bamboo/wood | 2,000–6,000 | static; enter/explore | ambient | — | bamboo bridge (span) |
| `ANG_Waterwheel` | building:water_wheel | 8 × 5 × 5 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | water wheel |
| `ANG_ReservoirLanding` | building:reservoir_landing | 3 × 40 × 20 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | reservoir landing |
| `ANG_TempleWorkshop` | building:temple_workshop | 10 × 15 × 12 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | temple workshop |
| `ANG_StoneCarvingYard` | building:carving_yard | 10 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | carving yard |
| `ANG_CanalRepairCamp` | building:canal_repair_camp | 5 × 30 × 20 | base | wood/stone | 2,000–6,000 | static; enter/explore | ambient | — | canal repair camp |
| `ANG_ForestMarket` | building:forest_market | 5 × 20 × 15 | base | wood/plant | 2,000–5,000 | static; enter/explore | ambient | — | forest market |
| `ANG_RiverFerry` | building:river_ferry | 3 × 20 × 15 | base | wood/stone | 2,000–5,000 | static; enter/explore | ambient | — | river ferry |
| `ANG_RoyalEnclosure` | building:royal_enclosure | 50 × 80 × 60 | base | stone/earth | 15,000–40,000 | static; enter/explore | ambient | — | royal enclosure |
| `ANG_TempleArchive` | building:temple_archive | 12 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | temple archive |
| `ANG_StairTerrace` | building:stair_terrace | 10 × 20 × 20 | base | stone | 4,000–10,000 | static; enter/explore | ambient | — | stair terrace |
| `ANG_StatueGallery` | building:statue_gallery | 10 × 50 × 10 | base | stone | 5,000–12,000 | static; enter/explore | ambient | — | statue gallery (linear) |
| `ANG_GuardianLionGate` | building:guardian_lion_gate | 10 × 8 × 6 | base | stone | 3,000–8,000 | static; enter/explore | ambient | — | guardian lion gate |
| `ANG_NagaBalustrade` | building:naga_balustrade | 3 × 2 × 30 | base | stone | 2,000–6,000 | static; enter/explore | ambient | — | naga balustrade (linear) |
| `ANG_FloodRefugePlatform` | building:flood_refuge | 15 × 30 × 20 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | flood refuge platform |
| `ANG_CommunityRiceStore` | building:community_rice_store | 12 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | community rice store |
| `KHS_OldHarbor_Breakwater` | building:old_harbor_breakwater | 3 × 500 × 20 | base | stone/earth | 5,000–15,000 | static; enter/explore | ambient | — | breakwater (linear) |
| `KHS_BeaconTower` | building:beacon_tower | 35 × 10 × 10 | base | stone/wood | 5,000–15,000 | static; enter/explore | ambient | — | beacon tower |
| `KHS_CharterHall` | building:charter_hall | 15 × 30 × 20 | base | stone/wood | 6,000–15,000 | static; enter/explore | ambient | — | charter hall |
| `KHS_OldCouncilChamber` | building:council_chamber | 12 × 20 × 15 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | council chamber |
| `KHS_QuayMarket` | building:quay_market | 6 × 50 × 20 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | quay market |
| `KHS_MixedStyleWarehouse` | building:warehouse | 10 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | warehouse |
| `KHS_DryDock` | building:dry_dock | 15 × 60 × 30 | base | wood/stone | 10,000–25,000 | static; enter/explore | ambient | — | dry dock |
| `KHS_Ropewalk` | building:ropewalk | 5 × 15 × 30 | base | wood | 2,000–5,000 | static; enter/explore | ambient | — | ropewalk |
| `KHS_ShipwrightHall` | building:shipwright_hall | 15 × 40 × 25 | base | wood/stone | 8,000–20,000 | static; enter/explore | ambient | — | shipwright hall |
| `KHS_CisternCourt` | building:cistern_court | 15 × 30 × 20 | base | stone | 5,000–12,000 | static; enter/explore | ambient | — | cistern court |
| `KHS_OldGatehouse` | building:old_gatehouse | 12 × 12 × 8 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | old gatehouse |
| `KHS_AbandonedForeignQuarter` | building:foreign_quarter | 20 × 100 × 100 | base | mixed | 20,000–50,000 | static; enter/explore | ambient | — | foreign quarter |
| `KHS_RebuiltForeignQuarter` | building:foreign_quarter | 20 × 100 × 100 | base | mixed | 20,000–50,000 | static; enter/explore | ambient | — | foreign quarter |
| `KHS_SeaWall` | building:sea_wall | 5 × 200 × 10 | base | stone/earth | 5,000–20,000 | static; enter/explore | ambient | — | sea wall (linear) |
| `KHS_Tavern` | building:tavern | 12 × 20 × 15 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | tavern |
| `KHS_Inn` | building:inn | 15 × 25 × 20 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | inn |
| `KHS_RepairYard` | building:repair_yard | 10 × 40 × 25 | base | wood/stone | 5,000–12,000 | static; enter/explore | ambient | — | repair yard |
| `KHS_TradeArchive` | building:trade_archive | 12 × 20 × 15 | base | wood/stone | 3,000–8,000 | static; enter/explore | ambient | — | trade archive |
| `KHS_LocalShrineCluster` | building:shrine_cluster | 15 × 30 × 30 | base | stone/wood | 5,000–12,000 | static; enter/explore | ambient | — | shrine cluster |
| `KHS_MarketCanopy` | building:market_canopy | 15 × 20 × 15 | base | wood/cloth | 4,000–10,000 | static; enter/explore | ambient | — | market canopy |
| `KHS_FerryTerminal` | building:ferry_terminal | 10 × 30 × 20 | base | wood/stone | 4,000–10,000 | static; enter/explore | ambient | — | ferry terminal |
| `KHS_StormShelter` | building:storm_shelter | 10 × 20 × 15 | base | stone/wood | 3,000–8,000 | static; enter/explore | ambient | — | storm shelter |
| `KHS_QuarantineHouse` | building:quarantine_house | 12 × 20 × 15 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | quarantine house |
| `KHS_CouncilAnnex` | building:council_annex | 12 × 20 × 15 | base | stone/wood | 4,000–10,000 | static; enter/explore | ambient | — | council annex |

## 4. HOUSEHOLD, FOOD, CRAFT, TRADE & FIELD PROPS

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `PROP_BedFrame` | furniture | 2 × 1 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_BedMat` | furniture | 2 × 1 × 0.1 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_BeddingRoll` | furniture | 2 × 0.6 × 0.1 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Cradle` | furniture | 1 × 0.7 × 0.6 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Stool` | furniture | 0.4 × 0.4 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Bench` | furniture | 1.5 × 0.5 × 0.5 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_LowTable` | furniture | 1.2 × 0.8 × 0.75 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_WritingDesk` | furniture | 1.8 × 1 × 0.75 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Shelf` | furniture | 1.5 × 0.4 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_StorageChest` | furniture | 0.9 × 0.6 × 0.5 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_WovenBasket` | furniture | 0.5 × 0.5 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_GrainSack` | furniture | 0.5 × 0.5 × 0.5 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_ClayJar_Small` | furniture | 0.18 × 0.18 × 0.18 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_ClayJar_Large` | furniture | 0.45 × 0.45 × 0.45 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_WaterJug` | furniture | 0.3 × 0.2 × 0.2 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_CookingPot` | furniture | 0.5 × 0.5 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_CookingBowl` | furniture | 0.4 × 0.4 × 0.15 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_PlateWood` | furniture | 0.35 × 0.35 × 0.05 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_PlateCeramic` | furniture | 0.35 × 0.35 × 0.05 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Ladle` | furniture | 0.4 × 0.05 × 0.05 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_KnifeKitchen` | furniture | 0.3 × 0.05 × 0.05 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_MortarPestle` | furniture | 0.3 × 0.3 × 0.3 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_HandMill` | furniture | 0.8 × 0.8 × 0.8 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Hearth` | furniture | 1.5 × 1 × 0.8 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Cookfire` | furniture | 1 × 1 × 0.8 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_BreadOven` | furniture | 2 × 1.5 × 1 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_TandoorVariant` | small_prop | 1.5 × 1.5 × 1.5 | base | mixed | 100–2,000 | static; pick up/use | none | — | small prop |
| `PROP_TannurVariant` | small_prop | 0.05–1.2 × 0.1–1.0 × 0.1–1.0 | base | mixed | 100–2,000 | static; pick up/use | none | — | small prop |
| `PROP_CookingTripod` | furniture | 1.5 × 1.5 × 1.5 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_FuelBundle` | furniture | 0.8 × 0.3 × 0.3 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_OilLamp` | furniture | 0.15 × 0.15 × 0.15 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_CandleLantern` | furniture | 0.3 × 0.3 × 0.3 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_IncenseBurner` | furniture | 0.3 × 0.3 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Broom` | furniture | 1.2 × 0.1 × 0.1 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_WashTub` | furniture | 0.8 × 0.8 × 0.6 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_LatrineScreen` | furniture | 2 × 2 × 0.05 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_Clothesline` | furniture | 5 × 0.1 × 0.1 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_FoldingScreen` | furniture | 1.5 × 2 × 0.1 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_PrayerMat` | furniture | 1 × 2 × 0.05 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_ShrineShelf` | furniture | 1 × 0.5 × 0.4 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_ChildToy_Wood` | furniture | 0.3 × 0.3 × 0.3 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `PROP_RepairPatchKit` | furniture | 0.3 × 0.3 × 0.2 | base | wood/cloth/stone | 300–3,000 | static; carry/stack | none | — | furniture; per-item scale in §4/§5 |
| `TOOL_Hoe_WoodIronVariants` | farm_tool | 1.2 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Sickle` | farm_tool | 0.4 × 0.05 × 0.05 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Scythe` | farm_tool | 1.8 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Spade` | farm_tool | 1 × 0.2 × 0.2 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_ShallowPlough` | farm_tool | 2 × 1.5 × 0.5 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_SeedBasket` | farm_tool | 0.5 × 0.5 × 0.4 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_WinnowingTray` | farm_tool | 1 × 0.7 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_ThreshingFlail` | farm_tool | 1.2 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Handstone` | farm_tool | 0.4 × 0.4 × 0.4 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Grindstone` | farm_tool | 0.8 × 0.8 × 0.5 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_WaterBucket` | farm_tool | 0.3 × 0.3 × 0.3 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_WellRope` | farm_tool | 10 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_IrrigationGate` | field_structure | 2 × 2 × 1 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_SickleHook` | farm_tool | 0.4 × 0.05 × 0.05 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_PruningKnife` | farm_tool | 0.3 × 0.05 × 0.05 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_FellingAxe` | farm_tool | 1.5 × 0.3 × 0.3 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Adze` | farm_tool | 0.8 × 0.2 × 0.2 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Saw` | farm_tool | 1 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Wedge` | farm_tool | 0.2 × 0.2 × 0.2 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_WoodenRake` | farm_tool | 1.5 × 0.3 × 0.3 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_FishingNet` | farm_tool | 2 × 2 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_CastNet` | farm_tool | 2 × 2 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_FishTrap` | field_structure | 1 × 1 × 0.5 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_FishHook` | farm_tool | 0.3 × 0.05 × 0.05 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_FishingSpear` | farm_tool | 2.5 × 0.05 × 0.05 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_BasketTrap` | field_structure | 0.6 × 0.6 × 0.6 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_RodentTrap` | field_structure | 0.4 × 0.4 × 0.4 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_HerdingStaff` | farm_tool | 1.8 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_AnimalYoke` | field_structure | 2 × 1 × 0.5 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_MilkingVessel` | farm_tool | 0.4 × 0.4 × 0.4 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_SmokeRack` | field_structure | 3 × 2 × 2 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_DryingFrame` | field_structure | 2 × 2 × 1 | base | wood/stone/mud | 500–3,000 | static; operate | animations | — | irrigation / trap / rack / pan |
| `TOOL_SaltPan` | farm_tool | 2 × 2 × 0.3 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_Shears` | farm_tool | 0.2 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_HiveBasket` | farm_tool | 0.6 × 0.6 × 0.6 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_MangrovePole` | farm_tool | 3 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_RiceTransplantingBasket` | farm_tool | 0.6 × 0.6 × 0.6 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `TOOL_ReedCutter` | farm_tool | 1.2 × 0.1 × 0.1 | base | wood/iron/stone | 200–1,500 | static; wield/harvest | animations | — | hand/field tool |
| `GOOD_SeedGrain` | food | 0.3 × 0.3 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_PaddyRice` | food | 0.4 × 0.4 × 0.3 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_HuskedRice` | food | 0.3 × 0.3 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_MilledGrain` | food | 0.3 × 0.3 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_Flatbread` | food | 0.3 × 0.3 × 0.05 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_LeavenedLoaf` | food | 0.4 × 0.2 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_Porridge` | food | 0.3 × 0.3 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_LentilStew` | food | 0.4 × 0.4 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_CookedFish` | food | 0.4 × 0.3 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_SmokedFish` | food | 0.5 × 0.2 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_DriedFish` | food | 0.4 × 0.2 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_SaltedFish` | food | 0.4 × 0.2 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_FermentedFoodJar` | food | 0.4 × 0.4 × 0.4 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_FreshFruitBasket` | food | 0.6 × 0.6 × 0.4 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_DriedFruit` | food | 0.4 × 0.4 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_NutBasket` | food | 0.5 × 0.5 × 0.3 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_MilkPot` | food | 0.4 × 0.4 × 0.4 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_Curd` | food | 0.4 × 0.4 × 0.3 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_CheeseWheel` | food | 0.5 × 0.4 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_EggBasket` | food | 0.5 × 0.4 × 0.3 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_FreshMeat` | food | 0.5 × 0.3 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_DriedMeat` | food | 0.5 × 0.2 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_Broth` | food | 0.4 × 0.4 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_HoneyJar` | food | 0.3 × 0.3 × 0.3 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_SaltBlock` | food | 0.4 × 0.4 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_SpiceSachet` | food | 0.2 × 0.2 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_OilFlask` | food | 0.3 × 0.2 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_VinegarJar` | food | 0.4 × 0.4 × 0.4 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_BeerCask` | food | 1 × 1 × 1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_RiceWineJar` | food | 0.5 × 0.5 × 0.5 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_TeaBrickOrLeaf` | food | 0.3 × 0.3 × 0.1 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_CookingFuel` | food | 0.5 × 0.5 × 0.5 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_AnimalFodder` | food | 0.5 × 0.5 × 0.5 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_StoredSeedReserve` | food | 1 × 1 × 0.8 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_RationBundle` | food | 0.5 × 0.4 × 0.3 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_MarketScale` | food | 1 × 0.5 × 0.8 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_MeasureCup` | food | 0.3 × 0.2 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_TradeLedger` | food | 0.4 × 0.6 × 0.05 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_WeighingStone` | food | 0.2 × 0.2 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `GOOD_StorageSeal` | food | 0.2 × 0.2 × 0.2 | base | mixed | 100–1,000 | consumable; weigh/trade | none | — | food/goods; per-item scale in §4C |
| `TOOL_Hammer_Carpenter` | workshop_tool | 0.5 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Hammer_Smith` | workshop_tool | 0.8 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Tongs` | workshop_tool | 0.4 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Chisel_Stone` | workshop_tool | 0.4 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Chisel_Wood` | workshop_tool | 0.3 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Awl` | workshop_tool | 0.2 × 0.02 × 0.02 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_DrillBow` | workshop_tool | 0.6 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_File` | workshop_tool | 0.4 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Punch` | workshop_tool | 0.3 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Anvil_Small` | workshop_machine | 0.8 × 0.5 × 0.5 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Anvil_Floor` | workshop_machine | 1.5 × 1 × 0.8 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Bellows` | workshop_machine | 1 × 0.6 × 0.5 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Forge_Hearth` | workshop_machine | 2 × 1.5 × 1 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_SmeltingFurnace` | workshop_machine | 2 × 2 × 3 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Kiln_Pottery` | workshop_machine | 2 × 2 × 3 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Kiln_Brick` | workshop_machine | 3 × 3 × 4 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Loom_Backstrap` | workshop_machine | 3 × 2 × 0.3 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Loom_Frame` | workshop_machine | 4 × 3 × 1 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_Spindle` | workshop_tool | 0.3 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Distaff` | workshop_tool | 1.5 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_NeedleBoneMetal` | workshop_tool | 0.3 × 0.02 × 0.02 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_ShearsTailor` | workshop_tool | 0.3 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_DyeVat` | workshop_tool | 2 × 2 × 1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_TanningVat` | workshop_tool | 3 × 3 × 1.5 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_FullingBoard` | workshop_machine | 2 × 1 × 0.3 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_RopeTwister` | workshop_machine | 1.5 × 0.5 × 0.5 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_PaperScreen` | workshop_machine | 2 × 3 × 0.05 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_InkStone` | workshop_tool | 0.4 × 0.4 × 0.2 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Brush` | workshop_tool | 0.3 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Quill` | workshop_tool | 0.3 × 0.02 × 0.02 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_Stylus` | workshop_tool | 0.2 × 0.02 × 0.02 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_SealStamp` | workshop_tool | 0.2 × 0.2 × 0.2 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_CompassSimple` | workshop_tool | 0.5 × 0.5 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_MeasuringCord` | workshop_tool | 10 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_StraightEdge` | workshop_tool | 1.5 × 0.05 × 0.05 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_PlumbBob` | workshop_tool | 0.3 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_LevelWater` | workshop_tool | 1.5 × 0.3 × 0.3 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_HandDrill` | workshop_tool | 0.8 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_GrindingBowl` | workshop_machine | 0.5 × 0.5 × 0.4 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_MortarMixingTrough` | workshop_machine | 2 × 1.5 × 0.8 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_ScaffoldPeg` | workshop_tool | 0.3 × 0.1 × 0.1 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_CopperPot` | workshop_tool | 0.4 × 0.4 × 0.4 | base | wood/metal/stone | 200–1,500 | static; wield/use | animations | — | hand tool |
| `TOOL_GlassBlowingPipe` | workshop_machine | 0.8 × 0.05 × 0.05 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_CharcoalClamp` | workshop_machine | 1 × 1 × 1 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `TOOL_RopeBlockAndTackle` | workshop_machine | 2 × 1 × 1 | base | wood/metal/stone | 1,000–6,000 | static; operate/material | animations | — | machine/furnace/kiln/loom/anvil |
| `VEHICLE_HandCart` | vehicle | 1.5 × 1 × 0.8 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_TwoWheelCart` | vehicle | 2 × 1 × 1 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_Oxcart` | vehicle | 3 × 2 × 1.5 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_PackFrame` | stall | 2 × 1.5 × 0.5 | base | wood/cloth | 1,000–4,000 | static; trade | none | — | stall/awning/sign |
| `VEHICLE_Sled` | vehicle | 3 × 1.5 × 0.8 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_RiverCanoe` | vehicle | 4 × 0.6 × 0.6 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_FerryRaft` | vehicle | 6 × 4 × 0.5 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_RiverBarge` | vehicle | 15 × 4 × 2 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_CoastalFishingBoat` | vehicle | 8 × 3 × 2.5 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_SailingShip_Small` | vehicle | 25 × 8 × 6 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_SailingShip_Large` | vehicle | 50 × 15 × 12 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `VEHICLE_SiegeCart` | vehicle | 4 × 2.5 × 2.5 | base | wood/rope/cloth/metal | 1,000–15,000 | static; drive/row/sail; cargo | animations | — | cart/boat/ship; per-vehicle size in §4E |
| `PROP_DockMooringPost` | marine_prop | 2 × 0.5 × 0.5 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_Anchor_StoneMetalVariants` | marine_prop | 2 × 2 × 2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_OarSet` | marine_prop | 3 × 2 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_SailCloth` | marine_prop | 6 × 6 × 0.05 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_Rudder` | marine_prop | 2 × 0.5 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_CargoCrate` | marine_prop | 1.2 × 1.2 × 1.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_CargoNet` | marine_prop | 3 × 3 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_RopeCoil` | marine_prop | 1 × 1 × 0.3 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_PackSaddle` | marine_prop | 1.5 × 1 × 0.5 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_WagonWheel` | marine_prop | 1.2 × 1.2 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_WheelHub` | marine_prop | 0.8 × 0.8 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_BridgePlank` | marine_prop | 4 × 0.5 × 0.1 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_PortableStall` | marine_prop | 3 × 2 × 2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_MarketAwning` | marine_prop | 4 × 3 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_ShopSign` | marine_prop | 1.5 × 2 × 0.1 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_RiverTollBarrier` | marine_prop | 3 × 1 × 0.2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_StableRack` | marine_prop | 3 × 2 × 2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_FeedTrough` | marine_prop | 3 × 1 × 0.6 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_WarehouseRack` | marine_prop | 5 × 2 × 2 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_BallastStone` | marine_prop | 1 × 1 × 1 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_CompassSkyBoard` | marine_prop | 1 × 1 × 0.1 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_TravelMapBlank` | marine_prop | 0.5 × 0.7 × 0.02 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_RouteMarker` | marine_prop | 0.5 × 0.5 × 0.5 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |
| `PROP_FerryBell` | marine_prop | 0.5 × 0.5 × 0.5 | base | wood/metal/rope | 100–2,000 | static; use/interact | animations | — | mooring/anchor/oar/sail/rudder |

## 5. KNOWLEDGE, GOVERNANCE, RELIGION, MEDICINE & RING-CRAFT

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `DOC_PalmLeafBook` | document | 0.4 × 0.4 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_PaperFolio` | document | 0.5 × 0.7 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_BarkSheet` | document | 0.5 × 0.7 × 0.02 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_ClayTablet` | document | 0.2 × 0.3 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_WoodenTally` | document | 0.3 × 0.1 × 0.02 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_StoneInscription` | document | 1 × 2 × 0.5 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_WovenRecord` | document | 1 × 1 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_SealImpression` | document | 0.1 × 0.1 × 0.02 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_CourtRegister` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_TaxLedger` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_GranaryLedger` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_FamilyGenealogy` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_TradeContract` | document | 0.5 × 0.7 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_ApprenticeshipRecord` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_FieldSurvey` | document | 0.8 × 1.2 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_WeatherLog` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_DiseaseCaseBook` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_CropCalendar` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_RouteChart` | document | 1 × 1.5 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_WaterAllocationRecord` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_BuildingPlan` | document | 1 × 1.5 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_RingCraftDesignSheet` | document | 1 × 1.5 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_TranslationCopy` | document | 0.5 × 0.7 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_DamagedArchiveBundle` | document | 1 × 1.5 × 0.3 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_ForgedOrder` | document | 0.5 × 0.7 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `DOC_OralHistoryPrompt` | document | 0.6 × 0.8 × 0.05 | base | palm/paper/bark/clay/wood/stone | 50–1,000 | read/examine; carry | animations | — | physical record |
| `FURN_ArchiveCabinet` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_ScriptoriumDesk` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_Lectern` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_SchoolBench` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_CouncilDais` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_CourtBench` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_AssemblyMat` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_RegistryShelf` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_ArchiveChest` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `FURN_SealPress` | furniture_archive | 0.5–3 × 1–5 × 1–3 | base | wood/stone | 500–3,000 | static; store/examine | none | — | archive/cabinet/desk/bench/dais/bench |
| `MED_CleanWaterVessel` | medicine | 0.5 × 0.5 × 0.5 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_WashBasin` | medicine | 0.5 × 0.5 × 0.3 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_BandageRoll` | medicine | 0.3 × 0.3 × 0.2 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_WoundCloth` | medicine | 0.5 × 0.5 × 0.05 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_SplintSet` | medicine | 1.5 × 0.3 × 0.3 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_Crutch` | medicine | 1.5 × 0.2 × 0.2 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_CareCot` | medicine | 2 × 1 × 0.5 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_HerbalPreparationSet` | medicine | 0.5 × 0.5 × 0.4 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_DryingHerbRack` | medicine | 2 × 1 × 0.5 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_MeasuringSpoon` | medicine | 0.2 × 0.2 × 0.1 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_PestleMortar` | medicine | 0.3 × 0.3 × 0.3 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_QuarantineScreen` | medicine | 2 × 2 × 0.05 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_FeverCloth` | medicine | 1 × 2 × 0.05 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_BirthingMat` | medicine | 2 × 1 × 0.05 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_InfantWrap` | medicine | 0.8 × 0.8 × 0.1 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_HandwashingStation` | medicine | 1 × 1 × 1 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_WastePitCover` | medicine | 2 × 2 × 0.2 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_LatrineLimePot` | medicine | 0.8 × 0.8 × 0.8 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_HealerSatchel` | medicine | 0.5 × 0.5 × 0.3 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_HospitalBed` | medicine | 2 × 1 × 0.6 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_ClinicCurtain` | medicine | 3 × 4 × 0.05 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `MED_AnimalCareKit` | medicine | 0.5 × 0.5 × 0.3 | base | cloth/wood/stone/mixed | 100–2,000 | use/care/consume | animations | — | care/medicine item or station |
| `RING_12ShapeTemplates` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_TervaneInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_OrlathInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_SelqenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_MarivenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_VaskerelInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_ElnithInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_DorsenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_QuenrelInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_HalmirInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_VirelInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_CaldrinInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_IlyrenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_ErvekInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_NethavenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_TovrenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_UrdethInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_CorvaneInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_MirenthInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_VeyrenInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_QuellinInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_DrevanInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_VerithInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_OndrelInkSample` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_Substrate_TestPlate` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_CompatibleBinderSet` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_InspectionLens_Ordinary` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_ActivationTool_DesignSpecific` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_TestRig_Load` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_TestRig_Flow` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_TestRig_Vibration` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_InterruptedDesign_State` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_FailureEvidence_Marks` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_RepairKit_Ordinary` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |
| `RING_DesignArchiveBox` | ring_craft | 0.1–3 × 0.1–3 × 0.1–3 | base | metal/ink/mixed | 100–3,000 | inspect/use/validate | animations | — | ring-craft tool/sample/rig |

## 6. LANDMARKS & WONDERS (regional built/natural/mythic sites)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `LAND_ALV_Vaelden_CathedralAndClose` | landmark:cathedral | 60 × 40 × 30 | base | stone | 5,000–25,000 | static; explore/enter | ambient/effects | — | cathedral precinct |
| `LAND_ALV_MarrowBridgeAndGate` | landmark:bridge | 3 × 20 × 20 | base | stone/wood | 5,000–15,000 | static; explore/enter | ambient/effects | — | bridge/gate site |
| `LAND_ALV_ThreeRingTownWall` | landmark:wall | 5 × 200 × 20 | base | stone | 8,000–25,000 | static; explore/enter | ambient/effects | — | town wall site |
| `LAND_ALV_GuildhallMarketSquare` | landmark:guildhall | 20 × 30 × 20 | base | stone/timber | 8,000–20,000 | static; explore/enter | ambient/effects | — | guildhall/market square |
| `LAND_ALV_CastleHillAndBailey` | landmark:castle | 50 × 60 × 60 | base | stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | castle/keep hill site |
| `LAND_ALV_RiverMillChain` | landmark:mill | 12 × 20 × 20 | base | wood/stone | 5,000–15,000 | static; explore/enter | ambient/effects | — | mill chain/river mill |
| `LAND_ALV_AbbeyHospitalYard` | landmark:abbey | 30 × 40 × 30 | base | stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | abbey/hospital/almshouse yard |
| `LAND_ALV_StoneBridgeTollhouse` | landmark:tollhouse | 5 × 8 × 6 | base | stone/wood | 2,000–6,000 | static; explore/enter | ambient/effects | — | tollhouse |
| `LAND_ALV_WetlandCauseway` | landmark:causeway | 2 × 30 × 200 | base | earth/stone | 8,000–25,000 | static; explore/enter | ambient/effects | — | wetland causeway |
| `LAND_ALV_BelfryTownCore` | landmark:belfry | 25 × 15 × 15 | base | stone | 8,000–20,000 | static; explore/enter | ambient/effects | — | belfry/town core |
| `LAND_JIN_HanWei_LuoyangPalaceCity` | landmark:palace | 60 × 80 × 60 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | palace |
| `LAND_JIN_TaijiHall_ThreeKingdomsPlan` | landmark | 10–120 × 10–200 × 10–200 | base | regional material | 5,000–25,000+ | static; explore/enter | ambient | — | composed site; scale per archetype |
| `LAND_JIN_ImperialAcademy_StoneClassics` | landmark:academy | 20 × 40 × 30 | base | stone/wood | 10,000–25,000 | static; explore/enter | ambient/effects | — | academy/classics site |
| `LAND_JIN_CommanderyWallAndGate` | landmark:commandery | 30 × 50 × 40 | base | stone/earth | 15,000–40,000 | static; explore/enter | ambient/effects | — | commandery wall/gate |
| `LAND_JIN_RiverGranaryDistrict` | landmark:granary | 20 × 40 × 30 | base | wood/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | river granary district |
| `LAND_JIN_FortifiedFerryCrossing` | landmark:crossing | 20 × 100 × 100 | base | earth/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | crossing |
| `LAND_JIN_AncestralTempleCourt` | landmark:temple | 40 × 60 × 50 | base | stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | temple complex |
| `LAND_JIN_EasternHan_TombComplex` | landmark:complex | 50 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; explore/enter | ambient/effects | — | complex |
| `LAND_JIN_CapitalEarthworkAxis` | landmark:capital | 60 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | capital precinct |
| `LAND_JIN_WarlordSeat_Courtyard` | landmark | 10–120 × 10–200 × 10–200 | base | regional material | 5,000–25,000+ | static; explore/enter | ambient | — | composed site; scale per archetype |
| `LAND_KAI_Baikai_CastlePort` | landmark:castle_port | 60 × 80 × 80 | base | stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | castle port |
| `LAND_KAI_MountainKeep_StoneBase` | landmark:mountain | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | mountain spirit pass |
| `LAND_KAI_MultiBailey_GateMaze` | landmark:maze | 30 × 60 × 60 | base | stone/wood | 15,000–40,000 | static; explore/enter | ambient/effects | — | gate maze/bailey |
| `LAND_KAI_MoatAndCauseway` | landmark:causeway | 2 × 30 × 200 | base | earth/stone | 8,000–25,000 | static; explore/enter | ambient/effects | — | wetland causeway |
| `LAND_KAI_CastleTown_Axis` | landmark:castle | 50 × 60 × 60 | base | stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | castle/keep hill site |
| `LAND_KAI_ShrineForestThreshold` | landmark:shrine | 30 × 40 × 40 | base | wood/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | shrine forest threshold |
| `LAND_KAI_TempleFortressComplex` | landmark:fortress | 50 × 80 × 80 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | temple fortress |
| `LAND_KAI_HarborBeacon` | landmark:beacon | 35 × 20 × 20 | base | stone/wood | 10,000–25,000 | static; explore/enter | ambient/effects | — | harbor beacon |
| `LAND_KAI_RiceValleyTerraces` | landmark:terrace | 20 × 80 × 60 | base | earth/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | rice valley terraces |
| `LAND_KAI_HotSpringTown` | landmark | 10–120 × 10–200 × 10–200 | base | regional material | 5,000–25,000+ | static; explore/enter | ambient | — | composed site; scale per archetype |
| `LAND_KAI_BattlefieldEarthworks` | landmark:battlefield | 10 × 100 × 100 | base | earth/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | battlefield earthworks |
| `LAND_VAN_BoatyardAndFerry` | landmark:boatyard | 15 × 60 × 40 | base | wood/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | boatyard/ferry |
| `LAND_VAN_DeltaMarketAndGhat` | landmark:market | 30 × 80 × 80 | base | wood/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | rebuilt market axis |
| `LAND_VAN_FloodplainGranary` | landmark:granary | 20 × 40 × 30 | base | wood/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | river granary district |
| `LAND_VAN_Jagaddala_MonasticCampus` | landmark:monastic | 40 × 80 × 80 | base | brick/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | monastic campus |
| `LAND_VAN_MangroveEdgeShrine` | landmark:mangrove | 15 × 60 × 60 | base | plant/wood | 8,000–20,000 | static; explore/enter | ambient/effects | — | mangrove edge shrine |
| `LAND_VAN_MonasteryNetworkRoute` | landmark:route | 10 × 200 × 100 | base | earth/stone | 10,000–30,000 | static; explore/enter | ambient/effects | — | monastery network route |
| `LAND_ANG_AngkorThom_GatesAndWall` | landmark:angkor | 60 × 100 × 100 | base | stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | Angkor site |
| `LAND_ANG_AngkorWat_InheritedTemple` | landmark:temple | 40 × 60 × 50 | base | stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | temple complex |
| `LAND_ANG_Bayon_SculptedTowerComplex` | landmark:complex | 50 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; explore/enter | ambient/effects | — | complex |
| `LAND_ANG_EastBaray_SiltedMemory` | landmark:baray | 10 × 200 × 200 | base | water/earth | 15,000–40,000 | static; explore/enter | ambient/effects | — | baray |
| `LAND_ANG_FloodplainCanalGrid` | landmark:canal | 3 × 200 × 100 | base | water/stone | 10,000–30,000 | static; explore/enter | ambient/effects | — | canal grid |
| `LAND_ANG_PostAngkor_CapitalPrecinct` | landmark:capital | 60 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | capital precinct |
| `LAND_ANG_PreahKhan_MonasticTemple` | landmark:monastic | 40 × 80 × 80 | base | brick/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | monastic campus |
| `LAND_ANG_RiverMarket_StiltTown` | landmark:market | 30 × 80 × 80 | base | wood/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | rebuilt market axis |
| `LAND_ANG_RoadCauseway_BridgeSet` | landmark:causeway | 2 × 30 × 200 | base | earth/stone | 8,000–25,000 | static; explore/enter | ambient/effects | — | wetland causeway |
| `LAND_ANG_TaProhm_ForestTemple` | landmark:temple | 40 × 60 × 50 | base | stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | temple complex |
| `LAND_ANG_TempleRepairYard` | landmark:temple | 40 × 60 × 50 | base | stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | temple complex |
| `LAND_ANG_WestBaray_WaterLandscape` | landmark:water | 20 × 50 × 50 | base | stone/water | 10,000–25,000 | static; explore/enter | ambient/effects | — | water complex |
| `LAND_KHS_OldCrossroadsHarbor` | landmark:harbor | 40 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | harbor site |
| `LAND_KHS_CharterBeacon` | landmark:charter | 40 × 60 × 60 | base | stone/wood | 15,000–40,000 | static; explore/enter | ambient/effects | — | charter beacon |
| `LAND_KHS_QuayAndBreakwater` | landmark:water | 20 × 50 × 50 | base | stone/water | 10,000–25,000 | static; explore/enter | ambient/effects | — | water complex |
| `LAND_KHS_AbandonedCustomsHall` | landmark:customs | 20 × 40 × 40 | base | stone/wood | 8,000–20,000 | static; explore/enter | ambient/effects | — | abandoned customs hall |
| `LAND_KHS_MixedStyleDockQuarter` | landmark:dock | 15 × 100 × 60 | base | wood/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | mixed-style dock quarter |
| `LAND_KHS_SeaWallAndStormGate` | landmark:sea_wall | 10 × 200 × 30 | base | stone/earth | 10,000–30,000 | static; explore/enter | ambient/effects | — | sea wall/storm gate |
| `LAND_KHS_RouteMonument` | landmark:monument | 40 × 40 × 40 | base | stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | route monument |
| `LAND_KHS_LocalCemeteryAndShrine` | landmark:cemetery | 10 × 50 × 50 | base | stone/plant | 5,000–15,000 | static; explore/enter | ambient/effects | — | local cemetery/shrine |
| `LAND_KHS_RebuiltMarketAxis` | landmark:market | 30 × 80 × 80 | base | wood/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | rebuilt market axis |
| `MYTH_ALV_AvalonLakeIsle` | landmark:avalon | 50 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | lake isle |
| `MYTH_ALV_CamelotHillCitadel` | landmark:citadel | 100 × 100 × 100 | base | stone/earth | 25,000–50,000 | static; explore/enter | ambient/effects | — | citadel |
| `MYTH_ALV_TintagelCliffFort` | landmark:tintagel | 50 × 80 × 80 | base | stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | cliff fort |
| `MYTH_ALV_FairyBoundaryMarket` | landmark:market | 30 × 80 × 80 | base | wood/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | rebuilt market axis |
| `MYTH_ALV_DragonAerie` | landmark:aerie | 80 × 100 × 100 | base | stone/wood | 25,000–50,000 | static; explore/enter | ambient/effects | — | dragon aerie |
| `MYTH_ALV_UnicornGrove` | landmark:grove | 30 × 100 × 100 | base | plant/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | grove |
| `MYTH_ALV_BlackDogCrossing` | landmark:crossing | 20 × 100 × 100 | base | earth/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | crossing |
| `MYTH_JIN_FlowerFruitMountain` | landmark:mountain | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | mountain spirit pass |
| `MYTH_JIN_WaterCurtainCave` | landmark:water_curtain | 60 × 80 × 80 | base | stone/water | 20,000–50,000 | static; explore/enter | ambient/effects | — | water-curtain cave |
| `MYTH_JIN_DragonKingRiverCourt` | landmark:dragon_king | 80 × 100 × 100 | base | water/stone | 25,000–50,000 | static; explore/enter | ambient/effects | — | dragon king court |
| `MYTH_JIN_CelestialPeachGarden` | landmark:peach | 50 × 100 × 100 | base | plant/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | peach garden |
| `MYTH_JIN_HeavenlyCourtGate` | landmark:heavenly | 80 × 100 × 100 | base | stone | 25,000–50,000 | static; explore/enter | ambient/effects | — | heavenly court gate |
| `MYTH_JIN_FoxSpiritShrine` | landmark:shrine | 30 × 40 × 40 | base | wood/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | shrine forest threshold |
| `MYTH_JIN_MountainSpiritPass` | landmark:mountain | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | mountain spirit pass |
| `MYTH_KAI_TakamagaharaSkyCourt` | landmark:takamagahara | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | sky court |
| `MYTH_KAI_YomiThreshold` | landmark:yomi | 60 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; explore/enter | ambient/effects | — | yomi threshold |
| `MYTH_KAI_AmaNoIwatoCave` | landmark:amano | 60 × 100 × 100 | base | stone/water | 20,000–50,000 | static; explore/enter | ambient/effects | — | cave |
| `MYTH_KAI_RyuguUnderseaCourt` | landmark:ryugu | 60 × 100 × 100 | base | water/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | undersea court |
| `MYTH_KAI_OrochiGorge` | landmark:orochi | 60 × 100 × 100 | base | stone/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | gorge |
| `MYTH_KAI_KitsuneCrossroads` | landmark:kitsune | 30 × 60 × 60 | base | wood/plant | 10,000–25,000 | static; explore/enter | ambient/effects | — | crossroads |
| `MYTH_KAI_TenguMountainPass` | landmark:mountain | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | mountain spirit pass |
| `MYTH_KAI_KappaFord` | landmark:kappa | 20 × 60 × 60 | base | water/plant | 8,000–20,000 | static; explore/enter | ambient/effects | — | ford |
| `MYTH_ZAR_QafMountain` | landmark:mountain | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | mountain spirit pass |
| `MYTH_ZAR_SimurghEyrie` | landmark:simurgh | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | eyrie |
| `MYTH_ZAR_JinnCaravanCity` | landmark:jinn | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | caravan city |
| `MYTH_ZAR_IfritGlassRuins` | landmark:ifrit | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | glass ruins |
| `MYTH_ZAR_SindbadIslandHarbor` | landmark:sindbad | 50 × 100 × 100 | base | stone/water | 20,000–50,000 | static; explore/enter | ambient/effects | — | island harbor |
| `MYTH_ZAR_AladdinCaveThreshold` | landmark:aladdin | 60 × 100 × 100 | base | stone/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | cave threshold |
| `MYTH_ZAR_GhulNecropolisEdge` | landmark:ghul | 50 × 100 × 100 | base | stone/earth | 20,000–50,000 | static; explore/enter | ambient/effects | — | necropolis edge |
| `MYTH_VIS_AyodhyaWakenCourt` | landmark:ayodhya | 60 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | court |
| `MYTH_VIS_LankaWakenCitadel` | landmark:lanka_waken | 80 × 100 × 100 | base | stone | 25,000–50,000 | static; explore/enter | ambient/effects | — | lanka site |
| `MYTH_VIS_KishkindhaForestRealm` | landmark:kishkindha | 60 × 100 × 100 | base | plant/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | forest realm |
| `MYTH_VIS_AshokaGrove` | landmark:ashoka | 30 × 60 × 60 | base | plant/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | grove |
| `MYTH_VIS_NagaLokaWaterGate` | landmark:water | 20 × 50 × 50 | base | stone/water | 10,000–25,000 | static; explore/enter | ambient/effects | — | water complex |
| `MYTH_VIS_YakshaGrove` | landmark:yaksha | 40 × 80 × 80 | base | plant/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | grove |
| `MYTH_VIS_GarudaCliffNest` | landmark:garuda | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | cliff nest |
| `MYTH_VIS_KurukshetraMemoryPlain` | landmark:kurukshetra | 40 × 200 × 200 | base | earth/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | memory plain |
| `MYTH_VAN_ManasaRiverCourt` | landmark:manasa | 60 × 100 × 100 | base | water/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | river court |
| `MYTH_VAN_BehulaVoyageRoute` | landmark:behula | 40 × 100 × 100 | base | water/wood | 15,000–40,000 | static; explore/enter | ambient/effects | — | voyage route |
| `MYTH_VAN_ChandSadagarHarbor` | landmark:harbor | 40 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | harbor site |
| `MYTH_VAN_SerpentFord` | landmark:serpent | 60 × 100 × 100 | base | water/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | ford |
| `MYTH_VAN_ForestGuardianBoundary` | landmark:forest_guardian | 40 × 100 × 100 | base | plant/wood | 15,000–40,000 | static; explore/enter | ambient/effects | — | forest boundary |
| `MYTH_VAN_ShitalaCareShrine` | landmark:shitala | 30 × 60 × 60 | base | plant/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | care shrine |
| `MYTH_VAN_DharmathakurVillageCourt` | landmark:dharmathakur | 40 × 80 × 80 | base | stone/wood | 15,000–40,000 | static; explore/enter | ambient/effects | — | village court |
| `MYTH_ANG_NeakUnderReservoir` | landmark:neak | 80 × 100 × 100 | base | water/stone | 25,000–50,000 | static; explore/enter | ambient/effects | — | under-reservoir |
| `MYTH_ANG_GuardianLionCauseway` | landmark:causeway | 2 × 30 × 200 | base | earth/stone | 8,000–25,000 | static; explore/enter | ambient/effects | — | wetland causeway |
| `MYTH_ANG_ReamkerForestPass` | landmark:reamker | 60 × 100 × 100 | base | plant/stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | forest pass |
| `MYTH_ANG_ReamkerLankaWaken` | landmark:lanka_waken | 80 × 100 × 100 | base | stone | 25,000–50,000 | static; explore/enter | ambient/effects | — | lanka site |
| `MYTH_ANG_SpiritHouseCrossroads` | landmark:spirit | 40 × 80 × 80 | base | plant/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | spirit grove |
| `MYTH_ANG_NagaBridge` | landmark:naga_bridge | 30 × 100 × 100 | base | water/stone | 15,000–40,000 | static; explore/enter | ambient/effects | — | naga bridge |
| `MYTH_ANG_ForestSpiritGrove` | landmark:forest | 30 × 100 × 100 | base | plant/wood | 10,000–25,000 | static; explore/enter | ambient/effects | — | forest temple |
| `CROSS_MIST_CinderWakenCapital` | landmark:capital | 60 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | capital precinct |
| `CROSS_MIST_LuddelWakenPalace` | landmark:palace | 60 × 80 × 60 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | palace |
| `CROSS_MIST_DeepWellWaken` | landmark:deep_well | 60 × 100 × 100 | base | stone/water | 20,000–50,000 | static; explore/enter | ambient/effects | — | deep well |
| `CROSS_MIST_HathWaken` | landmark:hath | 60 × 100 × 100 | base | stone | 20,000–50,000 | static; explore/enter | ambient/effects | — | hath |
| `CROSS_MIST_TerrishWakenRefuge` | landmark:terrish | 50 × 100 × 100 | base | stone/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | refuge |
| `CROSS_MIST_CinderPeaksWaken` | landmark:cinder_peaks | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | peaks |
| `CROSS_MIST_OrtoWakenCity` | landmark:orto | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | city |
| `CROSS_MIST_FadrisWakenCity` | landmark:fadris | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | city |
| `CROSS_MIST_EllendWakenBasin` | landmark:ellend | 60 × 100 × 100 | base | stone/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | basin |
| `CROSS_MIST_BilmeWakenIndustrialCity` | landmark:bilme | 80 × 100 × 100 | base | stone/plant | 25,000–50,000 | static; explore/enter | ambient/effects | — | industrial city |
| `CROSS_MIST_RoughWakenFrontierStation` | landmark:rough | 50 × 100 × 100 | base | stone/plant | 20,000–50,000 | static; explore/enter | ambient/effects | — | frontier station |
| `CROSS_WHA_GrandHall_SeaPillarEntrance` | landmark:grand_hall | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | grand hall |
| `CROSS_WHA_GrandHall_DeepwaterCastle` | landmark:grand_hall | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | grand hall |
| `CROSS_WHA_GrandHall_WindowwayParlor` | landmark:grand_hall | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | grand hall |
| `CROSS_WHA_GrandHall_ShoppingGallery` | landmark:grand_hall | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | grand hall |
| `CROSS_WHA_GrandHall_MedicalSpire` | landmark:grand_hall | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | grand hall |
| `CROSS_WHA_TowerOfBooks` | landmark:tower_of_books | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | tower of books |
| `CROSS_WHA_TowerOfBooks_GuardianLake` | landmark:tower_of_books | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | tower of books |
| `CROSS_WHA_QuiffsAtelier` | landmark:quiffs | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | quiffs atelier |
| `CROSS_WHA_Kelm_RiverIslandTown` | landmark:elm | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | river island town |
| `CROSS_WHA_Esrin_Capital` | landmark:capital | 60 × 100 × 100 | base | stone/wood | 20,000–50,000 | static; explore/enter | ambient/effects | — | capital precinct |
| `CROSS_WHA_DadmoorRange` | landmark:dadmoor | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | range |
| `CROSS_WHA_WyrmCrossingIsles` | landmark:crossing | 20 × 100 × 100 | base | earth/stone | 10,000–25,000 | static; explore/enter | ambient/effects | — | crossing |
| `CROSS_WHA_AshgreyWood` | landmark:ashgrey | 100 × 100 × 100 | base | plant/stone | 30,000+ | static; explore/enter | ambient/effects | — | wood |
| `CROSS_WHA_BarleyFields` | landmark:barley | 100 × 100 × 100 | base | plant | 30,000+ | static; explore/enter | ambient/effects | — | fields |
| `CROSS_WHA_HighMeadows` | landmark:high_meadows | 100 × 100 × 100 | base | plant/stone | 30,000+ | static; explore/enter | ambient/effects | — | meadows |
| `CROSS_WHA_SiltstoneGorge` | landmark:siltstone | 100 × 100 × 100 | base | stone | 30,000+ | static; explore/enter | ambient/effects | — | gorge |
| `CROSS_WHA_ForgetfulIsle` | landmark:forgetful | 100 × 100 × 100 | base | plant/stone | 30,000+ | static; explore/enter | ambient/effects | — | isle |
| `CROSS_WHA_Romaunt_LostCity` | landmark:romaunt | 100 × 100 × 100 | base | stone/plant | 30,000+ | static; explore/enter | ambient/effects | — | lost city |
| `CROSS_WHA_WhiteGarden` | landmark:white_garden | 100 × 100 × 100 | base | plant/stone | 30,000+ | static; explore/enter | ambient/effects | — | white garden |

## 7. CREATURES (non-NPC — animals, mythic beings, crossover fauna)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `CREA_Brushbug_FurVariants` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_GiantScaleDragon` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Dragon_IslandHerd` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Thumblebee` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Eldrox` | creature | 1.8 × 1.08 × 1.08 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 25 kg | non-NPC creature; per-species size; species 1–1.8 m, mass 25 kg |
| `CREA_SkyShrimp` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Frillhorn` | creature | 1.8 × 1.08 × 1.08 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 80 kg | non-NPC creature; per-species size; species 1.2–1.8 m, mass 80 kg |
| `CREA_HollowHare` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Liongroat` | creature | 1.5 × 0.9 × 0.9 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 50 kg | non-NPC creature; per-species size; species 1–1.5 m, mass 50 kg |
| `CREA_Moleworm` | creature | 0.8 × 0.48 × 0.48 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 5 kg | non-NPC creature; per-species size; species 0.3–0.8 m, mass 5 kg |
| `CREA_Mirphon` | creature_large | 2–30 × 2–30 × 2–30 | base | species material | 3,000–20,000 | dynamic AI; physics | locomotion/actions | — | large creature |
| `CREA_Hootcat` | creature | 0.5 × 0.3 × 0.3 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 4 kg | non-NPC creature; per-species size; species 0.3–0.5 m, mass 4 kg |
| `CREA_Paintclam` | creature | 0.5 × 0.3 × 0.3 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.5 kg | non-NPC creature; per-species size; species 0.2–0.5 m, mass 0.5 kg |
| `CREA_Umbrellajelly` | creature | 1.5 × 0.9 × 0.9 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 1 kg | non-NPC creature; per-species size; species 0.5–1.5 m, mass 1 kg |
| `CREA_Pegasus_WingedHorse` | creature | 2 × 1.2 × 1.2 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 400 kg | non-NPC creature; per-species size; species 1.5–2 m, mass 400 kg |
| `CREA_Quadryph` | creature_large | 2–30 × 2–30 × 2–30 | base | species material | 3,000–20,000 | dynamic AI; physics | locomotion/actions | — | large creature |
| `CREA_Ratfly` | creature | 0.3 × 0.18 × 0.18 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.05 kg | non-NPC creature; per-species size; species 0.15–0.3 m, mass 0.05 kg |
| `CREA_Rhinox` | creature | 2.5 × 1.5 × 1.5 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 200 kg | non-NPC creature; per-species size; species 1.5–2.5 m, mass 200 kg |
| `CREA_WalkingScallops` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_SheathSquid` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Scalewolf` | creature | 1 × 0.6 × 0.6 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 35 kg | non-NPC creature; per-species size; species 0.6–1 m, mass 35 kg |
| `CREA_Sparrowl` | creature | 0.2 × 0.12 × 0.12 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.02 kg | non-NPC creature; per-species size; species 0.1–0.2 m, mass 0.02 kg |
| `CREA_Starchy` | creature | 1 × 0.6 × 0.6 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 2 kg | non-NPC creature; per-species size; species 0.5–1 m, mass 2 kg |
| `CREA_ThreehornDeer` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Twigskink` | creature | 0.3 × 0.18 × 0.18 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.3 kg | non-NPC creature; per-species size; species 0.15–0.3 m, mass 0.3 kg |
| `CREA_CurtainLeech (Valance Leech)` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_CurtainLeechHorror` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Whale` | creature | 30 × 18 × 18 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 20000 kg | non-NPC creature; per-species size; species 10–30 m, mass 20000 kg |
| `CREA_Whirlboar` | creature | 1.2 × 0.72 × 0.72 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 70 kg | non-NPC creature; per-species size; species 0.8–1.2 m, mass 70 kg |
| `CREA_Bristlecat` | creature | 0.5 × 0.3 × 0.3 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 3 kg | non-NPC creature; per-species size; species 0.3–0.5 m, mass 3 kg |
| `CREA_Buffshoal` | creature | 1 × 0.6 × 0.6 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 2 kg | non-NPC creature; per-species size; species 0.5–1 m, mass 2 kg |
| `CREA_ClaspMussels` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Threadfish` | creature | 0.3 × 0.18 × 0.18 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.1 kg | non-NPC creature; per-species size; species 0.1–0.3 m, mass 0.1 kg |
| `CREA_Curdog` | creature | 0.7 × 0.42 × 0.42 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 15 kg | non-NPC creature; per-species size; species 0.4–0.7 m, mass 15 kg |
| `CREA_Finfoal` | creature | 1.8 × 1.08 × 1.08 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 300 kg | non-NPC creature; per-species size; species 1.2–1.8 m, mass 300 kg |
| `CREA_Glassfox` | creature | 0.5 × 0.3 × 0.3 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 4 kg | non-NPC creature; per-species size; species 0.3–0.5 m, mass 4 kg |
| `CREA_Baldcrow` | creature | 0.4 × 0.24 × 0.24 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.5 kg | non-NPC creature; per-species size; species 0.2–0.4 m, mass 0.5 kg |
| `CREA_Brideflower` | creature | 0.8 × 0.48 × 0.48 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 0.5 kg | non-NPC creature; per-species size; species 0.3–0.8 m, mass 0.5 kg |
| `CREA_WengOx` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Sinsinger` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_TowerOfBooksGuardian` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_InkCuttle` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Starstones` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_UnknownFauna_RegionalSlots` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Kandra_Waken` | creature | 2.5 × 1.5 × 1.5 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 30 kg | non-NPC creature; per-species size; species 1.5–2.5 m, mass 30 kg |
| `CREA_Mistwraith_Waken` | creature | 2 × 1.2 × 1.2 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 15 kg | non-NPC creature; per-species size; species 1–2 m, mass 15 kg |
| `CREA_Koloss_Waken` | creature | 4.5 × 2.7 × 2.7 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 300 kg | non-NPC creature; per-species size; species 3.5–4.5 m, mass 300 kg |
| `CHAR_SteelInquisitorLike_Waken` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_HemalurgicHound_InspirationWaken` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_Ornisaur_InspirationWaken` | creature | 5 × 3 × 3 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 200 kg | non-NPC creature; per-species size; species 3–5 m, mass 200 kg |
| `CREA_AlveriaDragon` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Wyvern` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Unicorn` | creature | 3 × 1.8 × 1.8 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 450 kg | non-NPC creature; per-species size; species 2–3 m, mass 450 kg |
| `CREA_FairFolk_PersonSet` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_BlackDog` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_JinwaDragon` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_FoxSpirit` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_MountainSpirit` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_KaiganKami_Manifestation` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Oni` | creature | 3.5 × 2.1 × 2.1 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 250 kg | non-NPC creature; per-species size; species 2.5–3.5 m, mass 250 kg |
| `CREA_Kitsune` | creature | 1.2 × 0.72 × 0.72 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 8 kg | non-NPC creature; per-species size; species 0.4–1.2 m, mass 8 kg |
| `CREA_Kappa` | creature | 1.2 × 0.72 × 0.72 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 30 kg | non-NPC creature; per-species size; species 0.8–1.2 m, mass 30 kg |
| `CREA_Tengu` | creature | 2 × 1.2 × 1.2 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 60 kg | non-NPC creature; per-species size; species 1.5–2 m, mass 60 kg |
| `CREA_Yokai_IndividualProfiles` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Jinn_IndividualProfiles` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_Ifrit` | creature | 4 × 2.4 × 2.4 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 500 kg | non-NPC creature; per-species size; species 2–4 m, mass 500 kg |
| `CREA_Ghul` | creature | 2.5 × 1.5 × 1.5 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 80 kg | non-NPC creature; per-species size; species 1.5–2.5 m, mass 80 kg |
| `CREA_Simurgh` | creature | 5 × 3 × 3 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 400 kg | non-NPC creature; per-species size; species 3–5 m, mass 400 kg |
| `CREA_Naga` | creature | 4 × 2.4 × 2.4 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 300 kg | non-NPC creature; per-species size; species 2–4 m, mass 300 kg |
| `CREA_Yaksha` | creature | 2 × 1.2 × 1.2 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 100 kg | non-NPC creature; per-species size; species 1–2 m, mass 100 kg |
| `CREA_Garuda` | creature | 8 × 4.8 × 4.8 | base | species material | 1,000–20,000 | dynamic AI; physics | locomotion/actions | 400 kg | non-NPC creature; per-species size; species 4–8 m, mass 400 kg |
| `CREA_VangaRiverSerpent` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_VangaForestGuardian` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_AngkorNagaNeak` | creature_mythic | 2–50 × 2–50 × 2–50 | base | mythic material | 3,000–25,000 | dynamic AI; special | locomotion/special | — | mythic being |
| `CREA_GuardianLion` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |
| `CREA_AngkorLocalSpirit` | creature_small | 0.05–1 × 0.1–2 × 0.1–2 | base | species material | 300–5,000 | dynamic AI; physics | locomotion/actions | — | small creature |

## 8. SEPARATE NON-3D PRODUCTION TRACKS (for completeness — not 3D meshes)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `ANIM_Walk_RegionalGait` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Run_RegionalGait` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Carry_Load` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Lift_Place` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Inspect_Object` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Gather_Harvest` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Fish_Net` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Cook_Hearth` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Forge_Hammer` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Weave_Loom` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Write_Copy` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Read_Translate` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Build_Foundation` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_RaiseWall` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Repair_Structure` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Operate_Sluice` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_RowBoat` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_SailBoat` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Trade_Bargain` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Teach_Demonstrate` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Care_Wound` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Carry_Injured` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Cultivate_Rice` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Flee_Hazard` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Climb_Stepwell` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Cast_RingCraft_Prepare` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Cast_RingCraft_Arm` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Cast_RingCraft_Execute` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Prophet_NoticeSign` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_MythicFlight_Profiled` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_MythicAbility_Profiled` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Collapse_StructuralClass` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Animal_Graze` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Animal_Flee` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Animal_Nest` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_InfantCare` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Death_NonGraphic` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `ANIM_Rescue_Evacuate` | non3d_anim | — × — × — | — | animation clip | — | rig/clip | n/a | — | not a 3D mesh |
| `VFX_Rain_SurfaceImpact` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_FloodWaterlineRise` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Fire_OrdinaryCombustion` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Smoke_Combustion` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Landslide_Debris` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Quake_DustAndCrack` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Meteorite_TrailAndImpact` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_NaturalCalamity_WarningCue` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_RingCraft_23MaterialFamily` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_RingCraft_DesignTrace` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_RingCraft_FailureState` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Prophet_Sign_Ambiguous` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_MythicAbility_Profiled` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_CreatureBreath_OnlyIfProfiled` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_StructuralStressIndicator` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_DiseaseExposureCue_Subtle` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_SeasonalPlantChange` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_WaterContaminationCue` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Steam_OrdinaryHeat` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_Lightning_Storm` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `VFX_EmberVeil_NavigationDistortion` | non3d_vfx | — × — × — | — | VFX | — | effect | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Alveria` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Jinwa` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Kaigan` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Zaravara` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Vishala` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Vanga` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Region_Ambience_Angkoria` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_KharSe_Harbor` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Market_CrowdRegional` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Workshop_Forge` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Workshop_Loom` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Water_River` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Water_Flood` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Water_Sluice` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Weather_Monsoon` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Weather_Storm` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Weather_Wind` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Weather_Forest` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Animal_Calls_Regional` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Creature_Call_Profiled` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Cast_RingCraft_Prepare` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Cast_RingCraft_Execute` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_ProphetSign_Subtle` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_GodPower_UI` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Structure_Crack` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Structure_Collapse` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Alarm_Bell` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Rescue_Call` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Trade_Market` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Ship_Rigging` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `AUD_Crowd_Evacuation` | non3d_audio | — × — × — | — | audio | — | sound | n/a | — | not a 3D mesh |
| `UI_RunSetup_ModuleToggles` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_RegionalStartSelector` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_SevenRegions` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_RouteLayer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_WeatherLayer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_ResourceLayer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_KnowledgeLayer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_HazardLayer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Map_MythicPresenceLayer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_NPC_Profile` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_NPC_MemoryTimeline` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_NPC_RelationshipGraph` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_NPC_KnowledgeState` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_PlayerLifeControls` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_IncarnationPicker` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_FreeWorldResetBranch` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_GodPowerMenu_DE` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_WorldResistanceMeter` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_ProphetSignComposer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_WhisperIntentComposer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_WhisperKnowledgeComposer` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Inventory_Condition` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Recipe_Feasibility` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_BuildPlan_MaterialsLabor` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_Trade_StockPrice` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_AssetInspector_Affordances` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_InteractionPrompt` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_EventCauseLedger` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_HistoricalEvidenceLabel` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_CreatureProfile` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_AbilityProfile` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_RingCraftValidator` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_ConstructionDamageRepair` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_AccessibilitySettings` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_SaveReplayDeterministicSeed` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_VisualSubtitleCaptions` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |
| `UI_UncertaintyIndicator` | non3d_ui | — × — × — | — | UI | — | interface | n/a | — | not a 3D mesh |

## 9. WONDERS (project seed data)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `Great Wall of Alveria` | wonder | 60 × 100 × 80 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=great-wall-of-alveria; region=alveria; size_class=monumental; flux_density=1.3; A massive stone wall stretching across the northern border, inscribed with kinetic-plate patterns that repel Koloss raids |
| `Jade Bridge of Jinwa` | wonder | 35 × 60 × 50 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=jade-bridge-of-jinwa; region=jinwa; size_class=large; flux_density=1.1; A bridge spanning the great river, carved from a single piece of jade with binding patterns that keep it intact through earthquakes |
| `Kaigan Spirit Gate` | wonder | 20 × 40 × 30 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=kaigan-spirit-gate; region=kaigan; size_class=medium; flux_density=1.5; A torii gate at the edge of a sacred forest, marking the boundary between the mortal world and the spirit realm |
| `Zaravara Glass Pyramid` | wonder | 60 × 100 × 80 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=zaravara-glass-pyramid; region=zaravara; size_class=monumental; flux_density=0.7; A massive glass pyramid that focuses sunlight into a beam of thermal energy, used to power the city's forges |
| `Vishala Lotus Temple` | wonder | 35 × 60 × 50 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vishala-lotus-temple; region=vishala; size_class=large; flux_density=1.4; A floating temple on a lotus pond, held aloft by vital patterns that defy gravity |
| `Vanga Waterfall of Memories` | wonder | 35 × 60 × 50 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vanga-waterfall-of-memories; region=vanga; size_class=large; flux_density=1.3; A massive waterfall where the water carries memories of all who have touched it; patterns are carved into the cliff face |
| `Angkoria Naga Fountain` | wonder | 20 × 40 × 30 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=angkoria-naga-fountain; region=angkoria; size_class=medium; flux_density=1.2; A seven-headed Naga fountain that spews water infused with binding patterns; each head represents a different aspect |
| `Vaelden Cathedral` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vaelden-cathedral; region=alveria; size_class=unspecified; flux_density=—; The great Gothic cathedral of Alveria — a ring-library where every stained-glass window, every stone carving, every vaulted ceiling carries a Ring-Craft diagram |
| `Vaelden Crypts` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vaelden-crypts; region=alveria; size_class=unspecified; flux_density=—; Deep beneath the cathedral lies a vault of forbidden spell-diagrams — each one a dangerous Ring-Craft that could reshape the region if used correctly. The inqui |
| `Alverian Clock Towers` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=alveria-clock-towers; region=alveria; size_class=unspecified; flux_density=—; The new technology of each rich city — clock towers that make timekeeping public. Each tower is a small Ring-Craft that keeps perfect time. |
| `Alverian Printing Presses` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=alveria-printing-presses; region=alveria; size_class=unspecified; flux_density=—; Late-era innovation — cheap books that can copy Ring-Craft diagrams at scale. The academies panic because spell-diagrams can now be copied by anyone. |
| `Taiji Hall (Jinwa)` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=jinwa-taiji-hall; region=jinwa; size_class=unspecified; flux_density=—; A grand ceremonial hall inspired by the Han-era Taiji Hall — the seat of imperial authority where the emperor holds court. The hall's architecture carries Ring- |
| `Jinwa Pagoda Quarter` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=jinwa-pagodas; region=jinwa; size_class=unspecified; flux_density=—; Multi-tier pagodas that tower over every city skyline — built without nails, rebuilt after every fire. Their undercrofts hold the ancestral ring-library. |
| `Jinwa Temple-Mountains` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=jinwa-temple-mountains; region=jinwa; size_class=unspecified; flux_density=—; Colossal temple-mountains carved from stone — each one a mountain of carved stone with Ring-Craft built into every surface. The region's ultimate prize. |
| `Baikai Layered Castle-Town` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=kaigan-layered-castle; region=kaigan; size_class=unspecified; flux_density=—; A layered castle-town with stone base, gauntlet gates, and a tensu (keep) at the top. The daimyo's body-etching seals are carved into every surface. |
| `Baikai Harbor and Warehouse Line` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=kaigan-harbor; region=kaigan; size_class=unspecified; flux_density=—; A great port-city with a harbor and warehouse line — the economic heart of Kaigan. Ships from all regions dock here. |
| `Zaravana Citadel` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=zaravara-citadel; region=zaravara; size_class=unspecified; flux_density=—; The great citadel of Zaravara — a massive fortress with a ceremonial court, market, caravanserai, and funduq network. The sultan's power is centered here. |
| `Great Mosque of Zaravara` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=zaravara-great-mosque; region=zaravara; size_class=unspecified; flux_density=—; The great mosque of Zaravara — a massive structure with a ring-library in its walls. The caliph of the Ring holds court here. |
| `Zaravara Cisterns` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=zaravara-cisterns; region=zaravara; size_class=unspecified; flux_density=—; A network of underground cisterns that store water for the entire city. Each cistern is a small Ring-Craft that keeps the water clean. |
| `Deogarh Temple Precinct` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vishala-deogarh-temple; region=vishala; size_class=unspecified; flux_density=—; A temple precinct inspired by the real Deogarh — carved stone temples with yantra ring-library in every surface. The temple-kingdom's heart. |
| `Vishala Stepwell (Baoli)` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vishala-stepwell; region=vishala; size_class=unspecified; flux_density=—; A deep water-temple — a stepwell that goes deep into the earth. Each step is carved with a Ring-Craft that purifies the water. |
| `Vishala Terracotta Wall-Spells` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vishala-terracotta-walls; region=vishala; size_class=unspecified; flux_density=—; The temple ring-library — the region's spellbook, built into the walls of every temple. Each terracotta tile carries a Ring-Craft. |
| `Somapura Monastic Complex` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vanga-somapura-monastery; region=vanga; size_class=unspecified; flux_density=—; A massive Buddhist monastery with quadrangular cells — each cell a small Ring-Craft that hums with ancient power. The region's greatest monastic center. |
| `Vanga Temple-Mountains` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vanga-temple-mountains; region=vanga; size_class=unspecified; flux_density=—; Colossal temple-mountains carved from stone — each one a mountain of carved stone with Ring-Craft built into every surface. The region's ultimate prize. |
| `Vanga Bronze Drums` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vanga-bronze-drums; region=vanga; size_class=unspecified; flux_density=—; Massive bronze drums that carry Ring-Craft in their surface patterns. Each drum can be struck to send a message across the region. |
| `Angkoria Temple-Mountains` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=angkoria-temple-mountains; region=angkoria; size_class=unspecified; flux_density=—; Colossal temple-mountains carved from stone — each one a mountain of carved stone with Ring-Craft built into every surface. The region's ultimate prize. |
| `Angkoria Baray Reservoir` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=angkoria-baray; region=angkoria; size_class=unspecified; flux_density=—; A massive reservoir that stores water for the entire region. Each sluice-gate carries a Ring-Craft that controls the water flow. |
| `Angkoria Jungle Sea` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=angkoria-jungle-sea; region=angkoria; size_class=unspecified; flux_density=—; A dense vertical jungle that separates Angkoria from Kaigan — the great green wall. Each tree carries a small Ring-Craft that makes the jungle impenetrable. |
| `Khar-Se Old Harbor` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=khar-se-old-harbor; region=khar-se; size_class=unspecified; flux_density=—; The old harbor of Khar-Se — a former crossroads of trade, now partially ruined. Ships from all regions once docked here. |
| `Khar-Se Beacon` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=khar-se-beacon; region=khar-se; size_class=unspecified; flux_density=—; A great beacon tower that guides ships to the harbor. Each night it is lit, and all ships within 100km can see it. |
| `Khar-Se Charter Hall` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=khar-se-charter-hall; region=khar-se; size_class=unspecified; flux_density=—; The hall where the Academies' Neutral Charter is kept — each academy's laws are inscribed on its walls. The heart of Khar-Se's neutrality. |
| `The Ashfall Empire (Mistborn)` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=mistborn-imperial-capital; region=alveria; size_class=unspecified; flux_density=—; A Waken imperial capital, ashfall city and monumental seat of rule inspired by Mistborn's Final Empire imagery. A city of ash and steel where the Lord Ruler's p |
| `The Final Peak (Mistborn)` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=mistborn-final-peak; region=alveria; size_class=unspecified; flux_density=—; A mountain where the Lord Ruler's power is strongest. At the peak, the sky is always red with ash. |
| `The Tower of Tomes (Witch Hat Atelier)` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=whisperer-tower; region=kaigan; size_class=unspecified; flux_density=—; A scholarly or archival complex inspired by Witch Hat Atelier: a tower of books and Ring-Craft diagrams, with access controls and associated creature habitats. |
| `Dragon-Crossing Islands (Witch Hat Atelier)` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=dragon-crossing-islands; region=angkoria; size_class=unspecified; flux_density=—; Islands where dragons cross between worlds — a creature-herding route inspired by Witch Hat Atelier, reauthored with Waken ecology, governance and local trade. |
| `Alverian Gothic Cathedrals` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=alveria-gothic-cathedrals; region=alveria; size_class=unspecified; flux_density=—; The great Gothic cathedrals of Alveria — each one a ring-library where every stained-glass window, every stone carving, every vaulted ceiling carries a Ring-Cra |
| `Jinwa Palace-City` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=jinwa-palace-city; region=jinwa; size_class=unspecified; flux_density=—; A Chang'an-style grid capital: walled rectangle, palace at the north-center, two great markets (east + west), 108 ward-blocks in a gated grid. Each gate carries |
| `Kaigan Pagoda Quarter` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=kaigan-pagoda-quarter; region=kaigan; size_class=unspecified; flux_density=—; Multi-tier pagodas that tower over every city skyline — built without nails, rebuilt after every fire. Each pagoda's undercroft holds the ancestral ring-library |
| `Kaigan Temple Quarter` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=kaigan-temple-quarter; region=kaigan; size_class=unspecified; flux_density=—; The great carved-stone temples of Kaigan — each one a mountain of carved stone with Ring-Craft built into every surface. |
| `Kaigan Stepwell Quarter` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=kaigan-stepwell-quarter; region=kaigan; size_class=unspecified; flux_density=—; The great baoli (stepwells) of Kaigan — each one a deep water-temple with Ring-Craft built into every step. |
| `Zaravara Old Ruin` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=zaravara-old-ruin; region=zaravara; size_class=unspecified; flux_density=—; A sand-buried temple complex with geometric patterns carved into every surface, slowly shifting with the wind. Each room holds a different pattern. |
| `Vishala Water Temples` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vishala-water-temples; region=vishala; size_class=unspecified; flux_density=—; The great water-temples of Vishala — each one a deep water-temple with Ring-Craft built into every step. The region's signature. |
| `Vanga Terracotta Wall-Spells` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=vanga-terracotta-walls; region=vanga; size_class=unspecified; flux_density=—; The temple ring-library — the region's spellbook, built into the walls of every temple. Each terracotta tile carries a Ring-Craft. |
| `Angkoria Sluice-Gates` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=angkoria-sluice-gates; region=angkoria; size_class=unspecified; flux_density=—; Each sluice-gate carries a Ring-Craft that controls the water flow. Each gate is a small Ring-Craft that keeps the water clean. |
| `Khar-Se Dockyards` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=khar-se-dockyards; region=khar-se; size_class=unspecified; flux_density=—; The great dockyards of Khar-Se — each one a deep water-temple with Ring-Craft built into every step. The region's signature. |
| `Khar-Se Mixed-Style Market` | wonder | 30 × 50 × 40 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=khar-se-mixed-style-market; region=khar-se; size_class=unspecified; flux_density=—; A great merchant-castle-town on a bay — each building carries a small Ring-Craft that keeps the market safe. |
| `The Final Peak (Scadrial)` | wonder | 60 × 100 × 80 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=final-peak-scadrial; region=scadrial; size_class=monumental; flux_density=3.0; The Final Peak of the Mistborn world, where the Deepness lies beneath. A massive mountain with a hole at its center. |
| `The Ashfall Empire (Scadrial)` | wonder | 35 × 60 × 50 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=ashfall-empire-scadrial; region=scadrial; size_class=large; flux_density=1.5; The ashfall empire's capital city, built on the slopes of the Final Peak |
| `The City of Elantris` | wonder | 60 × 100 × 80 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=elantris-city; region=elantris; size_class=monumental; flux_density=2.0; The city of Elantris, once a magical utopia, now a prison for the Souled |
| `The Tower of Tomes (Mawaru)` | wonder | 60 × 100 × 80 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=tower-of-tomes-mawaru; region=mawaru; size_class=monumental; flux_density=2.5; The Tower of Tomes from Witch Hat Atelier, a library that contains all knowledge |
| `Dragon-Crossing Islands (Mawaru)` | wonder | 35 × 60 × 50 | base | regional material | 10,000–50,000+ | static; explore/enter | ambient/effects | — | seed wonder id=dragon-crossing-isles-mawaru; region=mawaru; size_class=large; flux_density=2.0; The Dragon-Crossing Isles from Witch Hat Atelier, islands that appear only during dragon migrations |

## 10. DUNGEONS (project seed data)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `Old War Vault` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=old-war-vault; region=alveria; size_class=large; depth=3; danger=high; terrain=caves/ruins; guards=Koloss (Waken)×3; Mistwraith (Waken)×8. A deep underground vault from the Old War era, filled with sealed patterns and forgotten ring-craft pairs |
| `Kaigan Shrine Ruins` | dungeon | 10 × 10 × 20 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=kaigan-shrine-ruins; region=kaigan; size_class=small; depth=1; danger=medium; terrain=forest/ruins/hills; guards=Fox Spirit×1; Hootcat×2. A ruined Shinto shrine on a hillside, half-swallowed by forest, with faint residual patterns in the stone |
| `Vanga Deep Well` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vanga-deep-well; region=vanga; size_class=medium; depth=5; danger=medium; terrain=water/caves/marshes; guards=Kappa×2; Threadfish×20. An ancient deep well that descends into flooded caverns, home to water spirits and submerged patterns |
| `Zaravara Temple Ruins` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=zaravara-temple-ruins; region=zaravara; size_class=large; depth=2; danger=medium; terrain=desert/ruins/dunes; guards=Ghul×2; Moleworm×5. A sand-buried temple complex with geometric patterns carved into every surface, slowly shifting with the dunes |
| `Angkoria Jungle Temple` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=angkoria-jungle-temple; region=angkoria; size_class=large; depth=2; danger=medium; terrain=jungle/ruins/caves; guards=Guardian Lion×2; Angkor Local Spirit×1. A massive stone temple half-consumed by jungle, with spirit-carved walls and a deep underground chamber |
| `Vishala Forest Shrine` | dungeon | 10 × 10 × 20 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vishala-forest-shrine; region=vishala; size_class=small; depth=1; danger=low; terrain=forest/groves; guards=Yaksha×1. A small forest shrine with living wood patterns that shift and grow, home to Yaksha spirits |
| `Jinwa Mountain Fortress` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=jinwa-mountain-fortress; region=jinwa; size_class=large; depth=4; danger=high; terrain=mountains/fortress/caves; guards=Jinwa Dragon×1; Scalewolf×4. A mountain fortress carved into the cliffside, with blade-bond school patterns on every wall |
| `Alveria Old Mines` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=alveria-old-mines; region=alveria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Koloss (Waken)×5; Mistwraith (Waken)×3; Deep-Dweller (Waken)×2. Deep underground mines from the Old War era, filled with sealed patterns and forgotten ring-craft. Each tunnel leads deeper into the earth. |
| `Alveria Cathedral Crypts` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=alveria-cathedral-crypts; region=alveria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Inquisitor (Waken)×4; Crypt-Guardian (Waken)×1. Deep beneath the Vaelden Cathedral lies a vault of forbidden spell-diagrams. Each crypt holds one dangerous Ring-Craft. |
| `Jinwa Palace Vaults` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=jinwa-palace-vaults; region=jinwa; size_class=unspecified; depth=—; danger=—; terrain=; guards=Jinwa Dragon×1; Eunuch Guard×6; Scalewolf×3. Deep beneath the Jin'an palace-city lie vaults of god-metal and ancient Ring-Craft. Each vault is guarded by a different faction. |
| `Jinwa Wuling Fortress` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=jinwa-wuling-fortress; region=jinwa; size_class=unspecified; depth=—; danger=—; terrain=; guards=Wuling Warlord×1; Crossbowman (Waken)×8; Scalewolf×5. A mountain fortress carved into the cliffside, with blade-bond school patterns on every wall. Each level has a different challenge. |
| `Kaigan Deep Forest` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=kaigan-deep-forest; region=kaigan; size_class=unspecified; depth=—; danger=—; terrain=; guards=Fox Spirit×3; Hootcat×4; Forest Guardian (Waken)×1. A deep forest where the boundary between the mortal world and the spirit world is thin. Each tree carries a small Ring-Craft. |
| `Kaigan Sea Caves` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=kaigan-sea-caves; region=kaigan; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×4; Threadfish×30; Deep-Dweller (Waken)×1. Deep sea caves beneath the harbor, filled with water spirits and submerged patterns. Each cave leads deeper into the ocean. |
| `Vanga Temple Vaults` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vanga-temple-vaults; region=vanga; size_class=large; depth=3; danger=high; terrain=temple/vaults/ruins; guards=Temple Guardian (Waken)×3; Threadfish×10; Yaksha×2. Deep beneath the Somapura Monastery lie vaults of ancient Ring-Craft. Each vault is guarded by a different temple spirit. |
| `Vanga Stepwell Depths` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vanga-stepwell-depths; region=vanga; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×5; Threadfish×50; Water Spirit (Waken)×1. Deep beneath the stepwell lies a flooded cavern with water spirits and submerged patterns. Each step leads deeper into the earth. |
| `Angkoria Deep Jungle` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=angkoria-jungle-deep; region=angkoria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Guardian Lion×4; Angkor Local Spirit×3; Jungle Serpent (Waken)×2. Deep in the jungle sea where the boundary between the mortal world and the spirit world is thin. Each tree carries a small Ring-Craft. |
| `Angkoria Baray Depths` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=angkoria-baray-depths; region=angkoria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×6; Threadfish×40; Water Spirit (Waken)×2. Deep beneath the baray reservoir lies a flooded cavern with water spirits and submerged patterns. Each sluice-gate leads deeper into the ear |
| `Zaravara Old Ruin` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=zaravara-old-ruin; region=zaravara; size_class=unspecified; depth=—; danger=—; terrain=; guards=Ghul×4; Moleworm×8; Sand Serpent (Waken)×1. A sand-buried temple complex with geometric patterns carved into every surface, slowly shifting with the wind. Each room holds a different p |
| `Zaravara Citadel Deep` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=zaravara-citadel-deep; region=zaravara; size_class=unspecified; depth=—; danger=—; terrain=; guards=Mamluk Guard×10; Ghul×3; Citadel Guardian (Waken)×1. Deep beneath the Zaravana Citadel lie vaults of god-metal and ancient Ring-Craft. Each vault is guarded by a different faction. |
| `Vishala Deep Forest` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vishala-deep-forest; region=vishala; size_class=unspecified; depth=—; danger=—; terrain=; guards=Yaksha×5; Forest Guardian (Waken)×2; Jungle Serpent (Waken)×3. A deep forest where the Voice in the Wood speaks through every tree. Each tree carries a small Ring-Craft that shifts and grows. |
| `Vishala Temple Depths` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vishala-temple-depths; region=vishala; size_class=unspecified; depth=—; danger=—; terrain=; guards=Temple Guardian (Waken)×4; Yaksha×3; Forest Guardian (Waken)×1. Deep beneath the Deogarh Temple Precinct lie vaults of ancient Ring-Craft. Each vault is guarded by a different temple spirit. |
| `Khar-Se Old Harbor Deep` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=khar-se-old-harbor-deep; region=khar-se; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×6; Threadfish×50; Deep-Dweller (Waken)×2. Deep beneath the old harbor lie flooded caverns with water spirits and submerged patterns. Each tunnel leads deeper into the ocean. |
| `Khar-Se Cistern Depths` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=khar-se-cistern-depths; region=khar-se; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×4; Threadfish×30; Water Spirit (Waken)×1. Deep beneath the cisterns lie flooded caverns with water spirits and submerged patterns. Each cistern leads deeper into the earth. |
| `Alveria Deep Crypts` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=alveria-deep-crypts; region=alveria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Inquisitor (Waken)×6; Crypt-Guardian (Waken)×2; Mistwraith (Waken)×4. Deep beneath the Vaelden Cathedral lie crypts of forbidden spell-diagrams. Each crypt holds one dangerous Ring-Craft. |
| `Alveria Deep Forest` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=alveria-forest-deep; region=alveria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Fox Spirit×3; Hootcat×4; Forest Guardian (Waken)×1. A deep forest where the boundary between the mortal world and the spirit world is thin. Each tree carries a small Ring-Craft. |
| `Jinwa Deep Vaults` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=jinwa-deep-vaults; region=jinwa; size_class=unspecified; depth=—; danger=—; terrain=; guards=Jinwa Dragon×1; Eunuch Guard×8; Scalewolf×5. Deep beneath the Jin'an palace-city lie vaults of god-metal and ancient Ring-Craft. Each vault is guarded by a different faction. |
| `Kaigan Deep Caves` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=kaigan-deep-caves; region=kaigan; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×5; Threadfish×30; Deep-Dweller (Waken)×1. Deep beneath the Baikai harbor lie flooded caverns with water spirits and submerged patterns. Each tunnel leads deeper into the ocean. |
| `Zaravara Deep Ruins` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=zaravara-deep-ruins; region=zaravara; size_class=unspecified; depth=—; danger=—; terrain=; guards=Ghul×5; Moleworm×10; Sand Serpent (Waken)×1. Deep beneath the Zaravana Citadel lie ruins of an older civilization. Each room holds a different pattern. |
| `Vanga Deep Temple` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vanga-deep-temple; region=vanga; size_class=unspecified; depth=—; danger=—; terrain=; guards=Temple Guardian (Waken)×4; Threadfish×15; Yaksha×3. Deep beneath the Somapura Monastery lie vaults of ancient Ring-Craft. Each vault is guarded by a different temple spirit. |
| `Angkoria Deep Jungle (Hard)` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=angkoria-deep-jungle; region=angkoria; size_class=unspecified; depth=—; danger=—; terrain=; guards=Guardian Lion×5; Angkor Local Spirit×4; Jungle Serpent (Waken)×3. Deep in the jungle sea where the boundary between the mortal world and the spirit world is thin. Each tree carries a small Ring-Craft. |
| `Vishala Deep Temple` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=vishala-deep-temple; region=vishala; size_class=unspecified; depth=—; danger=—; terrain=; guards=Temple Guardian (Waken)×5; Yaksha×4; Forest Guardian (Waken)×1. Deep beneath the Deogarh Temple Precinct lie vaults of ancient Ring-Craft. Each vault is guarded by a different temple spirit. |
| `Khar-Se Deep Harbor` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=khar-se-deep-harbor; region=khar-se; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×7; Threadfish×50; Deep-Dweller (Waken)×2. Deep beneath the old harbor lie flooded caverns with water spirits and submerged patterns. Each tunnel leads deeper into the ocean. |
| `Khar-Se Deep Cistern` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=khar-se-deep-cistern; region=khar-se; size_class=unspecified; depth=—; danger=—; terrain=; guards=Kappa×5; Threadfish×30; Water Spirit (Waken)×1. Deep beneath the cisterns lie flooded caverns with water spirits and submerged patterns. Each cistern leads deeper into the earth. |
| `himeji-castle-dungeon` | dungeon | 80 × 80 × 200 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=himeji-castle-dungeon; region=kaigan; size_class=massive; depth=4; danger=high; terrain=castle/dungeon/ruins; guards=Samurai (Waken)×20; Ghost (Waken)×10. A layered castle-town with a hidden dungeon beneath the main keep, filled with the remnants of a samurai rebellion |
| `underwater-temple-kaigan` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=underwater-temple-kaigan; region=kaigan; size_class=medium; depth=2; danger=medium; terrain=ocean/temple/ruins; guards=Sea Spirit (Waken)×5; Kraken (Waken)×2. A sunken temple from a past era, now filled with water and guarded by sea spirits |
| `mangrove-ruins-vanga` | dungeon | 10 × 10 × 20 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=mangrove-ruins-vanga; region=vanga; size_class=small; depth=2; danger=medium; terrain=jungle/ruins/water; guards=River Spirit (Waken)×8; Tiger (Waken)×3. Ruins in the mangrove swamps of Vanga, home to a hidden cult that worships a river spirit |
| `temple-mountain-vanga` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=temple-mountain-vanga; region=vanga; size_class=large; depth=3; danger=high; terrain=mountain/temple/ruins; guards=Temple Guardian (Waken)×10; Elephant (Waken)×2. A mountain temple complex with hidden caves and a sacred pool |
| `imperial-archive-jinwa` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=imperial-archive-jinwa; region=jinwa; size_class=large; depth=2; danger=medium; terrain=palace/archive/ruins; guards=Imperial Guard (Waken)×30; Snake Spirit (Waken)×5. The imperial archive palace, filled with forbidden books and sealed artifacts |
| `cathedral-catacombs-alveria` | dungeon | 40 × 40 × 80 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=cathedral-catacombs-alveria; region=alveria; size_class=large; depth=3; danger=medium; terrain=cathedral/catacombs/ruins; guards=Ghost (Waken)×15; Priest (Waken)×5. The catacombs beneath a cathedral, filled with the remains of martyrs and a sealed crypt |
| `baray-dungeon-angkoria` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=baray-dungeon-angkoria; region=angkoria; size_class=medium; depth=2; danger=medium; terrain=water/temple/ruins; guards=Water Spirit (Waken)×6; Crocodile (Waken)×4. A submerged baray (reservoir) with a temple at the bottom |
| `house-wisdom-zaravan` | dungeon | 20 × 20 × 40 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=house-wisdom-zaravan; region=zaravara; size_class=medium; depth=2; danger=medium; terrain=library/ruins/underground; guards=Scholar (Waken)×10; Golem (Waken)×3. A secret library of the House of Wisdom, filled with forbidden knowledge |
| `old-harbor-khar-se` | dungeon | 10 × 10 × 20 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=old-harbor-khar-se; region=khar-se; size_class=small; depth=1; danger=low; terrain=harbor/water/ruins; guards=Pirate (Waken)×8; Fish (Waken)×100. The flooded old harbor of Khar-Se, with sunken ships and pirate treasure |
| `temple-vault-vishala` | dungeon | 80 × 80 × 200 | base | stone/earth/ruins | 5,000–25,000 | static; explore/enter; hazards | ambient/effects | — | seed dungeon id=temple-vault-vishala; region=vishala; size_class=massive; depth=3; danger=extreme; terrain=temple/underground/ruins; guards=Temple Guardian (Waken)×50; Divine Beast (Waken)×5. The inner sanctum of a temple-kingdom, filled with yantra altars and ring-libraries |

## 11. NON-PERSON SPECIES (project seed data)

| Asset | Class | H × W × D (m) | Origin | Material / color | Tris | Physics / interaction | Anim | Mass | Notes |
|---|---|---|---|---|---|---|---|---|---|

| `SPECIES_BRUSHBUDDY` | species_creature | 0.2–0.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 3 kg | kind=companion; species data size/mass; 3D model source |
| `SPECIES_DRAGON_(EUROPEAN)` | species_creature | 8–14 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 5000 kg | kind=mythic; species data size/mass; 3D model source |
| `SPECIES_DRAGON_(WAKEN)` | species_creature | 5–10 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 2000 kg | kind=mythic; species data size/mass; 3D model source |
| `SPECIES_DRIZZLEBEE` | species_creature | 0.8–1.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 0.1 kg | kind=insect; species data size/mass; 3D model source |
| `SPECIES_GRAZER` | species_creature | 0.5–1.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | — | kind=animal; species data size/mass; 3D model source |
| `SPECIES_GRIFFIN` | species_creature | 3–4 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 250 kg | kind=mythic; species data size/mass; 3D model source |
| `SPECIES_HEMALURGIC_HOUND_(INSPIRED)_(WAKEN)` | species_creature | 0.7–1 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 35 kg | kind=construct; species data size/mass; 3D model source |
| `SPECIES_HUNTER` | species_creature | 0.5–1.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | — | kind=animal; species data size/mass; 3D model source |
| `SPECIES_MEADOW_GRASS` | species_creature | 0.5–1.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | — | kind=plant; species data size/mass; 3D model source |
| `SPECIES_MYRPHON` | species_creature | 1–2 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 10 kg | kind=beast; species data size/mass; 3D model source |
| `SPECIES_ORNISAUR_(INSPIRED)_(WAKEN)` | species_creature | 2.5–4.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 180 kg | kind=construct; species data size/mass; 3D model source |
| `SPECIES_QUADRYPHON` | species_creature | 1.8–2.5 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 350 kg | kind=mythic; species data size/mass; 3D model source |
| `SPECIES_WHALE_(WAKEN)` | species_creature | 5–15 | base | species material | 300–25,000 | dynamic AI; physics | locomotion/actions | 5000 kg | kind=beast; species data size/mass; 3D model source |
