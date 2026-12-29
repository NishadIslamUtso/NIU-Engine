extends CanvasLayer
class_name WorldHud

const NiuTheme := preload("res://scripts/NiuTheme.gd")
const StudioPanels := preload("res://scripts/StudioPanels.gd")

signal play_toggled(running: bool)
signal step_requested()
signal speed_changed(scale: float)
signal undo_requested()
signal redo_requested()
signal save_requested()
signal load_requested()
signal reset_requested()
signal view_mode_changed(idx: int)
signal wireframe_toggled(on: bool)
signal preset_requested(preset_name: String)
signal command_submitted(cmd: String)
signal entity_selected(id: String)
signal entity_action(mode: String)
signal tool_changed(tool_id: String, param: String, radius: int, strength: float)
signal workspace_changed(ws_id: String)
signal solver_toggle_requested(solver_key: String)
signal env_changed(key: String, val: float)
signal tod_changed(frac: float)
signal quality_changed(preset: String)
signal audio_changed(master: float, wind: float, water: float, muted: bool)
signal cam_pref_changed(key: String, val: float)
signal save_prefs_requested()
signal quick_preset_requested(code: String)
signal npc_action_requested(act: String)
signal rig_refresh_requested()
signal rig_selected(id: String)
signal rig_preview_requested(clip: String, speed: float, paused: bool)
signal rig_seek_requested(t_norm: float)
signal rig_clear_preview_requested()

const WORKSPACES := [
	["World", "world"],
	["Entities", "entities"],
	["Skeletons", "skeletons"],
	["NPCs", "npcs"],
	["Physics", "physics"],
	["Env", "environment"],
	["Audio", "audio"],
	["Settings", "settings"],
]

const PAINT_MATS := ["grass", "dirt", "mud", "sand", "stone", "path", "farmland", "clay"]
const SPAWN_KINDS := ["barrel", "crate", "bench", "house_1", "cottage", "tree_oak", "cow", "horse", "dog", "human", "boat", "barge"]

var _root: Control
var _left_panel: PanelContainer
var _right_panel: PanelContainer
var _right_host: MarginContainer
var _outer_split: HSplitContainer
var _inner_split: HSplitContainer
var _docks_visible: bool = true
var _active_ws: String = "physics"
var _ws_btns: Dictionary = {}
var _refs: Dictionary = {}

var _play_btn: Button
var _wire_btn: Button
var _docks_btn: Button
var _day_label: Label
var _fps_label: Label

var _search_input: LineEdit
var _filter_cat: String = "all"
var _filter_btns: Dictionary = {}
var _all_items: Array[Dictionary] = []
var _hierarchy: ItemList
var _hierarchy_ids: Array[String] = []

var _active_tool: String = "select"
var _brush_radius: int = 1
var _brush_strength: float = 0.8
var _tool_btns: Dictionary = {}
var _tool_opt: OptionButton
var _tool_opt_lbl: Label
var _tool_hint_lbl: Label
var _hover_lbl: Label
var _status_right_lbl: Label
var _compass_ctrl: Control
var _cam_quat := Quaternion.IDENTITY

var _solver_states: Dictionary = {"chrono": false, "dem": false, "sph": false}
var _rig_items: Array[Dictionary] = []

func _ready() -> void:
	_root = Control.new()
	_root.name = "NiuStudioRoot"
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.theme = NiuTheme.build()
	add_child(_root)

	_build_top_bar()
	_build_docks()
	_build_bottom_bar()
	_select_tool("select")
	switch_workspace("physics")

func _build_top_bar() -> void:
	var bar := PanelContainer.new()
	bar.set_anchors_preset(Control.PRESET_TOP_WIDE)
	bar.custom_minimum_size = Vector2(0, 38)
	var sb := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 8, 4, 0)
	sb.border_width_bottom = 1
	bar.add_theme_stylebox_override("panel", sb)
	_root.add_child(bar)

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 4)
	bar.add_child(hbox)

	var badge := PanelContainer.new()
	badge.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.AZURE, NiuTheme.AZURE, 2, 6, 1, 0))
	var b_lbl := Label.new(); b_lbl.text = "NIU"; b_lbl.add_theme_font_size_override("font_size", 11); b_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_WHITE)
	badge.add_child(b_lbl); hbox.add_child(badge)

	# 8-Workspace Unified Switcher
	for wp in WORKSPACES:
		var wb := Button.new()
		wb.text = wp[0]
		wb.toggle_mode = true
		var wid: String = wp[1]
		wb.pressed.connect(func(): switch_workspace(wid))
		_ws_btns[wid] = wb
		hbox.add_child(wb)

	hbox.add_child(NiuTheme.make_v_divider())

	_play_btn = Button.new(); _play_btn.text = "▶"; _play_btn.tooltip_text = "Play / Pause"; _play_btn.toggle_mode = true
	_play_btn.toggled.connect(func(p: bool): _style_play_btn(p); play_toggled.emit(p))
	hbox.add_child(_play_btn)

	var step_b := Button.new(); step_b.text = "⏭"; step_b.tooltip_text = "Step 1 tick"; step_b.pressed.connect(func(): step_requested.emit()); hbox.add_child(step_b)

	var spd := OptionButton.new(); spd.tooltip_text = "Simulation speed"
	for s in ["0.5x", "1x", "2x", "4x"]: spd.add_item(s)
	spd.selected = 1
	spd.item_selected.connect(func(i: int):
		var vals := [0.5, 1.0, 2.0, 4.0]
		speed_changed.emit(vals[i])
	)
	hbox.add_child(spd)

	var u_b := Button.new(); u_b.text = "↶"; u_b.tooltip_text = "Undo"; u_b.pressed.connect(func(): undo_requested.emit()); hbox.add_child(u_b)
	var r_b := Button.new(); r_b.text = "↷"; r_b.tooltip_text = "Redo"; r_b.pressed.connect(func(): redo_requested.emit()); hbox.add_child(r_b)
	var sv_b := Button.new(); sv_b.text = "Save"; sv_b.pressed.connect(func(): save_requested.emit()); hbox.add_child(sv_b)
	var ld_b := Button.new(); ld_b.text = "Load"; ld_b.pressed.connect(func(): load_requested.emit()); hbox.add_child(ld_b)
	var rs_b := Button.new(); rs_b.text = "Reset"; rs_b.pressed.connect(func(): reset_requested.emit()); hbox.add_child(rs_b)

	hbox.add_child(NiuTheme.make_v_divider())

	var view_opt := OptionButton.new()
	for vm in ["PBR", "Moist", "Heat", "Poll"]: view_opt.add_item(vm)
	view_opt.item_selected.connect(func(i: int): view_mode_changed.emit(i))
	hbox.add_child(view_opt)

	_wire_btn = Button.new(); _wire_btn.text = "Wire"; _wire_btn.toggle_mode = true
	_wire_btn.toggled.connect(func(on: bool): wireframe_toggled.emit(on)); hbox.add_child(_wire_btn)

	var cam_opt := OptionButton.new(); cam_opt.tooltip_text = "Camera Presets"
	for cp in [["Overview", "overview"], ["Square", "plaza"], ["Farms", "meadow"], ["River", "river"]]:
		cam_opt.add_item(cp[0])
	cam_opt.item_selected.connect(func(i: int):
		var names := ["overview", "plaza", "meadow", "river"]
		preset_requested.emit(names[i])
	)
	hbox.add_child(cam_opt)

	var spacer := Control.new(); spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL; hbox.add_child(spacer)

	var clk_pill := PanelContainer.new()
	clk_pill.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.BG_VOID, NiuTheme.BORDER, 2, 6, 2, 1))
	_day_label = Label.new(); _day_label.text = "D1 08:30"; _day_label.add_theme_font_size_override("font_size", 10); _day_label.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	clk_pill.add_child(_day_label); hbox.add_child(clk_pill)

	var fps_pill := PanelContainer.new()
	fps_pill.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.BG_VOID, NiuTheme.BORDER, 2, 6, 2, 1))
	_fps_label = Label.new(); _fps_label.text = "0 FPS"; _fps_label.add_theme_font_size_override("font_size", 10); _fps_label.add_theme_color_override("font_color", NiuTheme.SUCCESS)
	fps_pill.add_child(_fps_label); hbox.add_child(fps_pill)

	_docks_btn = Button.new(); _docks_btn.text = "«»"; _docks_btn.tooltip_text = "Toggle docks (Tab)"
	_docks_btn.pressed.connect(toggle_docks); hbox.add_child(_docks_btn)

func _style_play_btn(running: bool) -> void:
	_play_btn.text = "❚❚" if running else "▶"
	if running:
		_play_btn.add_theme_stylebox_override("normal", NiuTheme.box(NiuTheme.SUCCESS_BG, NiuTheme.SUCCESS, 2, 8, 3, 1))
		_play_btn.add_theme_stylebox_override("pressed", NiuTheme.box(NiuTheme.SUCCESS_BG, NiuTheme.SUCCESS, 2, 8, 3, 1))
		_play_btn.add_theme_color_override("font_color", NiuTheme.TEXT_WHITE)
	else:
		_play_btn.remove_theme_stylebox_override("normal")
		_play_btn.remove_theme_stylebox_override("pressed")
		_play_btn.remove_theme_color_override("font_color")

func _build_docks() -> void:
	_outer_split = HSplitContainer.new()
	_outer_split.set_anchors_preset(Control.PRESET_FULL_RECT)
	_outer_split.offset_top = 38
	_outer_split.offset_bottom = -24
	_outer_split.split_offset = 224
	_outer_split.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_outer_split)

	# LEFT DOCK: Hierarchy + Terrain Brush Palette
	_left_panel = PanelContainer.new()
	_left_panel.custom_minimum_size = Vector2(204, 0)
	var lp_sb := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 7, 7, 0)
	lp_sb.border_width_right = 1
	_left_panel.add_theme_stylebox_override("panel", lp_sb)
	_outer_split.add_child(_left_panel)

	var lvb := VBoxContainer.new(); lvb.add_theme_constant_override("separation", 5); _left_panel.add_child(lvb)
	lvb.add_child(NiuTheme.make_section_header("Scene Hierarchy"))
	_search_input = LineEdit.new(); _search_input.placeholder_text = "Filter..."; _search_input.clear_button_enabled = true
	_search_input.text_changed.connect(func(_t: String): _apply_hierarchy_filter()); lvb.add_child(_search_input)

	var chip_row := HBoxContainer.new(); chip_row.add_theme_constant_override("separation", 2)
	for pair in [["All", "all"], ["Bld", "structure"], ["NPC", "agent"], ["Bio", "animal"], ["Tree", "tree"]]:
		var cb := Button.new(); cb.text = pair[0]; cb.toggle_mode = true; cb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var cat: String = pair[1]; cb.button_pressed = (cat == "all")
		cb.pressed.connect(func():
			_filter_cat = cat
			for k in _filter_btns.keys(): (_filter_btns[k] as Button).set_pressed_no_signal(k == cat)
			_apply_hierarchy_filter()
		)
		_filter_btns[cat] = cb; chip_row.add_child(cb)
	lvb.add_child(chip_row)

	_hierarchy = ItemList.new(); _hierarchy.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_hierarchy.item_selected.connect(func(i: int):
		if i >= 0 and i < _hierarchy_ids.size():
			entity_selected.emit(_hierarchy_ids[i])
	)
	lvb.add_child(_hierarchy)

	# Terrain Brush Card
	var tc := NiuTheme.make_card(7, 6); var tvb := VBoxContainer.new(); tvb.add_theme_constant_override("separation", 4); tc.add_child(tvb)
	tvb.add_child(NiuTheme.make_section_header("World Brushes (LMB in 3D)"))
	var grid := GridContainer.new(); grid.columns = 3; grid.add_theme_constant_override("h_separation", 3); grid.add_theme_constant_override("v_separation", 3)
	for pair in [["Select", "select"], ["Paint", "paint"], ["Raise", "raise"], ["Dig", "dig"], ["Smooth", "smooth"], ["Water", "water"], ["Flatten", "flatten"], ["Terrace", "terrace"], ["Spawn", "spawn"]]:
		var tb := Button.new(); tb.text = pair[0]; tb.toggle_mode = true; tb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var tid: String = pair[1]; tb.pressed.connect(func(): _select_tool(tid))
		_tool_btns[tid] = tb; grid.add_child(tb)
	tvb.add_child(grid)

	var opt_row := HBoxContainer.new(); opt_row.add_theme_constant_override("separation", 5)
	_tool_opt_lbl = Label.new(); _tool_opt_lbl.text = "Mat:"; _tool_opt_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); opt_row.add_child(_tool_opt_lbl)
	_tool_opt = OptionButton.new(); _tool_opt.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_tool_opt.item_selected.connect(func(_idx: int): _emit_tool())
	opt_row.add_child(_tool_opt); tvb.add_child(opt_row)

	var br_row := HBoxContainer.new(); br_row.add_theme_constant_override("separation", 5)
	var br_l := Label.new(); br_l.text = "Rad 1"; br_l.custom_minimum_size = Vector2(40, 0); br_l.add_theme_font_size_override("font_size", 10); br_row.add_child(br_l)
	var br_s := HSlider.new(); br_s.min_value = 1; br_s.max_value = 5; br_s.step = 1; br_s.value = 1; br_s.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	br_s.value_changed.connect(func(v: float): _brush_radius = int(v); br_l.text = "Rad %d" % _brush_radius; _emit_tool())
	br_row.add_child(br_s)
	var bs_l := Label.new(); bs_l.text = "0.8m"; bs_l.custom_minimum_size = Vector2(34, 0); bs_l.add_theme_font_size_override("font_size", 10); br_row.add_child(bs_l)
	var bs_s := HSlider.new(); bs_s.min_value = 0.2; bs_s.max_value = 3.0; bs_s.step = 0.2; bs_s.value = 0.8; bs_s.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bs_s.value_changed.connect(func(v: float): _brush_strength = v; bs_l.text = "%.1fm" % v; _emit_tool())
	br_row.add_child(bs_s)
	tvb.add_child(br_row); lvb.add_child(tc)

	# CENTER + RIGHT
	_inner_split = HSplitContainer.new(); _inner_split.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_inner_split.split_offset = 740; _inner_split.mouse_filter = Control.MOUSE_FILTER_IGNORE; _outer_split.add_child(_inner_split)

	var center := Control.new(); center.size_flags_horizontal = Control.SIZE_EXPAND_FILL; center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_inner_split.add_child(center)

	_compass_ctrl = Control.new()
	_compass_ctrl.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_compass_ctrl.offset_left = -64; _compass_ctrl.offset_top = 12; _compass_ctrl.offset_right = -12; _compass_ctrl.offset_bottom = 64
	_compass_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE; _compass_ctrl.draw.connect(_draw_compass)
	center.add_child(_compass_ctrl)

	_right_panel = PanelContainer.new()
	_right_panel.custom_minimum_size = Vector2(298, 0)
	var rp_sb := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 6, 6, 0)
	rp_sb.border_width_left = 1
	_right_panel.add_theme_stylebox_override("panel", rp_sb)
	_inner_split.add_child(_right_panel)

	_right_host = MarginContainer.new(); _right_host.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_right_panel.add_child(_right_host)

	var callbacks := {
		"cmd": func(c: String): command_submitted.emit(c),
		"entity_action": func(m: String): entity_action.emit(m),
		"quick_preset": func(code: String): quick_preset_requested.emit(code),
		"arm_spawn": func(k: String): arm_spawn_kind(k),
		"toggle_solver": func(k: String): solver_toggle_requested.emit(k),
		"env": func(k: String, v: float): env_changed.emit(k, v),
		"set_tod": func(v: float): tod_changed.emit(v),
		"quality": func(q: String): quality_changed.emit(q),
		"audio": func(m: float, w: float, r: float, mu: bool): audio_changed.emit(m, w, r, mu),
		"cam_pref": func(k: String, v: float): cam_pref_changed.emit(k, v),
		"save_prefs": func(): save_prefs_requested.emit(),
		"npc_action": func(a: String): npc_action_requested.emit(a),
		"sk_refresh": func(): rig_refresh_requested.emit(),
		"sk_select_idx": func(i: int):
			if i >= 0 and i < _rig_items.size():
				rig_selected.emit(String(_rig_items[i]["id"])),
		"sk_preview": func(clip: String, spd: float, paused: bool): rig_preview_requested.emit(clip, spd, paused),
		"sk_seek": func(v: float): rig_seek_requested.emit(v),
		"sk_clear_preview": func(): rig_clear_preview_requested.emit(),
	}
	_refs = StudioPanels.build_all(callbacks)
	for wid in _refs["panels"].keys():
		var p: Control = _refs["panels"][wid]
		p.visible = false
		_right_host.add_child(p)

func _build_bottom_bar() -> void:
	var bot := PanelContainer.new()
	bot.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bot.offset_top = -24; bot.offset_bottom = 0; bot.custom_minimum_size = Vector2(0, 24)
	var bs := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 10, 2, 0)
	bs.border_width_top = 1; bot.add_theme_stylebox_override("panel", bs); _root.add_child(bot)

	var hbox := HBoxContainer.new(); hbox.add_theme_constant_override("separation", 12); bot.add_child(hbox)
	_tool_hint_lbl = Label.new(); _tool_hint_lbl.text = "Select · LMB Pick · RMB+WASD Fly · F Focus · Tab UI"
	_tool_hint_lbl.add_theme_font_size_override("font_size", 10); _tool_hint_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	hbox.add_child(_tool_hint_lbl)
	hbox.add_child(Control.new()); (hbox.get_child(hbox.get_child_count() - 1) as Control).size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_hover_lbl = Label.new(); _hover_lbl.text = "X — · Y — · Z —"; _hover_lbl.add_theme_font_size_override("font_size", 10); hbox.add_child(_hover_lbl)
	hbox.add_child(Control.new()); (hbox.get_child(hbox.get_child_count() - 1) as Control).size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_status_right_lbl = Label.new(); _status_right_lbl.text = "AI RPC :19420 ●"; _status_right_lbl.add_theme_font_size_override("font_size", 10); _status_right_lbl.add_theme_color_override("font_color", NiuTheme.SUCCESS); hbox.add_child(_status_right_lbl)

func switch_workspace(ws_id: String) -> void:
	if not _refs["panels"].has(ws_id):
		return
	_active_ws = ws_id
	for k in _refs["panels"].keys():
		(_refs["panels"][k] as Control).visible = (k == ws_id)
	for k in _ws_btns.keys():
		(_ws_btns[k] as Button).set_pressed_no_signal(k == ws_id)
	if not _docks_visible:
		toggle_docks()
	workspace_changed.emit(ws_id)

func _emit_tool() -> void:
	var param := ""
	if _tool_opt.visible and _tool_opt.selected >= 0:
		param = _tool_opt.get_item_text(_tool_opt.selected)
	tool_changed.emit(_active_tool, param, _brush_radius, _brush_strength)

func _select_tool(tid: String) -> void:
	_active_tool = tid
	for k in _tool_btns.keys():
		(_tool_btns[k] as Button).set_pressed_no_signal(k == tid)
	_tool_opt.clear()
	if tid == "paint":
		_tool_opt_lbl.text = "Mat:"; _tool_opt_lbl.visible = true; _tool_opt.visible = true
		for m in PAINT_MATS: _tool_opt.add_item(m)
		_tool_opt.selected = 0
	elif tid == "spawn":
		_tool_opt_lbl.text = "Kind:"; _tool_opt_lbl.visible = true; _tool_opt.visible = true
		for k in SPAWN_KINDS: _tool_opt.add_item(k)
		_tool_opt.selected = 0
	else:
		_tool_opt_lbl.visible = false; _tool_opt.visible = false
	_tool_hint_lbl.text = "%s (Rad %d · %.1fm) · RMB+WASD Fly · F Focus · Tab UI" % [tid.capitalize(), _brush_radius, _brush_strength]
	_emit_tool()

func arm_spawn_kind(kind: String) -> void:
	_select_tool("spawn")
	for i in range(_tool_opt.item_count):
		if _tool_opt.get_item_text(i) == kind:
			_tool_opt.selected = i
			break
	if _tool_opt.get_item_text(_tool_opt.selected) != kind:
		_tool_opt.add_item(kind)
		_tool_opt.selected = _tool_opt.item_count - 1
	_emit_tool()

func _draw_compass() -> void:
	var c := _compass_ctrl.size * 0.5
	_compass_ctrl.draw_circle(c, 22.0, Color(0.06, 0.08, 0.10, 0.78))
	_compass_ctrl.draw_arc(c, 22.0, 0.0, TAU, 32, NiuTheme.BORDER, 1.0)
	var inv := _cam_quat.inverse()
	for pair in [[Vector3.RIGHT, NiuTheme.AXIS_X], [Vector3.UP, NiuTheme.AXIS_Y], [Vector3.BACK, NiuTheme.AXIS_Z]]:
		var v: Vector3 = inv * pair[0]
		var end := c + Vector2(v.x, -v.y) * 16.0
		_compass_ctrl.draw_line(c, end, pair[1], 1.8)
		_compass_ctrl.draw_circle(end, 2.5, pair[1])

func _apply_hierarchy_filter() -> void:
	var q := _search_input.text.strip_edges().to_lower()
	_hierarchy.clear(); _hierarchy_ids.clear()
	for it in _all_items:
		var tp := String(it["type"])
		var is_tree := bool(it.get("is_tree", false))
		var is_animal := bool(it.get("is_animal", false))
		if _filter_cat == "structure" and tp != "structure" and tp != "parcel": continue
		if _filter_cat == "agent" and tp != "agent": continue
		if _filter_cat == "animal" and not is_animal: continue
		if _filter_cat == "tree" and not is_tree: continue
		var nm := String(it["name"])
		if not q.is_empty() and not nm.to_lower().contains(q): continue
		var tag := "[B]" if tp == "structure" else ("[H]" if tp == "agent" else ("[A]" if is_animal else ("[T]" if is_tree else "[P]")))
		_hierarchy.add_item("%s %s" % [tag, nm])
		_hierarchy_ids.append(String(it["id"]))

func toggle_docks() -> void:
	_docks_visible = not _docks_visible
	_left_panel.visible = _docks_visible
	_right_panel.visible = _docks_visible
	_docks_btn.text = "«»" if _docks_visible else "»«"

func focus_inspector_tab() -> void:
	switch_workspace("world")

func get_active_workspace() -> String:
	return _active_ws

func update_hover_coords(valid: bool, pos: Vector3, cell: Vector2i) -> void:
	_hover_lbl.text = ("X %.1f · Y %.1f · Z %.1f m · C %d,%d" % [pos.x, pos.y, pos.z, cell.x, cell.y]) if valid else "X — · Y — · Z —"

func update_status(fps: int, day_d: Dictionary, tick: int, running: bool, ent_count: int, cam_q: Quaternion) -> void:
	_fps_label.text = "%d FPS" % fps
	_fps_label.add_theme_color_override("font_color", NiuTheme.SUCCESS if fps >= 50 else NiuTheme.STEEL)
	_day_label.text = "D%d %02d:%02d · T%d · %s" % [int(day_d.get("day", 1)), int(day_d.get("hour", 8)), int(day_d.get("minute", 0)), tick, "LIVE" if running else "PAUSE"]
	_status_right_lbl.text = "%d ents · AI :19420 ●" % ent_count
	_cam_quat = cam_q
	_compass_ctrl.queue_redraw()

func set_play_state(running: bool) -> void:
	_play_btn.set_pressed_no_signal(running)
	_style_play_btn(running)

func set_wireframe_state(on: bool) -> void:
	_wire_btn.set_pressed_no_signal(on)

func populate_hierarchy(items: Array[Dictionary]) -> void:
	_all_items = items
	_apply_hierarchy_filter()

func populate_registries(json_str: String) -> void:
	var parsed = JSON.parse_string(json_str)
	if typeof(parsed) != TYPE_DICTIONARY:
		return
	var mats_l: ItemList = _refs["reg_mats"]; mats_l.clear()
	var mats_raw = parsed.get("materials", [])
	if typeof(mats_raw) == TYPE_ARRAY:
		for m in mats_raw:
			if typeof(m) == TYPE_DICTIONARY: mats_l.add_item(str(m.get("name", m.get("id", "mat"))))
	elif typeof(mats_raw) == TYPE_DICTIONARY and mats_raw.has("materials"):
		for m in mats_raw["materials"]:
			mats_l.add_item(str(m.get("name", m.get("id", "mat"))) if typeof(m) == TYPE_DICTIONARY else str(m))
	var spec_l: ItemList = _refs["reg_spec"]; spec_l.clear()
	var sp_raw = parsed.get("species", [])
	if typeof(sp_raw) == TYPE_DICTIONARY and sp_raw.has("species"): sp_raw = sp_raw["species"]
	if typeof(sp_raw) == TYPE_ARRAY:
		for s in sp_raw:
			spec_l.add_item(str(s.get("name", s.get("id", "species"))) if typeof(s) == TYPE_DICTIONARY else str(s))
	var rec_l: ItemList = _refs["reg_rec"]; rec_l.clear()
	var rc_raw = parsed.get("recipes", [])
	if typeof(rc_raw) == TYPE_DICTIONARY and rc_raw.has("recipes"): rc_raw = rc_raw["recipes"]
	if typeof(rc_raw) == TYPE_ARRAY:
		for r in rc_raw:
			rec_l.add_item(str(r.get("name", r.get("id", "recipe"))) if typeof(r) == TYPE_DICTIONARY else str(r))
	var dis_l: ItemList = _refs["reg_dis"]; dis_l.clear()
	var d_raw = parsed.get("disorders", [])
	if typeof(d_raw) == TYPE_DICTIONARY and d_raw.has("disorders"): d_raw = d_raw["disorders"]
	if typeof(d_raw) == TYPE_ARRAY:
		for dd in d_raw:
			dis_l.add_item(str(dd.get("name", dd.get("id", "disorder"))) if typeof(dd) == TYPE_DICTIONARY else str(dd))

func populate_rig_list(items: Array[Dictionary]) -> void:
	_rig_items = items
	var opt: OptionButton = _refs["sk_entity_opt"]
	opt.clear()
	for it in items:
		opt.add_item("[%s] %s (%d clips)" % [str(it["type"]).substr(0, 1).to_upper(), str(it["name"]), int(it["clips"])])

func show_rig_detail(info: Dictionary) -> void:
	var lbl: Label = _refs["sk_info_lbl"]
	var clips_opt: OptionButton = _refs["sk_clip_opt"]
	var bones_l: ItemList = _refs["sk_bones"]
	clips_opt.clear(); bones_l.clear()
	if not info.get("ok", false):
		lbl.text = str(info.get("error", "No rig"))
		return
	var cl: Array = info.get("clips", [])
	for c in cl: clips_opt.add_item(str(c))
	for i in range(clips_opt.item_count):
		if clips_opt.get_item_text(i) == str(info.get("current_clip", "")):
			clips_opt.selected = i; break
	for bn in info.get("bones", []): bones_l.add_item(str(bn))
	lbl.text = "%s · %d bones · %d clips" % [str(info["name"]), int(info["bone_count"]), cl.size()]

func show_entity_detail(d: Dictionary) -> void:
	if not d.get("ok", false):
		(_refs["ins_name"] as Label).text = "No Selection"
		(_refs["ins_badge"] as Label).text = "—"
		(_refs["ins_id"] as Label).text = "Entity not found."
		return
	var p: Vector3 = d["position"]
	(_refs["ins_name"] as Label).text = str(d["name"])
	(_refs["ins_badge"] as Label).text = str(d["type"]).to_upper()
	(_refs["ins_id"] as Label).text = "ID: %s" % str(d["id"])
	(_refs["ins_pos"] as Label).text = "Pos: %.2f, %.2f, %.2f m" % [p.x, p.y, p.z]
	(_refs["ins_mass"] as Label).text = "Mass: %.1f kg · H: %.2f m" % [float(d["mass_kg"]), float(d["org_height_m"])]
	(_refs["ins_job"] as Label).text = "Job: %s · Act: %s" % [str(d["job"]), str(d["activity"])]
	(_refs["ins_hp"] as ProgressBar).value = clampf(float(d["health"]), 0.0, 100.0)
	(_refs["ins_env"] as Label).text = "Water: %.2f · Temp: %.1f °C\npH: %.2f · Poll: %.2f" % [float(d["env_water"]), float(d["env_temp_c"]), float(d["env_ph"]), float(d["env_pollution"])]
	(_refs["npc_name"] as Label).text = "%s (%s)" % [str(d["name"]), str(d["job"])]
	(_refs["npc_emo"] as RichTextLabel).text = str(d.get("emotions_raw", "Non-agent entity.")).left(420)
	(_refs["npc_bod"] as RichTextLabel).text = str(d.get("bodily_raw", "Non-agent entity.")).left(480)
	(_refs["npc_reg"] as RichTextLabel).text = str(d.get("regulation_raw", "None")).left(300)

func show_audit(a: Dictionary, scatter_counts: Dictionary, lod_counts: Dictionary) -> void:
	_solver_states["chrono"] = bool(a.get("chrono_active", false))
	_solver_states["dem"] = bool(a.get("dem_active", false))
	_solver_states["sph"] = bool(a.get("sph_active", false))

	var dots: Dictionary = _refs["solver_dots"]
	var lbls: Dictionary = _refs["solver_lbls"]
	var btns: Dictionary = _refs["solver_btns"]
	(dots["chem"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS)
	(lbls["chem"] as Label).text = "native Cantera + Reaktoro"

	(dots["chrono"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS if _solver_states["chrono"] else NiuTheme.STEEL)
	(lbls["chrono"] as Label).text = ("Coupled · %.1f ms" % float(a.get("chrono_last_ms", 0.0))) if _solver_states["chrono"] else "Ready"
	(btns["chrono"] as Button).text = "Off" if _solver_states["chrono"] else "On"

	var dem_bk := str(a.get("dem_backend", "auto"))
	var dem_lbl := "GPU CUDA sm_86" if (dem_bk.contains("cuda_sm86") or dem_bk.contains("gpu_cuda")) else ("CPU DEM-C" if dem_bk.contains("nsc") else dem_bk)
	(dots["dem"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS if _solver_states["dem"] else NiuTheme.STEEL)
	(lbls["dem"] as Label).text = ("Active · %s (%.1f ms)" % [dem_lbl, float(a.get("dem_last_ms", 0.0))]) if _solver_states["dem"] else ("Ready · " + dem_lbl)
	(btns["dem"] as Button).text = "Off" if _solver_states["dem"] else "On"

	(dots["sph"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS if _solver_states["sph"] else NiuTheme.STEEL)
	(lbls["sph"] as Label).text = ("CUDA Active · %.1f ms" % float(a.get("sph_last_ms", 0.0))) if _solver_states["sph"] else "Ready (Safe 0.72m)"
	(btns["sph"] as Button).text = "Off" if _solver_states["sph"] else "On"

	var sv: Dictionary = _refs["stat_vals"]
	(sv["tick"] as Label).text = "%d" % int(a["tick"])
	(sv["step_ms"] as Label).text = "%.1f ms" % float(a["last_tick_ms"])
	(sv["ents"] as Label).text = "%d / %d" % [int(a["entity_count"]), int(a["parcel_count"])]
	(sv["cells"] as Label).text = "%d (%.0fm)" % [int(a["terrain_cells"]), float(a["cell_size_m"])]
	(sv["mass"] as Label).text = "%.0f kg" % float(a["total_parcel_mass_kg"])
	(sv["water"] as Label).text = "%.0f m³" % float(a["total_water_m3"])
	(sv["poll"] as Label).text = "%.2f" % float(a["total_pollution"])
	(sv["foliage"] as Label).text = "%d / %d" % [int(scatter_counts.get("grass", 0)), int(scatter_counts.get("wheat", 0))]
	(sv["lod"] as Label).text = "%d / %d / %d" % [int(lod_counts.get("buildings", 0)), int(lod_counts.get("trees", 0)), int(lod_counts.get("agents", 0))]
	(sv["events"] as Label).text = "%d" % int(a["event_count"])

func get_solver_active(key: String) -> bool:
	return bool(_solver_states.get(key, false))

func apply_saved_prefs(sens: float, spd: float, inv_y: bool) -> void:
	(_refs["s_sens"] as HSlider).set_value_no_signal(sens)
	(_refs["s_spd"] as HSlider).set_value_no_signal(spd)
	(_refs["s_inv"] as CheckBox).set_pressed_no_signal(inv_y)

func show_events(evs: Array) -> void:
	var lines := PackedStringArray()
	for ev in evs:
		lines.append("[color=#9ECAFF][t%d][/color] [color=#A8ABB4]%s[/color] %s" % [int(ev["tick"]), str(ev["kind"]), str(ev["text"])])
	(_refs["events_txt"] as RichTextLabel).text = "\n".join(lines)

func append_cmd_output(cmd: String, res: Dictionary) -> void:
	var msg := str(res.get("output", "")) if res.get("ok", false) else ("ERR: " + str(res.get("error", "")))
	(_refs["cmd_out"] as RichTextLabel).text += "> %s\n%s\n\n" % [cmd, msg]
