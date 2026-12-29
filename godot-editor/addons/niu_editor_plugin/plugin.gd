@tool
extends EditorPlugin

# Original Godot 4.4.1 Editor as the ONE unified NIU Engine Studio app!
# Uses Godot's crisp native editor theme, Scene Tree, Inspector, Project Settings,
# Editor Settings, 3D gizmos, Skeleton3D posing — plus a complete 11-tab NIU Studio
# bottom panel and live @tool 3D world preview right inside Godot's viewport.

const NiuBottomDock := preload("res://addons/niu_editor_plugin/NiuBottomDock.gd")

var _toolbar: HBoxContainer
var _play_sim_btn: Button
var _bottom_panel: NiuBottomDock
var _active_tool := "select"
var _tool_param := "grass"
var _brush_radius := 1
var _brush_strength := 0.8
var _refresh_timer := 0.0
var _registries_loaded := false

func _enter_tree() -> void:
	_toolbar = HBoxContainer.new()
	_play_sim_btn = Button.new(); _play_sim_btn.text = "▶ Play Sim"; _play_sim_btn.toggle_mode = true; _play_sim_btn.flat = true
	_play_sim_btn.toggled.connect(func(on: bool):
		var m := _get_main()
		if m != null: m.editor_set_running(on)
		_play_sim_btn.text = "❚❚ Pause Sim" if on else "▶ Play Sim"
	)
	_toolbar.add_child(_play_sim_btn)

	for pair in [["⏭ Step", "step"], ["↶ Undo", "undo"], ["↷ Redo", "redo"], ["Save", "save"], ["Load", "load"], ["Reset", "reset"]]:
		var b := Button.new(); b.text = pair[0]; b.flat = true
		var k: String = pair[1]
		b.pressed.connect(func(): _on_tb(k))
		_toolbar.add_child(b)

	var spd := OptionButton.new(); spd.flat = true
	for s in ["0.5x", "1x", "2x", "4x"]: spd.add_item(s)
	spd.selected = 1
	spd.item_selected.connect(func(i: int):
		var m := _get_main()
		if m != null: m.editor_set_speed([0.5, 1.0, 2.0, 4.0][i])
	)
	_toolbar.add_child(spd)

	var vm := OptionButton.new(); vm.flat = true
	for v in ["PBR", "Moisture", "Heat", "Pollution"]: vm.add_item(v)
	vm.item_selected.connect(func(i: int):
		var m := _get_main()
		if m != null: m.editor_set_view_mode(i)
	)
	_toolbar.add_child(vm)

	var run_f5 := Button.new(); run_f5.text = "▶ Play F5"; run_f5.flat = true
	run_f5.pressed.connect(func(): EditorInterface.play_main_scene())
	_toolbar.add_child(run_f5)
	add_control_to_container(CONTAINER_SPATIAL_EDITOR_MENU, _toolbar)

	_bottom_panel = NiuBottomDock.new()
	_connect_panel()
	add_control_to_bottom_panel(_bottom_panel, "NIU Studio")
	make_bottom_panel_item_visible(_bottom_panel)
	set_input_event_forwarding_always_enabled()

func _exit_tree() -> void:
	if _toolbar:
		remove_control_from_container(CONTAINER_SPATIAL_EDITOR_MENU, _toolbar)
		_toolbar.queue_free(); _toolbar = null
	if _bottom_panel:
		remove_control_from_bottom_panel(_bottom_panel)
		_bottom_panel.queue_free(); _bottom_panel = null

func _get_main() -> Node:
	var root := EditorInterface.get_edited_scene_root()
	if root != null and root.has_method("editor_is_ready") and root.editor_is_ready():
		return root
	return null

func _on_tb(k: String) -> void:
	var m := _get_main()
	if m == null: return
	match k:
		"step": m.editor_step(1)
		"undo": _run_cmd("undo")
		"redo": _run_cmd("redo")
		"save": _bottom_panel.append_output("save_world", m.editor_save_world())
		"load": _bottom_panel.append_output("load_world", m.editor_load_world())
		"reset": m.editor_reset_world(); _play_sim_btn.set_pressed_no_signal(false); _play_sim_btn.text = "▶ Play Sim"

func _run_cmd(cmd: String) -> void:
	var m := _get_main()
	if m == null: return
	_bottom_panel.append_output(cmd, m.editor_run_cmd(cmd))
	_bottom_panel.update_audit(m.editor_get_audit())

func _connect_panel() -> void:
	_bottom_panel.tool_changed.connect(func(tid, param, rad, st):
		_active_tool = tid; _tool_param = param; _brush_radius = rad; _brush_strength = st
		var m := _get_main()
		if m != null and tid == "select": m.editor_set_brush_cursor(false, Vector3.ZERO, 1.0)
	)
	_bottom_panel.cmd_requested.connect(_run_cmd)
	_bottom_panel.solver_toggle.connect(func(k):
		_run_cmd("%s_%s" % [k, "off" if _bottom_panel.get_solver_active(k) else "on"])
	)
	_bottom_panel.env_changed.connect(func(k, v): var m := _get_main(); if m != null: m.editor_set_env(k, v))
	_bottom_panel.tod_changed.connect(func(f): var m := _get_main(); if m != null: m.editor_set_tod(f))
	_bottom_panel.quality_changed.connect(func(q): var m := _get_main(); if m != null: m.editor_set_quality(q))
	_bottom_panel.audio_changed.connect(func(a, b, c, d): var m := _get_main(); if m != null: m.editor_set_audio(a, b, c, d))
	_bottom_panel.rig_selected.connect(func(id): var m := _get_main(); if m != null: _bottom_panel.show_rig_detail(m.editor_get_rig_info(id)))
	_bottom_panel.rig_preview.connect(func(id_or_clip, spd, paused):
		var m := _get_main()
		if m != null and not _bottom_panel._selected_rig_id.is_empty():
			m.editor_preview_anim(_bottom_panel._selected_rig_id, id_or_clip, spd, paused)
	)
	_bottom_panel.rig_seek.connect(func(v):
		var m := _get_main()
		if m != null and not _bottom_panel._selected_rig_id.is_empty():
			m.editor_seek_anim(_bottom_panel._selected_rig_id, v)
	)
	_bottom_panel.rig_clear_preview.connect(func():
		var m := _get_main()
		if m != null and not _bottom_panel._selected_rig_id.is_empty():
			m.editor_clear_preview(_bottom_panel._selected_rig_id)
	)
	_bottom_panel.inspect_skeleton_requested.connect(func(id):
		var m := _get_main()
		if m == null: return
		var sk: Skeleton3D = m.editor_get_skeleton_node(id)
		if sk != null:
			EditorInterface.get_selection().clear()
			EditorInterface.get_selection().add_node(sk)
			EditorInterface.inspect_object(sk)
	)
	_bottom_panel.focus_rig_requested.connect(func(id):
		var m := _get_main()
		if m == null: return
		var pos: Vector3 = m.editor_get_entity_pos(id) + Vector3(0.0, 1.0, 0.0)
		var vp_cam := EditorInterface.get_editor_viewport_3d(0).get_camera_3d()
		if vp_cam != null:
			vp_cam.global_position = pos + Vector3(2.8, 1.2, 3.2)
			vp_cam.look_at(pos, Vector3.UP)
	)
	_bottom_panel.npc_selected.connect(func(id):
		var m := _get_main()
		if m != null:
			_bottom_panel.show_entity_detail(m.editor_get_entity_detail(id))
			var ri: Dictionary = m.editor_get_rig_info(id)
			if ri.get("ok", false): _bottom_panel.show_rig_detail(ri)
	)
	_bottom_panel.ai_bridge_toggled.connect(func(on):
		var m := _get_main()
		if m == null: return
		if on:
			var ok: bool = m.editor_start_ai_bridge(19420)
			_bottom_panel.append_output("ai_bridge", {"ok": ok, "output": "Listening on http://127.0.0.1:19420" if ok else "Failed to bind port 19420"})
		else:
			_bottom_panel.append_output("ai_bridge", {"ok": true, "output": "AI Bridge remains bound until Editor closes (stop polling disabled only on restart)"})
	)
	_bottom_panel.open_godot_settings.connect(func(which):
		if which == "project":
			EditorInterface.get_base_control().get_tree().call_group("_editor", "show_project_settings")
		_bottom_panel.append_output("settings", {"ok": true, "output": "Open via Godot top menu: %s" % ("Project → Project Settings" if which == "project" else "Editor → Editor Settings")})
	)

func _process(delta: float) -> void:
	if _bottom_panel == null or DisplayServer.get_name() == "headless":
		return
	_refresh_timer += delta
	if _refresh_timer < 0.8:
		return
	_refresh_timer = 0.0
	var m := _get_main()
	if m == null:
		return
	if not _registries_loaded:
		_registries_loaded = true
		_bottom_panel.populate_registries(m.editor_get_registries())
		var rigs: Array[Dictionary] = m.editor_get_rigged_list()
		_bottom_panel.populate_rig_list(rigs)
		_bottom_panel.populate_npc_list(rigs)
		if not rigs.is_empty():
			_bottom_panel.show_rig_detail(m.editor_get_rig_info(String(rigs[0]["id"])))
	_bottom_panel.update_audit(m.editor_get_audit())
	_bottom_panel.show_events(m.editor_get_events(30))

func _handles(object: Object) -> bool:
	return object is Node

func _forward_3d_gui_input(viewport_camera: Camera3D, event: InputEvent) -> int:
	var m := _get_main()
	if m == null or viewport_camera == null:
		return AFTER_GUI_INPUT_PASS
	m.editor_set_cam_pos(viewport_camera.global_position)
	if event is InputEventMouseMotion and _active_tool != "select":
		var mm := event as InputEventMouseMotion
		var hit: Dictionary = m.editor_raycast(viewport_camera.project_ray_origin(mm.position), viewport_camera.project_ray_normal(mm.position))
		if hit.get("hit", false):
			var r_m := float(_brush_radius) * 6.6 if _active_tool != "spawn" else 2.2
			m.editor_set_brush_cursor(true, hit["pos"], r_m)
	elif event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed and not mb.alt_pressed:
			var orig := viewport_camera.project_ray_origin(mb.position)
			var dir := viewport_camera.project_ray_normal(mb.position)
			if _active_tool == "select":
				var eid: String = m.editor_pick_entity(orig, dir)
				if not eid.is_empty():
					_bottom_panel.show_entity_detail(m.editor_get_entity_detail(eid))
					var info: Dictionary = m.editor_get_rig_info(eid)
					if info.get("ok", false):
						_bottom_panel.show_rig_detail(info)
				return AFTER_GUI_INPUT_PASS
			var hit2: Dictionary = m.editor_raycast(orig, dir)
			if hit2.get("hit", false):
				_bottom_panel.set_last_cell(hit2["cell"])
				m.editor_apply_brush(_active_tool, _tool_param, _brush_radius, _brush_strength, hit2["cell"], hit2["pos"])
				_bottom_panel.update_audit(m.editor_get_audit())
				return AFTER_GUI_INPUT_STOP
	return AFTER_GUI_INPUT_PASS
