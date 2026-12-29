@tool
extends Node3D

const AudioManager := preload("res://scripts/AudioManager.gd")
const WorldHud := preload("res://scripts/WorldHud.gd")
const TerrainRenderer := preload("res://scripts/TerrainRenderer.gd")
const FoliageScatter := preload("res://scripts/FoliageScatter.gd")
const EntityManager := preload("res://scripts/EntityManager.gd")
const LightingAtmosphere := preload("res://scripts/LightingAtmosphere.gd")
const CameraController := preload("res://scripts/CameraController.gd")

var sim: Node
var terrain: TerrainRenderer
var foliage: FoliageScatter
var entities: EntityManager
var lighting: LightingAtmosphere
var cam_ctrl: CameraController
var audio_mgr: AudioManager
var hud: WorldHud

var _is_editor: bool = false
var _boot_ok: bool = false
var _time_sec: float = 0.0
var _hud_timer: float = 0.0
var _audit_timer: float = 0.0
var _wireframe_on: bool = false
var _view_mode: int = 0
var _hud_visible: bool = true
var _last_terrain_gen: int = -1
var _active_tool: String = "select"
var _tool_param: String = "grass"
var _brush_radius: int = 1
var _brush_strength: float = 0.8
var _hover_timer: float = 0.0
var _selected_id: String = ""
var _rig_preview_id: String = ""
var _editor_ai_bridge_on: bool = false
var _last_cam_pos := Vector3(534.0, 50.0, 720.0)

const SETTINGS_FILE := "res://user_settings.json"
const SAVE_FILE := "res://quicksave_world.json"

func _ready() -> void:
	_is_editor = Engine.is_editor_hint()
	if _is_editor and DisplayServer.get_name() == "headless":
		return

	# Clean any previously created @tool runtime children on scene reload
	for old_name in ["TerrainRenderer", "FoliageScatter", "EntityManager", "LightingAtmosphere", "CameraController", "AudioManager", "WorldHud", "NiuSimulation"]:
		var old := get_node_or_null(old_name)
		if old != null:
			remove_child(old)
			old.queue_free()

	terrain = TerrainRenderer.new(); terrain.name = "TerrainRenderer"; add_child(terrain)
	foliage = FoliageScatter.new(); foliage.name = "FoliageScatter"; add_child(foliage)
	entities = EntityManager.new(); entities.name = "EntityManager"; add_child(entities)
	lighting = LightingAtmosphere.new(); lighting.name = "LightingAtmosphere"; add_child(lighting)
	audio_mgr = AudioManager.new(); audio_mgr.name = "AudioManager"; add_child(audio_mgr)

	if not _is_editor:
		cam_ctrl = CameraController.new(); cam_ctrl.name = "CameraController"; cam_ctrl.terrain_ref = terrain; add_child(cam_ctrl)
		hud = WorldHud.new(); hud.name = "WorldHud"; add_child(hud)
		_connect_signals()
		_load_prefs()

	if not ClassDB.class_exists("NiuSimulation"):
		push_error("[niu] NiuSimulation GDExtension class missing! Run tools/build_godot_ext.ps1")
		return

	sim = ClassDB.instantiate("NiuSimulation")
	sim.name = "NiuSimulation"
	add_child(sim)

	var load_res: Dictionary = sim.load_scenario("data/grand_village_150km2.json")
	if load_res.get("ok", false):
		_rebuild_full_world()
		_boot_ok = true
	else:
		push_error("[niu] Failed to load grand village: %s" % str(load_res.get("error", "")))

	if not _is_editor:
		hud.populate_registries(str(sim.get_registries_json()))
		sim.start_ai_bridge(19420)
		_apply_preset("overview")

func _exit_tree() -> void:
	if _is_editor and sim != null:
		sim.set_running(false)

func _connect_signals() -> void:
	hud.play_toggled.connect(func(r: bool): sim.set_running(r))
	hud.step_requested.connect(_on_step)
	hud.speed_changed.connect(func(s: float): if sim: sim.set_time_scale(s))
	hud.undo_requested.connect(func(): _on_cmd("undo"))
	hud.redo_requested.connect(func(): _on_cmd("redo"))
	hud.save_requested.connect(_on_save_world)
	hud.load_requested.connect(_on_load_world)
	hud.reset_requested.connect(_on_reset)
	hud.view_mode_changed.connect(_set_view_mode)
	hud.wireframe_toggled.connect(_set_wireframe)
	hud.preset_requested.connect(_apply_preset)
	hud.command_submitted.connect(_on_cmd)
	hud.entity_selected.connect(_on_select)
	hud.entity_action.connect(_on_entity_action)
	hud.tool_changed.connect(_on_tool_changed)
	hud.workspace_changed.connect(_on_workspace_changed)
	hud.solver_toggle_requested.connect(_on_solver_toggle)
	hud.env_changed.connect(_on_env_changed)
	hud.tod_changed.connect(func(f: float): if sim: sim.set_day_time_frac(f))
	hud.quality_changed.connect(func(q: String): lighting.apply_quality_preset(q))
	hud.audio_changed.connect(func(m: float, w: float, r: float, mu: bool): audio_mgr.set_volumes(m, w, r, mu))
	hud.cam_pref_changed.connect(_on_cam_pref)
	hud.save_prefs_requested.connect(_save_prefs)
	hud.quick_preset_requested.connect(_on_quick_preset)
	hud.npc_action_requested.connect(_on_npc_action)
	hud.rig_refresh_requested.connect(_refresh_rig_list)
	hud.rig_selected.connect(_on_rig_selected)
	hud.rig_preview_requested.connect(_on_rig_preview)
	hud.rig_seek_requested.connect(func(v: float): if not _rig_preview_id.is_empty(): entities.seek_anim(_rig_preview_id, v))
	hud.rig_clear_preview_requested.connect(func(): if not _rig_preview_id.is_empty(): entities.clear_anim_preview(_rig_preview_id))
	cam_ctrl.viewport_clicked.connect(_on_viewport_click)
	cam_ctrl.viewport_hovered.connect(_on_viewport_hover)

func _rebuild_full_world() -> void:
	if sim == null or terrain == null or entities == null:
		return
	var grid: Dictionary = sim.get_terrain_grid()
	_last_terrain_gen = int(grid.get("terrain_gen", 0))
	terrain.build_from_grid(grid)
	var ents: Dictionary = sim.get_entities_packed()
	entities.sync_from_packed(ents, terrain, true)
	foliage.rebuild(terrain, entities.get_building_centers())
	if hud != null:
		hud.populate_hierarchy(entities.get_hierarchy_items(360))
		_refresh_rig_list()
		_refresh_audit()

func _refresh_entities() -> void:
	if sim != null and entities != null and terrain != null:
		entities.sync_from_packed(sim.get_entities_packed(), terrain, false)

func _refresh_audit() -> void:
	if hud == null or sim == null:
		return
	hud.show_audit(sim.get_physics_audit(), foliage.counts, entities.lod_counts)
	hud.show_events(sim.get_events_recent(35))

func _refresh_rig_list() -> void:
	if hud != null and entities != null:
		hud.populate_rig_list(entities.get_rigged_entity_ids())

func _on_workspace_changed(ws_id: String) -> void:
	if ws_id == "skeletons":
		_refresh_rig_list()
		var rigs := entities.get_rigged_entity_ids()
		if not _selected_id.is_empty():
			_rig_preview_id = _selected_id
			hud.show_rig_detail(entities.get_rig_info(_selected_id))
		elif not rigs.is_empty():
			_rig_preview_id = String(rigs[0]["id"])
			hud.show_rig_detail(entities.get_rig_info(_rig_preview_id))

func _on_rig_selected(id: String) -> void:
	_rig_preview_id = id
	_selected_id = id
	entities.set_selected(id)
	if hud != null:
		hud.show_rig_detail(entities.get_rig_info(id))
	if cam_ctrl != null:
		cam_ctrl.focus_on(entities.get_entity_pos(id) + Vector3(0.0, 1.0, 0.0), 4.8)

func _on_rig_preview(clip: String, spd: float, paused: bool) -> void:
	if not _rig_preview_id.is_empty() and not clip.is_empty():
		entities.preview_anim(_rig_preview_id, clip, spd, paused)

func _on_solver_toggle(key: String) -> void:
	var is_on: bool = hud.get_solver_active(key)
	_on_cmd("%s_%s" % [key, "off" if is_on else "on"])

func _on_env_changed(key: String, val: float) -> void:
	if lighting == null:
		return
	match key:
		"sun": lighting.set_sun_energy(val)
		"exposure": lighting.set_exposure(val)
		"saturation": lighting.set_saturation(val)
		"fog": lighting.set_fog_density(val)
		"ssao": lighting.set_ssao(val > 0.5)
		"glow": lighting.set_glow(val > 0.5)

func _on_cam_pref(key: String, val: float) -> void:
	if cam_ctrl == null:
		return
	match key:
		"sens": cam_ctrl.set_sensitivity(val)
		"speed": cam_ctrl.speed_mult = clampf(val, 0.25, 3.0)
		"invert_y": cam_ctrl.invert_y = (val > 0.5)

func _save_prefs() -> void:
	if cam_ctrl == null:
		return
	var d := {"sens": cam_ctrl.mouse_sensitivity, "speed": cam_ctrl.speed_mult, "invert_y": cam_ctrl.invert_y}
	var f := FileAccess.open(SETTINGS_FILE, FileAccess.WRITE)
	if f:
		f.store_string(JSON.stringify(d, "  "))
		f.close()
		if hud != null:
			hud.append_cmd_output("save_prefs", {"ok": true, "output": "Saved " + SETTINGS_FILE})

func _load_prefs() -> void:
	if cam_ctrl == null or not FileAccess.file_exists(SETTINGS_FILE):
		return
	var f := FileAccess.open(SETTINGS_FILE, FileAccess.READ)
	if not f:
		return
	var parsed = JSON.parse_string(f.get_as_text())
	f.close()
	if typeof(parsed) == TYPE_DICTIONARY:
		var sens := float(parsed.get("sens", 0.0028))
		var spd := float(parsed.get("speed", 1.0))
		var inv := bool(parsed.get("invert_y", false))
		cam_ctrl.set_sensitivity(sens)
		cam_ctrl.speed_mult = spd
		cam_ctrl.invert_y = inv
		if hud != null:
			hud.apply_saved_prefs(sens, spd, inv)

func _on_save_world() -> void:
	var res := editor_save_world()
	if hud != null:
		hud.append_cmd_output("save_world", {"ok": res.get("ok", false), "output": "Saved " + str(res.get("path", "")), "error": str(res.get("error", ""))})

func _on_load_world() -> void:
	var res := editor_load_world()
	if hud != null:
		hud.append_cmd_output("load_world", {"ok": res.get("ok", false), "output": "Loaded tick " + str(res.get("tick", 0)), "error": str(res.get("error", ""))})

func _on_step() -> void:
	editor_step(1)
	_refresh_audit()

func _on_reset() -> void:
	editor_reset_world()
	if hud != null:
		hud.set_play_state(false)

func _set_view_mode(idx: int) -> void:
	_view_mode = idx
	if terrain != null:
		terrain.set_view_mode(idx)

func _set_wireframe(on: bool) -> void:
	_wireframe_on = on
	get_viewport().debug_draw = Viewport.DEBUG_DRAW_WIREFRAME if on else Viewport.DEBUG_DRAW_DISABLED
	if hud != null:
		hud.set_wireframe_state(on)

func _apply_preset(preset: String) -> void:
	if cam_ctrl == null:
		return
	match preset:
		"overview": cam_ctrl.look_at_pos(Vector3(534.0, 78.0, 742.0), Vector3(534.0, 5.2, 606.0))
		"plaza": cam_ctrl.look_at_pos(Vector3(534.0, 13.5, 634.0), Vector3(534.0, 5.6, 602.0))
		"meadow": cam_ctrl.look_at_pos(Vector3(355.0, 22.0, 772.0), Vector3(415.0, 5.2, 710.0))
		"river": cam_ctrl.look_at_pos(Vector3(655.0, 32.0, 725.0), Vector3(726.0, 4.0, 650.0))

func _on_cmd(cmd: String) -> void:
	var res := editor_run_cmd(cmd)
	if hud != null:
		hud.append_cmd_output(cmd, res)
		_refresh_audit()

func _on_select(id: String) -> void:
	_selected_id = id
	entities.set_selected(id)
	if hud != null:
		hud.show_entity_detail(sim.get_entity_detail(id))
		if hud.get_active_workspace() == "skeletons":
			_rig_preview_id = id
			hud.show_rig_detail(entities.get_rig_info(id))

func _on_entity_action(mode: String) -> void:
	if _selected_id.is_empty():
		return
	match mode:
		"focus":
			if cam_ctrl != null:
				cam_ctrl.focus_on(entities.get_entity_pos(_selected_id) + Vector3(0.0, 1.0, 0.0), 12.0)
		"del":
			_on_cmd("despawn %s" % _selected_id)
			_selected_id = ""
		"dup":
			var p := entities.get_entity_pos(_selected_id)
			_on_cmd("spawn_entity kind=barrel x=%.1f z=%.1f" % [p.x + 1.5, p.z + 1.5])

func _on_npc_action(act: String) -> void:
	if _selected_id.is_empty():
		return
	match act:
		"focus":
			if cam_ctrl != null:
				cam_ctrl.focus_on(entities.get_entity_pos(_selected_id) + Vector3(0.0, 1.0, 0.0), 5.0)
		"heal": _on_cmd("heal %s 25" % _selected_id)
		"feed": _on_cmd("feed %s 40" % _selected_id)
	_on_select(_selected_id)

func _on_quick_preset(code: String) -> void:
	if code.begins_with("time:"):
		editor_set_tod(float(code.substr(5)))
	elif code.begins_with("cmd:"):
		_on_cmd(code.substr(4))
	elif code == "clear":
		_selected_id = ""
		entities.set_selected("")

func _on_tool_changed(tool_id: String, param: String, radius: int, strength: float) -> void:
	_active_tool = tool_id
	_tool_param = param
	_brush_radius = maxi(1, radius)
	_brush_strength = maxf(0.1, strength)
	if _active_tool == "select" and terrain != null:
		terrain.set_brush_cursor(false, Vector3.ZERO, 1.0)

func _on_viewport_hover(screen_pos: Vector2) -> void:
	if _hover_timer < 0.06 or sim == null or cam_ctrl == null:
		return
	_hover_timer = 0.0
	var ray: Array = cam_ctrl.get_ray(screen_pos)
	var hit: Dictionary = terrain.raycast_terrain(ray[0], ray[1])
	if hit.get("hit", false):
		var pos: Vector3 = hit["pos"]
		if hud != null: hud.update_hover_coords(true, pos, hit["cell"])
		if _active_tool != "select":
			var r_m := float(_brush_radius) * terrain.cell_size_m * 0.55 if _active_tool != "spawn" else 2.2
			terrain.set_brush_cursor(true, pos, r_m)
		else:
			terrain.set_brush_cursor(false, Vector3.ZERO, 1.0)
	else:
		if hud != null: hud.update_hover_coords(false, Vector3.ZERO, Vector2i.ZERO)
		terrain.set_brush_cursor(false, Vector3.ZERO, 1.0)

func _apply_brush(cell: Vector2i, pos: Vector3) -> void:
	editor_apply_brush(_active_tool, _tool_param, _brush_radius, _brush_strength, cell, pos)
	if hud != null:
		hud.append_cmd_output(_active_tool + " brush", {"ok": true, "output": "Applied rad=%d strength=%.2f" % [_brush_radius, _brush_strength]})
		_refresh_audit()

func _on_viewport_click(screen_pos: Vector2) -> void:
	if sim == null or cam_ctrl == null:
		return
	var ray: Array = cam_ctrl.get_ray(screen_pos)
	if _active_tool == "select":
		var picked := entities.pick_nearest(ray[0], ray[1])
		if not picked.is_empty():
			_on_select(picked)
			if hud != null: hud.focus_inspector_tab()
		return
	var hit: Dictionary = terrain.raycast_terrain(ray[0], ray[1])
	if hit.get("hit", false):
		_apply_brush(hit["cell"], hit["pos"])

func _unhandled_input(event: InputEvent) -> void:
	if _is_editor:
		if _editor_ai_bridge_on:
			_poll_ai_requests()
		return
	if event is InputEventKey and event.pressed and not event.echo:
		var fo := get_viewport().gui_get_focus_owner()
		var in_text := (fo is LineEdit) or (fo is TextEdit) or (fo is CodeEdit)
		if event.keycode == KEY_TAB and not in_text and hud != null:
			hud.toggle_docks()
		elif event.keycode == KEY_F and not in_text and not _selected_id.is_empty() and cam_ctrl != null:
			cam_ctrl.focus_on(entities.get_entity_pos(_selected_id) + Vector3(0.0, 1.0, 0.0), 10.0)

func _process(delta: float) -> void:
	if not _boot_ok or sim == null:
		return
	_time_sec += delta
	_hover_timer += delta
	if sim.advance_frame(delta):
		var tgen := int(sim.get_terrain_gen())
		if tgen != _last_terrain_gen:
			_last_terrain_gen = tgen
			terrain.build_from_grid(sim.get_terrain_grid())
		_refresh_entities()

	var day_d: Dictionary = sim.get_day_time()
	lighting.update_day_time(float(day_d.get("day_frac", 0.35)))
	var cam_pos := _last_cam_pos
	if cam_ctrl != null and cam_ctrl.camera != null:
		cam_pos = cam_ctrl.camera.global_position
	elif _is_editor and DisplayServer.get_name() != "headless":
		var vp_cam := get_viewport().get_camera_3d()
		if vp_cam != null:
			cam_pos = vp_cam.global_position
	_last_cam_pos = cam_pos
	entities.update_frame(delta, cam_pos, bool(sim.is_running()), terrain, _time_sec)

	if terrain.has_water and audio_mgr != null:
		var cam_alt := maxf(0.0, cam_pos.y - terrain.water_level)
		audio_mgr.set_water_proximity(clampf(1.0 - cam_alt / 85.0, 0.08, 1.0))

	if _is_editor:
		if _editor_ai_bridge_on:
			_poll_ai_requests()
		return

	_hud_timer += delta
	if _hud_timer >= 0.25:
		_hud_timer = 0.0
		hud.update_status(
			int(Engine.get_frames_per_second()),
			day_d,
			int(sim.get_tick()),
			bool(sim.is_running()),
			entities.total_entities,
			cam_ctrl.camera.global_transform.basis.get_rotation_quaternion()
		)

	_audit_timer += delta
	if _audit_timer >= 1.2:
		_audit_timer = 0.0
		_refresh_audit()

	_poll_ai_requests()

# --- Public API used by Godot 4.4.1 EditorPlugin (`addons/niu_editor_plugin/`) ---
func editor_is_ready() -> bool:
	return _boot_ok and sim != null

func editor_set_cam_pos(pos: Vector3) -> void:
	_last_cam_pos = pos

func editor_set_running(r: bool) -> void:
	if sim != null: sim.set_running(r)

func editor_is_running() -> bool:
	return bool(sim.is_running()) if sim != null else false

func editor_step(n: int = 1) -> void:
	if sim == null: return
	sim.step_ticks(maxi(1, n), 1.0)
	_refresh_entities()

func editor_set_speed(scale: float) -> void:
	if sim != null: sim.set_time_scale(scale)

func editor_run_cmd(cmd: String) -> Dictionary:
	if sim == null:
		return {"ok": false, "error": "simulation not ready"}
	var res: Dictionary = sim.run_command(cmd)
	if res.get("terrain_dirty", false):
		var tg: Dictionary = sim.get_terrain_grid()
		_last_terrain_gen = int(tg.get("terrain_gen", _last_terrain_gen))
		terrain.build_from_grid(tg)
		foliage.rebuild(terrain, entities.get_building_centers())
	_refresh_entities()
	return res

func editor_apply_brush(tool_id: String, param: String, radius: int, strength: float, cell: Vector2i, pos: Vector3) -> void:
	if sim == null: return
	var r := maxi(0, radius - 1)
	if tool_id == "spawn":
		editor_run_cmd("spawn_entity kind=%s x=%.1f z=%.1f" % [param, pos.x, pos.z])
		return
	for dz in range(-r, r + 1):
		for dx in range(-r, r + 1):
			if dx * dx + dz * dz > r * r + 1: continue
			var cx := cell.x + dx; var cz := cell.y + dz
			var c := ""
			match tool_id:
				"paint": c = "paint %d %d %s" % [cx, cz, param]
				"dig": c = "dig %d %d %.2f" % [cx, cz, strength]
				"raise": c = "raise %d %d %.2f" % [cx, cz, strength]
				"smooth": c = "smooth %d %d" % [cx, cz]
				"flatten": c = "flatten %d %d %.2f" % [cx, cz, pos.y]
				"water": c = "pour %d %d %.2f" % [cx, cz, strength]
				"terrace": c = "terrace %d %d %.2f" % [cx, cz, strength]
			if not c.is_empty():
				sim.run_command(c)
	var tg: Dictionary = sim.get_terrain_grid()
	_last_terrain_gen = int(tg.get("terrain_gen", _last_terrain_gen))
	terrain.build_from_grid(tg)
	foliage.rebuild(terrain, entities.get_building_centers())

func editor_raycast(orig: Vector3, dir: Vector3) -> Dictionary:
	return terrain.raycast_terrain(orig, dir) if terrain != null else {"hit": false}

func editor_pick_entity(orig: Vector3, dir: Vector3) -> String:
	return entities.pick_nearest(orig, dir) if entities != null else ""

func editor_get_entity_detail(id: String) -> Dictionary:
	return sim.get_entity_detail(id) if sim != null else {"ok": false}

func editor_get_entity_pos(id: String) -> Vector3:
	return entities.get_entity_pos(id) if entities != null else Vector3.ZERO

func editor_get_skeleton_node(id: String) -> Skeleton3D:
	if entities == null or not entities._animators.has(id):
		return null
	return (entities._animators[id] as CharacterAnimator).skeleton

func editor_get_hierarchy(limit: int = 360) -> Array[Dictionary]:
	return entities.get_hierarchy_items(limit) if entities != null else []

func editor_get_audit() -> Dictionary:
	if sim == null: return {}
	var a: Dictionary = sim.get_physics_audit()
	a["scatter_counts"] = foliage.counts
	a["lod_counts"] = entities.lod_counts
	a["day_time"] = sim.get_day_time()
	return a

func editor_get_events(limit: int = 40) -> Array:
	return sim.get_events_recent(limit) if sim != null else []

func editor_get_registries() -> String:
	return str(sim.get_registries_json()) if sim != null else "{}"

func editor_get_rigged_list() -> Array[Dictionary]:
	return entities.get_rigged_entity_ids() if entities != null else []

func editor_get_rig_info(id: String) -> Dictionary:
	return entities.get_rig_info(id) if entities != null else {"ok": false}

func editor_preview_anim(id: String, clip: String, speed: float, paused: bool) -> void:
	if entities != null: entities.preview_anim(id, clip, speed, paused)

func editor_seek_anim(id: String, t_norm: float) -> void:
	if entities != null: entities.seek_anim(id, t_norm)

func editor_clear_preview(id: String) -> void:
	if entities != null: entities.clear_anim_preview(id)

func editor_set_env(key: String, val: float) -> void:
	_on_env_changed(key, val)

func editor_set_tod(frac: float) -> void:
	if sim != null: sim.set_day_time_frac(frac)

func editor_set_quality(q: String) -> void:
	if lighting != null: lighting.apply_quality_preset(q)

func editor_set_audio(m: float, w: float, r: float, mu: bool) -> void:
	if audio_mgr != null: audio_mgr.set_volumes(m, w, r, mu)

func editor_set_view_mode(idx: int) -> void:
	_set_view_mode(idx)

func editor_set_brush_cursor(vis: bool, pos: Vector3, radius_m: float) -> void:
	if terrain != null: terrain.set_brush_cursor(vis, pos, radius_m)

func editor_save_world() -> Dictionary:
	if sim == null: return {"ok": false, "error": "not ready"}
	return sim.save_world(ProjectSettings.globalize_path(SAVE_FILE))

func editor_load_world() -> Dictionary:
	if sim == null: return {"ok": false, "error": "not ready"}
	var res: Dictionary = sim.load_saved_world(ProjectSettings.globalize_path(SAVE_FILE))
	if res.get("ok", false): _rebuild_full_world()
	return res

func editor_reset_world() -> void:
	if sim == null: return
	sim.reset_world()
	_rebuild_full_world()

func editor_start_ai_bridge(port: int = 19420) -> bool:
	if sim == null: return false
	if _editor_ai_bridge_on: return true
	var ok := bool(sim.start_ai_bridge(port))
	_editor_ai_bridge_on = ok
	return ok

func editor_is_ai_bridge_on() -> bool:
	return _editor_ai_bridge_on

func _poll_ai_requests() -> void:
	for _i in range(4):
		var req: Dictionary = sim.poll_ai_request()
		if not req.get("has_request", false): break
		_handle_ai_request(int(req["id"]), String(req["method"]), String(req["path"]), String(req["query"]), String(req["body"]))

func _handle_ai_request(req_id: int, _method: String, path: String, query: String, body: String) -> void:
	if path == "/health":
		sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "engine": "niu-godot", "godot": "4.4.1", "port": 19420}))
		return
	if path == "/capabilities":
		sim.reply_ai_request(req_id, 200, JSON.stringify({
			"ok": true,
			"endpoints": ["/health", "/capabilities", "/status", "/physics_audit", "/entities", "/events", "/command", "/control", "/screenshot"],
			"controls": ["play", "pause", "step", "reset", "camera", "preset", "view_mode", "wireframe", "workspace", "sensitivity", "focus_agent", "inspect_anim", "hud_visible"],
			"workspaces": ["world", "entities", "skeletons", "npcs", "physics", "environment", "audio", "settings"],
			"solvers": ["waken-core (Flecs ECS)", "Cantera 3.2.0", "Reaktoro 2.13.0", "Project Chrono NSC", "CUDA sm_86 GPU DEM", "Chrono::FSI::SPH CUDA sm_86 (safe pocket)"],
		}))
		return
	if path == "/status":
		var audit: Dictionary = sim.get_physics_audit()
		sim.reply_ai_request(req_id, 200, JSON.stringify({
			"ok": true,
			"tick": int(sim.get_tick()),
			"running": bool(sim.is_running()),
			"workspace": hud.get_active_workspace() if hud != null else "editor",
			"day_time": _dict_plain(sim.get_day_time()),
			"fps": int(Engine.get_frames_per_second()),
			"draw_calls": int(RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME)),
			"primitives": int(RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME)),
			"ram_mb": snappedf(float(OS.get_static_memory_usage()) / (1024.0 * 1024.0), 0.1),
			"video_mem_mb": snappedf(float(RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_VIDEO_MEM_USED)) / (1024.0 * 1024.0), 0.1),
			"entity_count": entities.total_entities,
			"wireframe": _wireframe_on,
			"view_mode": _view_mode,
			"scatter_counts": foliage.counts,
			"lod_counts": entities.lod_counts,
			"camera": cam_ctrl.get_state() if cam_ctrl != null else {},
			"last_tick_ms": snappedf(float(audit["last_tick_ms"]), 0.01),
		}))
		return
	if path == "/physics_audit":
		sim.reply_ai_request(req_id, 200, JSON.stringify(_dict_plain(sim.get_physics_audit())))
		return
	if path == "/entities":
		sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "count": entities.total_entities, "activity_counts": entities.activity_counts, "lod_counts": entities.lod_counts}))
		return
	if path == "/events":
		var out_evs := []
		for ev in sim.get_events_recent(25): out_evs.append(_dict_plain(ev))
		sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "events": out_evs}))
		return
	if path == "/command":
		var parsed = JSON.parse_string(body)
		if typeof(parsed) != TYPE_DICTIONARY or not parsed.has("cmd"):
			sim.reply_ai_request(req_id, 400, JSON.stringify({"ok": false, "error": "expected {\"cmd\":\"...\"}"}))
			return
		var res := editor_run_cmd(String(parsed["cmd"]))
		if hud != null:
			hud.append_cmd_output(String(parsed["cmd"]), res)
			_refresh_audit()
		sim.reply_ai_request(req_id, 200, JSON.stringify(_dict_plain(res)))
		return
	if path == "/control":
		var parsed = JSON.parse_string(body)
		if typeof(parsed) != TYPE_DICTIONARY:
			sim.reply_ai_request(req_id, 400, JSON.stringify({"ok": false, "error": "bad JSON"}))
			return
		var act := String(parsed.get("action", ""))
		match act:
			"play":
				sim.set_running(true); if hud != null: hud.set_play_state(true)
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "running": true}))
			"pause":
				sim.set_running(false); if hud != null: hud.set_play_state(false)
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "running": false}))
			"step":
				editor_step(int(parsed.get("ticks", 1))); _refresh_audit()
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "tick": int(sim.get_tick())}))
			"reset":
				_on_reset()
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "tick": int(sim.get_tick())}))
			"workspace":
				if hud != null: hud.switch_workspace(String(parsed.get("name", "physics")))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "workspace": hud.get_active_workspace() if hud != null else "editor"}))
			"preset":
				_apply_preset(String(parsed.get("name", "overview")))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "camera": cam_ctrl.get_state() if cam_ctrl != null else {}}))
			"camera":
				var p: Array = parsed.get("pos", [534, 78, 742])
				var t: Array = parsed.get("target", [534, 5.2, 606])
				if cam_ctrl != null:
					cam_ctrl.look_at_pos(Vector3(float(p[0]), float(p[1]), float(p[2])), Vector3(float(t[0]), float(t[1]), float(t[2])))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "camera": cam_ctrl.get_state() if cam_ctrl != null else {}}))
			"view_mode":
				_set_view_mode(int(parsed.get("mode", 0)))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "view_mode": _view_mode}))
			"wireframe":
				_set_wireframe(bool(parsed.get("enabled", false)))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "wireframe": _wireframe_on}))
			"sensitivity":
				if cam_ctrl != null: cam_ctrl.set_sensitivity(float(parsed.get("value", 0.0028)))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "sensitivity": cam_ctrl.get_sensitivity() if cam_ctrl != null else 0.0028}))
			"hud_visible":
				_hud_visible = bool(parsed.get("visible", true))
				if hud != null: hud.visible = _hud_visible
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "hud_visible": _hud_visible}))
			"focus_agent":
				sim.reply_ai_request(req_id, 200, JSON.stringify(entities.get_first_agent_pos()))
			"inspect_anim":
				sim.reply_ai_request(req_id, 200, JSON.stringify(entities.inspect_anim()))
			_:
				sim.reply_ai_request(req_id, 400, JSON.stringify({"ok": false, "error": "unknown action: " + act}))
		return
	if path == "/screenshot":
		var out_path := ""
		for kv in query.split("&"):
			if kv.begins_with("out="): out_path = kv.substr(4).uri_decode()
		if out_path.is_empty():
			var parsed = JSON.parse_string(body) if not body.is_empty() else {}
			if typeof(parsed) == TYPE_DICTIONARY: out_path = String(parsed.get("out", ""))
		if out_path.is_empty():
			out_path = String(sim.get_engine_root()) + "/build/godot_shot.png"
		var img := get_viewport().get_texture().get_image()
		if img == null:
			sim.reply_ai_request(req_id, 500, JSON.stringify({"ok": false, "error": "viewport image null"}))
			return
		var err := img.save_png(out_path)
		if err != OK:
			sim.reply_ai_request(req_id, 500, JSON.stringify({"ok": false, "error": "save_png err=%d" % err}))
			return
		sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "path": out_path, "width": img.get_width(), "height": img.get_height()}))
		return
	sim.reply_ai_request(req_id, 404, JSON.stringify({"ok": false, "error": "not found: " + path}))

func _dict_plain(d: Dictionary) -> Dictionary:
	var out := {}
	for k in d.keys():
		var v = d[k]
		if v is Vector3: out[str(k)] = [v.x, v.y, v.z]
		elif v is Dictionary: out[str(k)] = _dict_plain(v)
		else: out[str(k)] = v
	return out
