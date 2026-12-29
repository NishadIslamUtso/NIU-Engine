extends Node3D

var sim: Node
var terrain: TerrainRenderer
var foliage: FoliageScatter
var entities: EntityManager
var lighting: LightingAtmosphere
var cam_ctrl: CameraController
var hud: WorldHud

var _time_sec: float = 0.0
var _hud_timer: float = 0.0
var _audit_timer: float = 0.0
var _wireframe_on: bool = false
var _view_mode: int = 0
var _hud_visible: bool = true
var _last_terrain_gen: int = -1
var _active_tool: String = "select"
var _tool_param: String = "grass"
var _hover_timer: float = 0.0

func _ready() -> void:
	terrain = TerrainRenderer.new()
	terrain.name = "TerrainRenderer"
	add_child(terrain)

	foliage = FoliageScatter.new()
	foliage.name = "FoliageScatter"
	add_child(foliage)

	entities = EntityManager.new()
	entities.name = "EntityManager"
	add_child(entities)

	lighting = LightingAtmosphere.new()
	lighting.name = "LightingAtmosphere"
	add_child(lighting)

	cam_ctrl = CameraController.new()
	cam_ctrl.name = "CameraController"
	add_child(cam_ctrl)

	hud = WorldHud.new()
	hud.name = "WorldHud"
	add_child(hud)

	hud.play_toggled.connect(func(r): sim.set_running(r))
	hud.step_requested.connect(_on_step)
	hud.reset_requested.connect(_on_reset)
	hud.view_mode_changed.connect(_set_view_mode)
	hud.wireframe_toggled.connect(_set_wireframe)
	hud.sensitivity_changed.connect(func(v): cam_ctrl.set_sensitivity(v))
	hud.preset_requested.connect(_apply_preset)
	hud.command_submitted.connect(_on_cmd)
	hud.entity_selected.connect(_on_select)
	hud.tool_changed.connect(_on_tool_changed)
	cam_ctrl.viewport_clicked.connect(_on_viewport_click)
	cam_ctrl.viewport_hovered.connect(_on_viewport_hover)

	if not ClassDB.class_exists("NiuSimulation"):
		push_error("[niu] NiuSimulation GDExtension class missing! Build niu-godot.dll via tools/build_godot_ext.ps1")
		return

	sim = ClassDB.instantiate("NiuSimulation")
	sim.name = "NiuSimulation"
	add_child(sim)

	var load_res: Dictionary = sim.load_scenario("data/grand_village_150km2.json")
	if load_res.get("ok", false):
		_rebuild_full_world()
	else:
		push_error("[niu] Failed to load grand village: %s" % str(load_res.get("error", "")))

	sim.start_ai_bridge(19420)
	_apply_preset("overview")

func _rebuild_full_world() -> void:
	var grid: Dictionary = sim.get_terrain_grid()
	_last_terrain_gen = int(grid.get("terrain_gen", 0))
	terrain.build_from_grid(grid)
	var ents: Dictionary = sim.get_entities_packed()
	entities.sync_from_packed(ents, terrain, true)
	foliage.rebuild(terrain, entities.get_building_centers())
	hud.populate_hierarchy(entities.get_hierarchy_items(220))
	_refresh_audit()

func _refresh_entities() -> void:
	var ents: Dictionary = sim.get_entities_packed()
	entities.sync_from_packed(ents, terrain, false)

func _refresh_audit() -> void:
	var audit: Dictionary = sim.get_physics_audit()
	hud.show_audit(audit, foliage.counts, entities.lod_counts)
	hud.show_events(sim.get_events_recent(30))

func _on_step() -> void:
	sim.step_ticks(1, 1.0)
	_refresh_entities()
	_refresh_audit()

func _on_reset() -> void:
	sim.reset_world()
	hud.set_play_state(false)
	_rebuild_full_world()

func _set_view_mode(idx: int) -> void:
	_view_mode = idx
	terrain.set_view_mode(idx)

func _set_wireframe(on: bool) -> void:
	_wireframe_on = on
	get_viewport().debug_draw = Viewport.DEBUG_DRAW_WIREFRAME if on else Viewport.DEBUG_DRAW_DISABLED
	hud.set_wireframe_state(on)

func _apply_preset(preset: String) -> void:
	match preset:
		"overview":
			cam_ctrl.look_at_pos(Vector3(534.0, 82.0, 742.0), Vector3(534.0, 5.2, 606.0))
		"plaza":
			cam_ctrl.look_at_pos(Vector3(534.0, 14.0, 636.0), Vector3(534.0, 5.8, 602.0))
		"meadow":
			cam_ctrl.look_at_pos(Vector3(355.0, 22.0, 772.0), Vector3(415.0, 5.2, 710.0))
		"river":
			cam_ctrl.look_at_pos(Vector3(655.0, 34.0, 725.0), Vector3(726.0, 4.0, 650.0))

func _on_cmd(cmd: String) -> void:
	var res: Dictionary = sim.run_command(cmd)
	hud.append_cmd_output(cmd, res)
	if res.get("terrain_dirty", false):
		var tg: Dictionary = sim.get_terrain_grid()
		_last_terrain_gen = int(tg.get("terrain_gen", _last_terrain_gen))
		terrain.build_from_grid(tg)
		foliage.rebuild(terrain, entities.get_building_centers())
	_refresh_entities()
	_refresh_audit()

func _on_select(id: String) -> void:
	entities.set_selected(id)
	hud.show_entity_detail(sim.get_entity_detail(id))

func _on_tool_changed(tool_id: String, param: String) -> void:
	_active_tool = tool_id
	_tool_param = param

func _on_viewport_hover(screen_pos: Vector2) -> void:
	if _hover_timer < 0.08 or sim == null:
		return
	_hover_timer = 0.0
	var ray: Array = cam_ctrl.get_ray(screen_pos)
	var hit: Dictionary = terrain.raycast_terrain(ray[0], ray[1])
	if hit.get("hit", false):
		hud.update_hover_coords(true, hit["pos"], hit["cell"])
	else:
		hud.update_hover_coords(false, Vector3.ZERO, Vector2i.ZERO)

func _on_viewport_click(screen_pos: Vector2) -> void:
	if sim == null:
		return
	var ray: Array = cam_ctrl.get_ray(screen_pos)
	var orig: Vector3 = ray[0]
	var dir: Vector3 = ray[1]
	if _active_tool == "select":
		var picked := entities.pick_nearest(orig, dir)
		if not picked.is_empty():
			_on_select(picked)
			hud.focus_inspector_tab()
		return
	var hit: Dictionary = terrain.raycast_terrain(orig, dir)
	if not hit.get("hit", false):
		return
	var pos: Vector3 = hit["pos"]
	var cell: Vector2i = hit["cell"]
	match _active_tool:
		"paint":
			_on_cmd("paint %d %d %s" % [cell.x, cell.y, _tool_param])
		"dig":
			_on_cmd("dig %d %d 0.8" % [cell.x, cell.y])
		"raise":
			_on_cmd("raise %d %d 0.8" % [cell.x, cell.y])
		"water":
			_on_cmd("pour %d %d 0.5" % [cell.x, cell.y])
		"spawn":
			_on_cmd("spawn_entity kind=%s x=%.1f z=%.1f" % [_tool_param, pos.x, pos.z])

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		if event.keycode == KEY_TAB:
			hud.toggle_docks()

func _process(delta: float) -> void:
	if sim == null:
		return
	_time_sec += delta
	_hover_timer += delta
	var stepped: bool = sim.advance_frame(delta)
	if stepped:
		var tgen := int(sim.get_terrain_gen())
		if tgen != _last_terrain_gen:
			_last_terrain_gen = tgen
			terrain.build_from_grid(sim.get_terrain_grid())
		_refresh_entities()

	var day_d: Dictionary = sim.get_day_time()
	lighting.update_day_time(float(day_d.get("day_frac", 0.35)))
	entities.update_frame(delta, cam_ctrl.camera.global_position, bool(sim.is_running()), terrain, _time_sec)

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

func _poll_ai_requests() -> void:
	for _i in range(4):
		var req: Dictionary = sim.poll_ai_request()
		if not req.get("has_request", false):
			break
		var req_id := int(req["id"])
		var method := String(req["method"])
		var path := String(req["path"])
		var query := String(req["query"])
		var body := String(req["body"])
		_handle_ai_request(req_id, method, path, query, body)

func _handle_ai_request(req_id: int, _method: String, path: String, query: String, body: String) -> void:
	if path == "/health":
		sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "engine": "niu-godot", "godot": "4.4.1", "port": 19420}))
		return
	if path == "/capabilities":
		sim.reply_ai_request(req_id, 200, JSON.stringify({
			"ok": true,
			"endpoints": ["/health", "/capabilities", "/status", "/physics_audit", "/entities", "/events", "/command", "/control", "/screenshot"],
			"controls": ["play", "pause", "step", "reset", "camera", "preset", "view_mode", "wireframe", "sensitivity", "focus_agent", "inspect_anim", "hud_visible"],
			"solvers": ["waken-core (Flecs ECS)", "Cantera 3.2.0", "Reaktoro 2.13.0", "Project Chrono NSC", "Project Chrono DEM (DEM-C NSC / CUDA)", "Chrono::FSI::SPH CUDA sm_86"],
		}))
		return
	if path == "/status":
		var audit: Dictionary = sim.get_physics_audit()
		sim.reply_ai_request(req_id, 200, JSON.stringify({
			"ok": true,
			"tick": int(sim.get_tick()),
			"running": bool(sim.is_running()),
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
			"camera": cam_ctrl.get_state(),
			"last_tick_ms": snappedf(float(audit["last_tick_ms"]), 0.01),
		}))
		return
	if path == "/physics_audit":
		sim.reply_ai_request(req_id, 200, JSON.stringify(_dict_plain(sim.get_physics_audit())))
		return
	if path == "/entities":
		sim.reply_ai_request(req_id, 200, JSON.stringify({
			"ok": true,
			"count": entities.total_entities,
			"activity_counts": entities.activity_counts,
			"lod_counts": entities.lod_counts,
		}))
		return
	if path == "/events":
		var raw_evs: Array = sim.get_events_recent(25)
		var out_evs := []
		for ev in raw_evs:
			out_evs.append(_dict_plain(ev))
		sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "events": out_evs}))
		return
	if path == "/command":
		var parsed = JSON.parse_string(body)
		if typeof(parsed) != TYPE_DICTIONARY or not parsed.has("cmd"):
			sim.reply_ai_request(req_id, 400, JSON.stringify({"ok": false, "error": "expected {\"cmd\":\"...\"}"}))
			return
		var cmd := String(parsed["cmd"])
		var res: Dictionary = sim.run_command(cmd)
		hud.append_cmd_output(cmd, res)
		if res.get("terrain_dirty", false):
			var tg2: Dictionary = sim.get_terrain_grid()
			_last_terrain_gen = int(tg2.get("terrain_gen", _last_terrain_gen))
			terrain.build_from_grid(tg2)
			foliage.rebuild(terrain, entities.get_building_centers())
		_refresh_entities()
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
				sim.set_running(true); hud.set_play_state(true)
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "running": true}))
			"pause":
				sim.set_running(false); hud.set_play_state(false)
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "running": false}))
			"step":
				var n := int(parsed.get("ticks", 1))
				sim.step_ticks(n, 1.0); _refresh_entities(); _refresh_audit()
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "tick": int(sim.get_tick())}))
			"reset":
				_on_reset()
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "tick": int(sim.get_tick())}))
			"preset":
				_apply_preset(String(parsed.get("name", "overview")))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "camera": cam_ctrl.get_state()}))
			"camera":
				var p: Array = parsed.get("pos", [534, 82, 742])
				var t: Array = parsed.get("target", [534, 5.2, 606])
				cam_ctrl.look_at_pos(Vector3(float(p[0]), float(p[1]), float(p[2])), Vector3(float(t[0]), float(t[1]), float(t[2])))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "camera": cam_ctrl.get_state()}))
			"view_mode":
				_set_view_mode(int(parsed.get("mode", 0)))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "view_mode": _view_mode}))
			"wireframe":
				_set_wireframe(bool(parsed.get("enabled", false)))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "wireframe": _wireframe_on}))
			"sensitivity":
				cam_ctrl.set_sensitivity(float(parsed.get("value", 0.0028)))
				sim.reply_ai_request(req_id, 200, JSON.stringify({"ok": true, "sensitivity": cam_ctrl.get_sensitivity()}))
			"hud_visible":
				_hud_visible = bool(parsed.get("visible", true))
				hud.visible = _hud_visible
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
			if kv.begins_with("out="):
				out_path = kv.substr(4).uri_decode()
		if out_path.is_empty():
			var parsed = JSON.parse_string(body) if not body.is_empty() else {}
			if typeof(parsed) == TYPE_DICTIONARY:
				out_path = String(parsed.get("out", ""))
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
		if v is Vector3:
			out[str(k)] = [v.x, v.y, v.z]
		elif v is Dictionary:
			out[str(k)] = _dict_plain(v)
		else:
			out[str(k)] = v
	return out
