extends CanvasLayer
class_name WorldHud

const NiuTheme := preload("res://scripts/NiuTheme.gd")

signal play_toggled(running: bool)
signal step_requested()
signal reset_requested()
signal view_mode_changed(idx: int)
signal wireframe_toggled(on: bool)
signal sensitivity_changed(val: float)
signal preset_requested(preset_name: String)
signal command_submitted(cmd: String)
signal entity_selected(id: String)
signal tool_changed(tool_id: String, param: String)

var _root: Control
var _left_panel: PanelContainer
var _right_panel: PanelContainer
var _right_tabs: TabContainer
var _outer_split: HSplitContainer
var _inner_split: HSplitContainer
var _docks_visible: bool = true

var _play_btn: Button
var _wire_btn: Button
var _docks_btn: Button
var _cam_popup: PopupPanel
var _day_label: Label
var _fps_label: Label
var _fps_pill: PanelContainer

var _search_input: LineEdit
var _filter_cat: String = "all"
var _filter_btns: Dictionary = {}
var _all_items: Array[Dictionary] = []
var _hierarchy: ItemList
var _hierarchy_ids: Array[String] = []

var _active_tool: String = "select"
var _tool_btns: Dictionary = {}
var _tool_opt: OptionButton
var _tool_opt_lbl: Label
var _tool_hint_lbl: Label

var _hover_lbl: Label
var _status_right_lbl: Label
var _compass_ctrl: Control
var _cam_quat := Quaternion.IDENTITY

# Inspector tab widgets
var _ins_name: Label
var _ins_badge: Label
var _ins_id: Label
var _ins_pos: Label
var _ins_mass: Label
var _ins_job: Label
var _ins_health_bar: ProgressBar
var _ins_env: Label
var _ins_extra: RichTextLabel

# Physics tab widgets
var _solver_dots: Dictionary = {}
var _solver_state_lbls: Dictionary = {}
var _chrono_toggle_btn: Button
var _dem_toggle_btn: Button
var _sph_toggle_btn: Button
var _chrono_is_on: bool = false
var _dem_is_on: bool = false
var _sph_is_on: bool = false
var _stat_vals: Dictionary = {}

# Events & Console
var _events_text: RichTextLabel
var _cmd_input: LineEdit
var _cmd_output: RichTextLabel

const PAINT_MATS := ["grass", "dirt", "mud", "sand", "stone", "path", "farmland", "clay"]
const SPAWN_KINDS := ["barrel", "crate", "house_1", "tree_oak", "cow", "human"]

func _ready() -> void:
	_root = Control.new()
	_root.name = "NiuWorkbenchRoot"
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.theme = NiuTheme.build()
	add_child(_root)

	_build_top_bar()
	_build_docks()
	_build_bottom_bar()
	_build_camera_popup()
	_select_tool("select")

func _build_top_bar() -> void:
	var bar := PanelContainer.new()
	bar.set_anchors_preset(Control.PRESET_TOP_WIDE)
	bar.custom_minimum_size = Vector2(0, 36)
	var sb := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 8, 4, 0)
	sb.border_width_bottom = 1
	bar.add_theme_stylebox_override("panel", sb)
	_root.add_child(bar)

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 6)
	bar.add_child(hbox)

	# Brand badge
	var badge := PanelContainer.new()
	badge.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.AZURE, NiuTheme.AZURE, 2, 6, 1, 0))
	var b_lbl := Label.new()
	b_lbl.text = "NIU"
	b_lbl.add_theme_font_size_override("font_size", 11)
	b_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_WHITE)
	badge.add_child(b_lbl)
	hbox.add_child(badge)

	var studio_lbl := Label.new()
	studio_lbl.text = "Studio"
	studio_lbl.add_theme_color_override("font_color", NiuTheme.TEXT)
	studio_lbl.add_theme_font_size_override("font_size", 12)
	hbox.add_child(studio_lbl)

	hbox.add_child(NiuTheme.make_v_divider())

	# Transport
	_play_btn = Button.new()
	_play_btn.text = "▶ Play"
	_play_btn.toggle_mode = true
	_play_btn.toggled.connect(func(p: bool):
		_style_play_btn(p)
		play_toggled.emit(p)
	)
	hbox.add_child(_play_btn)

	var step_btn := Button.new()
	step_btn.text = "Step"
	step_btn.pressed.connect(func(): step_requested.emit())
	hbox.add_child(step_btn)

	var reset_btn := Button.new()
	reset_btn.text = "Reset"
	reset_btn.pressed.connect(func(): reset_requested.emit())
	hbox.add_child(reset_btn)

	hbox.add_child(NiuTheme.make_v_divider())

	var view_opt := OptionButton.new()
	view_opt.add_item("Realistic PBR", 0)
	view_opt.add_item("Moisture", 1)
	view_opt.add_item("Heat", 2)
	view_opt.add_item("Pollution", 3)
	view_opt.item_selected.connect(func(i: int): view_mode_changed.emit(i))
	hbox.add_child(view_opt)

	_wire_btn = Button.new()
	_wire_btn.text = "Wireframe"
	_wire_btn.toggle_mode = true
	_wire_btn.toggled.connect(func(on: bool): wireframe_toggled.emit(on))
	hbox.add_child(_wire_btn)

	hbox.add_child(NiuTheme.make_v_divider())

	for pair in [["Overview", "overview"], ["Square", "plaza"], ["Farms", "meadow"], ["River", "river"]]:
		var pb := Button.new()
		pb.text = pair[0]
		var pname: String = pair[1]
		pb.pressed.connect(func(): preset_requested.emit(pname))
		hbox.add_child(pb)

	var cam_btn := Button.new()
	cam_btn.text = "Camera ▾"
	cam_btn.pressed.connect(func():
		var r := cam_btn.get_global_rect()
		_cam_popup.popup(Rect2i(int(r.position.x), int(r.position.y + r.size.y + 4), 220, 92))
	)
	hbox.add_child(cam_btn)

	var spacer := Control.new()
	spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hbox.add_child(spacer)

	# Clock pill
	var clk_pill := PanelContainer.new()
	clk_pill.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.BG_VOID, NiuTheme.BORDER, 2, 7, 2, 1))
	_day_label = Label.new()
	_day_label.text = "Day 1 · 08:30 · T0"
	_day_label.add_theme_font_size_override("font_size", 11)
	_day_label.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	clk_pill.add_child(_day_label)
	hbox.add_child(clk_pill)

	# FPS pill
	_fps_pill = PanelContainer.new()
	_fps_pill.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.BG_VOID, NiuTheme.BORDER, 2, 7, 2, 1))
	_fps_label = Label.new()
	_fps_label.text = "0 FPS"
	_fps_label.add_theme_font_size_override("font_size", 11)
	_fps_label.add_theme_color_override("font_color", NiuTheme.SUCCESS)
	_fps_pill.add_child(_fps_label)
	hbox.add_child(_fps_pill)

	_docks_btn = Button.new()
	_docks_btn.text = "«»"
	_docks_btn.tooltip_text = "Toggle side docks (Tab)"
	_docks_btn.pressed.connect(toggle_docks)
	hbox.add_child(_docks_btn)

func _style_play_btn(running: bool) -> void:
	_play_btn.text = "❚❚ Pause" if running else "▶ Play"
	if running:
		_play_btn.add_theme_stylebox_override("normal", NiuTheme.box(NiuTheme.SUCCESS_BG, NiuTheme.SUCCESS, 2, 8, 3, 1))
		_play_btn.add_theme_stylebox_override("pressed", NiuTheme.box(NiuTheme.SUCCESS_BG, NiuTheme.SUCCESS, 2, 8, 3, 1))
		_play_btn.add_theme_color_override("font_color", NiuTheme.TEXT_WHITE)
		_play_btn.add_theme_color_override("font_pressed_color", NiuTheme.TEXT_WHITE)
	else:
		_play_btn.remove_theme_stylebox_override("normal")
		_play_btn.remove_theme_stylebox_override("pressed")
		_play_btn.remove_theme_color_override("font_color")
		_play_btn.remove_theme_color_override("font_pressed_color")

func _build_camera_popup() -> void:
	_cam_popup = PopupPanel.new()
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 6)
	_cam_popup.add_child(vb)

	var title := NiuTheme.make_section_header("Camera & Look")
	vb.add_child(title)

	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)
	var sl_lbl := Label.new()
	sl_lbl.text = "Sensitivity"
	sl_lbl.custom_minimum_size = Vector2(64, 0)
	row.add_child(sl_lbl)
	var sens_slider := HSlider.new()
	sens_slider.min_value = 0.0008
	sens_slider.max_value = 0.008
	sens_slider.step = 0.0002
	sens_slider.value = 0.0028
	sens_slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sens_slider.value_changed.connect(func(v: float): sensitivity_changed.emit(v))
	row.add_child(sens_slider)
	vb.add_child(row)

	var hint := Label.new()
	hint.text = "RMB+WASD Fly · Shift Fast · MMB Orbit"
	hint.add_theme_font_size_override("font_size", 10)
	hint.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	vb.add_child(hint)

	_root.add_child(_cam_popup)

func _build_docks() -> void:
	_outer_split = HSplitContainer.new()
	_outer_split.set_anchors_preset(Control.PRESET_FULL_RECT)
	_outer_split.offset_top = 36
	_outer_split.offset_bottom = -24
	_outer_split.split_offset = 228
	_outer_split.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_outer_split)

	# --- LEFT DOCK: Hierarchy + Interactive 3D World Tools ---
	_left_panel = PanelContainer.new()
	_left_panel.custom_minimum_size = Vector2(204, 0)
	var lp_sb := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 8, 8, 0)
	lp_sb.border_width_right = 1
	_left_panel.add_theme_stylebox_override("panel", lp_sb)
	_outer_split.add_child(_left_panel)

	var left_vb := VBoxContainer.new()
	left_vb.add_theme_constant_override("separation", 6)
	_left_panel.add_child(left_vb)

	left_vb.add_child(NiuTheme.make_section_header("Scene Hierarchy"))

	_search_input = LineEdit.new()
	_search_input.placeholder_text = "Filter entities..."
	_search_input.clear_button_enabled = true
	_search_input.text_changed.connect(func(_t: String): _apply_hierarchy_filter())
	left_vb.add_child(_search_input)

	var chip_row := HBoxContainer.new()
	chip_row.add_theme_constant_override("separation", 3)
	for pair in [["All", "all"], ["Struct", "structure"], ["Human", "agent"], ["Bio", "organism"]]:
		var cb := Button.new()
		cb.text = pair[0]
		cb.toggle_mode = true
		cb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var cat: String = pair[1]
		cb.button_pressed = (cat == "all")
		cb.pressed.connect(func():
			_filter_cat = cat
			for k in _filter_btns.keys():
				(_filter_btns[k] as Button).set_pressed_no_signal(k == cat)
			_apply_hierarchy_filter()
		)
		_filter_btns[cat] = cb
		chip_row.add_child(cb)
	left_vb.add_child(chip_row)

	_hierarchy = ItemList.new()
	_hierarchy.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_hierarchy.item_selected.connect(func(i: int):
		if i >= 0 and i < _hierarchy_ids.size():
			entity_selected.emit(_hierarchy_ids[i])
			focus_inspector_tab()
	)
	left_vb.add_child(_hierarchy)

	# World Tools Card (interactive LMB in 3D!)
	var tools_card := NiuTheme.make_card(8, 7)
	var tvb := VBoxContainer.new()
	tvb.add_theme_constant_override("separation", 5)
	tools_card.add_child(tvb)
	tvb.add_child(NiuTheme.make_section_header("World Tools (LMB in 3D)"))

	var grid := GridContainer.new()
	grid.columns = 3
	grid.add_theme_constant_override("h_separation", 4)
	grid.add_theme_constant_override("v_separation", 4)
	for pair in [["Select", "select"], ["Paint", "paint"], ["Dig", "dig"], ["Raise", "raise"], ["Water", "water"], ["Spawn", "spawn"]]:
		var tb := Button.new()
		tb.text = pair[0]
		tb.toggle_mode = true
		tb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var tid: String = pair[1]
		tb.pressed.connect(func(): _select_tool(tid))
		_tool_btns[tid] = tb
		grid.add_child(tb)
	tvb.add_child(grid)

	var opt_row := HBoxContainer.new()
	opt_row.add_theme_constant_override("separation", 6)
	_tool_opt_lbl = Label.new()
	_tool_opt_lbl.text = "Mat:"
	_tool_opt_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	opt_row.add_child(_tool_opt_lbl)
	_tool_opt = OptionButton.new()
	_tool_opt.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_tool_opt.item_selected.connect(func(idx: int):
		tool_changed.emit(_active_tool, _tool_opt.get_item_text(idx))
	)
	opt_row.add_child(_tool_opt)
	tvb.add_child(opt_row)
	left_vb.add_child(tools_card)

	# --- CENTER & RIGHT SPLIT ---
	_inner_split = HSplitContainer.new()
	_inner_split.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_inner_split.split_offset = 740
	_inner_split.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_outer_split.add_child(_inner_split)

	var center_pass := Control.new()
	center_pass.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center_pass.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_inner_split.add_child(center_pass)

	# Compact 54x54 3D axis compass
	_compass_ctrl = Control.new()
	_compass_ctrl.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_compass_ctrl.offset_left = -66
	_compass_ctrl.offset_top = 12
	_compass_ctrl.offset_right = -12
	_compass_ctrl.offset_bottom = 66
	_compass_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_compass_ctrl.draw.connect(_draw_compass)
	center_pass.add_child(_compass_ctrl)

	# --- RIGHT DOCK: Inspect | Physics | Events | Console ---
	_right_panel = PanelContainer.new()
	_right_panel.custom_minimum_size = Vector2(288, 0)
	var rp_sb := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 6, 6, 0)
	rp_sb.border_width_left = 1
	_right_panel.add_theme_stylebox_override("panel", rp_sb)
	_inner_split.add_child(_right_panel)

	_right_tabs = TabContainer.new()
	_right_tabs.clip_tabs = false
	_right_tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_right_panel.add_child(_right_tabs)

	_build_inspect_tab()
	_build_physics_tab()
	_build_events_tab()
	_build_console_tab()
	_right_tabs.current_tab = 1

func _build_inspect_tab() -> void:
	var sc := ScrollContainer.new()
	sc.name = "Inspect"
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_right_tabs.add_child(sc)

	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vb.add_theme_constant_override("separation", 6)
	sc.add_child(vb)

	var hdr := NiuTheme.make_card()
	var hvb := VBoxContainer.new()
	hvb.add_theme_constant_override("separation", 4)
	hdr.add_child(hvb)
	var top := HBoxContainer.new()
	_ins_name = Label.new()
	_ins_name.text = "No Selection"
	_ins_name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_ins_name.add_theme_font_size_override("font_size", 12)
	top.add_child(_ins_name)
	var bpc := PanelContainer.new()
	bpc.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.HARBOUR, NiuTheme.BORDER, 2, 5, 1, 0))
	_ins_badge = Label.new()
	_ins_badge.text = "—"
	_ins_badge.add_theme_font_size_override("font_size", 10)
	_ins_badge.add_theme_color_override("font_color", NiuTheme.ICE)
	bpc.add_child(_ins_badge)
	top.add_child(bpc)
	hvb.add_child(top)
	_ins_id = Label.new()
	_ins_id.text = "Click an entity in 3D or Hierarchy."
	_ins_id.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	_ins_id.add_theme_font_size_override("font_size", 10)
	hvb.add_child(_ins_id)
	vb.add_child(hdr)

	var xform := NiuTheme.make_card()
	var xvb := VBoxContainer.new()
	xvb.add_theme_constant_override("separation", 3)
	xform.add_child(xvb)
	xvb.add_child(NiuTheme.make_section_header("Transform & SI Properties"))
	_ins_pos = Label.new(); _ins_pos.text = "Pos: —"; xvb.add_child(_ins_pos)
	_ins_mass = Label.new(); _ins_mass.text = "Mass: —  ·  Height: —"; xvb.add_child(_ins_mass)
	_ins_job = Label.new(); _ins_job.text = "Job: —  ·  Activity: —"; xvb.add_child(_ins_job)
	var hp_lbl := Label.new(); hp_lbl.text = "Health"; hp_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); xvb.add_child(hp_lbl)
	_ins_health_bar = ProgressBar.new()
	_ins_health_bar.min_value = 0.0
	_ins_health_bar.max_value = 100.0
	_ins_health_bar.value = 0.0
	_ins_health_bar.custom_minimum_size = Vector2(0, 14)
	xvb.add_child(_ins_health_bar)
	vb.add_child(xform)

	var env_c := NiuTheme.make_card()
	var evb := VBoxContainer.new()
	evb.add_theme_constant_override("separation", 3)
	env_c.add_child(evb)
	evb.add_child(NiuTheme.make_section_header("Local Environment"))
	_ins_env = Label.new(); _ins_env.text = "Water: —  ·  Temp: —\npH: —  ·  Pollution: —"; evb.add_child(_ins_env)
	vb.add_child(env_c)

	var ex_c := NiuTheme.make_card()
	var exvb := VBoxContainer.new()
	exvb.add_theme_constant_override("separation", 3)
	ex_c.add_child(exvb)
	exvb.add_child(NiuTheme.make_section_header("Physiology & Mind"))
	_ins_extra = RichTextLabel.new()
	_ins_extra.custom_minimum_size = Vector2(0, 130)
	_ins_extra.text = "Select a human agent to inspect bodily and emotional state."
	exvb.add_child(_ins_extra)
	vb.add_child(ex_c)

func _build_physics_tab() -> void:
	var sc := ScrollContainer.new()
	sc.name = "Physics"
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_right_tabs.add_child(sc)

	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vb.add_theme_constant_override("separation", 6)
	sc.add_child(vb)

	# --- Solvers Card ---
	var scard := NiuTheme.make_card()
	var svb := VBoxContainer.new()
	svb.add_theme_constant_override("separation", 5)
	scard.add_child(svb)
	svb.add_child(NiuTheme.make_section_header("Authoritative Solvers"))

	# Cantera + Reaktoro
	svb.add_child(_make_solver_row("chem", "Cantera + Reaktoro", "Active", NiuTheme.SUCCESS, [["Probe", "chem_probe"]]))
	svb.add_child(NiuTheme.make_h_divider())

	# Chrono NSC Rigid
	var ch_row := _make_solver_row_toggle("chrono", "Chrono NSC Rigid", "Ready")
	_chrono_toggle_btn = ch_row["btn"]
	_chrono_toggle_btn.pressed.connect(func():
		command_submitted.emit("chrono_off" if _chrono_is_on else "chrono_on")
	)
	svb.add_child(ch_row["node"])
	svb.add_child(NiuTheme.make_h_divider())

	# Chrono DEM-C
	var dm_row := _make_solver_row_toggle("dem", "Chrono DEM-C", "Ready", true)
	_dem_toggle_btn = dm_row["btn"]
	_dem_toggle_btn.pressed.connect(func():
		command_submitted.emit("dem_off" if _dem_is_on else "dem_on")
	)
	svb.add_child(dm_row["node"])
	svb.add_child(NiuTheme.make_h_divider())

	# FSI-SPH CUDA
	var sp_row := _make_solver_row_toggle("sph", "FSI-SPH CUDA", "Ready")
	_sph_toggle_btn = sp_row["btn"]
	_sph_toggle_btn.pressed.connect(func():
		command_submitted.emit("sph_off" if _sph_is_on else "sph_on")
	)
	svb.add_child(sp_row["node"])
	vb.add_child(scard)

	# --- Conservation & Sim Card ---
	var mcard := NiuTheme.make_card()
	var mvb := VBoxContainer.new()
	mvb.add_theme_constant_override("separation", 4)
	mcard.add_child(mvb)
	mvb.add_child(NiuTheme.make_section_header("Simulation & Conservation"))
	var mg := GridContainer.new()
	mg.columns = 2
	mg.add_theme_constant_override("h_separation", 10)
	mg.add_theme_constant_override("v_separation", 3)
	for key_pair in [
		["tick", "Tick"],
		["step_ms", "Step ms"],
		["threaded", "Worker Thread"],
		["ents", "Entities / Parcels"],
		["cells", "Terrain Cells"],
		["mass", "Parcel Mass"],
		["water", "Water Volume"],
		["poll", "Pollution"],
		["events", "Events Logged"],
	]:
		var k := Label.new()
		k.text = key_pair[1]
		k.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
		k.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var v := Label.new()
		v.text = "—"
		v.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		_stat_vals[key_pair[0]] = v
		mg.add_child(k)
		mg.add_child(v)
	mvb.add_child(mg)
	vb.add_child(mcard)

	# --- Foliage & LOD Card ---
	var lcard := NiuTheme.make_card()
	var lvb := VBoxContainer.new()
	lvb.add_theme_constant_override("separation", 4)
	lcard.add_child(lvb)
	lvb.add_child(NiuTheme.make_section_header("Foliage & GPU LOD"))
	var lg := GridContainer.new()
	lg.columns = 2
	lg.add_theme_constant_override("h_separation", 10)
	lg.add_theme_constant_override("v_separation", 3)
	for key_pair in [
		["foliage", "Grass / Wheat"],
		["props", "Flowers / Rocks / Reeds"],
		["tier0", "Tier-0 Detailed"],
		["lod", "LOD Bldgs / Trees / NPC"],
		["rpc", "AI RPC Bridge"],
	]:
		var k2 := Label.new()
		k2.text = key_pair[1]
		k2.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
		k2.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var v2 := Label.new()
		v2.text = "—"
		v2.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		_stat_vals[key_pair[0]] = v2
		lg.add_child(k2)
		lg.add_child(v2)
	lvb.add_child(lg)
	vb.add_child(lcard)

func _make_solver_row(key: String, title: String, state_txt: String, dot_col: Color, btns: Array) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 5)
	var dot := Label.new()
	dot.text = "●"
	dot.add_theme_color_override("font_color", dot_col)
	dot.add_theme_font_size_override("font_size", 10)
	row.add_child(dot)
	_solver_dots[key] = dot

	var col := VBoxContainer.new()
	col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	col.add_theme_constant_override("separation", 0)
	var nm := Label.new(); nm.text = title
	var st := Label.new(); st.text = state_txt
	st.add_theme_font_size_override("font_size", 10)
	st.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	col.add_child(nm); col.add_child(st)
	row.add_child(col)
	_solver_state_lbls[key] = st

	for bp in btns:
		var b := Button.new()
		b.text = bp[0]
		var cmd: String = bp[1]
		b.pressed.connect(func(): command_submitted.emit(cmd))
		row.add_child(b)
	return row

func _make_solver_row_toggle(key: String, title: String, state_txt: String, with_probe: bool = false) -> Dictionary:
	var row := _make_solver_row(key, title, state_txt, NiuTheme.TEXT_MUTED, [])
	if with_probe:
		var pb := Button.new()
		pb.text = "Probe"
		pb.pressed.connect(func(): command_submitted.emit("dem_probe"))
		row.add_child(pb)
	var tb := Button.new()
	tb.text = "On"
	tb.custom_minimum_size = Vector2(40, 0)
	row.add_child(tb)
	return {"node": row, "btn": tb}

func _build_events_tab() -> void:
	var vb := VBoxContainer.new()
	vb.name = "Events"
	vb.add_theme_constant_override("separation", 4)
	_right_tabs.add_child(vb)
	vb.add_child(NiuTheme.make_section_header("Causal Event Stream"))
	_events_text = RichTextLabel.new()
	_events_text.bbcode_enabled = true
	_events_text.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_events_text.scroll_following = true
	vb.add_child(_events_text)

func _build_console_tab() -> void:
	var vb := VBoxContainer.new()
	vb.name = "Console"
	vb.add_theme_constant_override("separation", 5)
	_right_tabs.add_child(vb)
	vb.add_child(NiuTheme.make_section_header("Core Command & AI Console"))

	_cmd_input = LineEdit.new()
	_cmd_input.placeholder_text = "paint / dig / pour / chem_probe / dem_probe"
	_cmd_input.text_submitted.connect(func(t: String):
		if not t.strip_edges().is_empty():
			command_submitted.emit(t)
			_cmd_input.text = ""
	)
	vb.add_child(_cmd_input)

	var chips := HBoxContainer.new()
	chips.add_theme_constant_override("separation", 4)
	for c in ["help", "stats", "chem_probe", "dem_probe"]:
		var b := Button.new()
		b.text = c
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var cmd: String = c
		b.pressed.connect(func(): command_submitted.emit(cmd))
		chips.add_child(b)
	vb.add_child(chips)

	_cmd_output = RichTextLabel.new()
	_cmd_output.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_cmd_output.scroll_following = true
	vb.add_child(_cmd_output)

func _build_bottom_bar() -> void:
	var bot := PanelContainer.new()
	bot.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bot.offset_top = -24
	bot.offset_bottom = 0
	bot.custom_minimum_size = Vector2(0, 24)
	var bs := NiuTheme.box(NiuTheme.BG_LOW, NiuTheme.BORDER, 0, 10, 2, 0)
	bs.border_width_top = 1
	bot.add_theme_stylebox_override("panel", bs)
	_root.add_child(bot)

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 12)
	bot.add_child(hbox)

	_tool_hint_lbl = Label.new()
	_tool_hint_lbl.text = "Tool: Select · LMB Pick · RMB+WASD Fly · Tab UI"
	_tool_hint_lbl.add_theme_font_size_override("font_size", 10)
	_tool_hint_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	hbox.add_child(_tool_hint_lbl)

	var sp1 := Control.new(); sp1.size_flags_horizontal = Control.SIZE_EXPAND_FILL; hbox.add_child(sp1)

	_hover_lbl = Label.new()
	_hover_lbl.text = "X — · Y — · Z —"
	_hover_lbl.add_theme_font_size_override("font_size", 10)
	_hover_lbl.add_theme_color_override("font_color", NiuTheme.TEXT)
	hbox.add_child(_hover_lbl)

	var sp2 := Control.new(); sp2.size_flags_horizontal = Control.SIZE_EXPAND_FILL; hbox.add_child(sp2)

	_status_right_lbl = Label.new()
	_status_right_lbl.text = "Threaded Rust Core · AI RPC :19420 ●"
	_status_right_lbl.add_theme_font_size_override("font_size", 10)
	_status_right_lbl.add_theme_color_override("font_color", NiuTheme.SUCCESS)
	hbox.add_child(_status_right_lbl)

func _select_tool(tid: String) -> void:
	_active_tool = tid
	for k in _tool_btns.keys():
		(_tool_btns[k] as Button).set_pressed_no_signal(k == tid)
	_tool_opt.clear()
	var param := ""
	if tid == "paint":
		_tool_opt_lbl.text = "Mat:"
		_tool_opt_lbl.visible = true
		_tool_opt.visible = true
		for m in PAINT_MATS:
			_tool_opt.add_item(m)
		param = PAINT_MATS[0]
		_tool_hint_lbl.text = "Tool: Paint · LMB terrain cell · RMB+WASD Fly · Tab UI"
	elif tid == "spawn":
		_tool_opt_lbl.text = "Kind:"
		_tool_opt_lbl.visible = true
		_tool_opt.visible = true
		for k in SPAWN_KINDS:
			_tool_opt.add_item(k)
		param = SPAWN_KINDS[0]
		_tool_hint_lbl.text = "Tool: Spawn · LMB on ground · RMB+WASD Fly · Tab UI"
	else:
		_tool_opt_lbl.visible = false
		_tool_opt.visible = false
		_tool_hint_lbl.text = "Tool: %s · LMB in 3D · RMB+WASD Fly · Tab UI" % tid.capitalize()
	tool_changed.emit(_active_tool, param)

func _draw_compass() -> void:
	var c := _compass_ctrl.size * 0.5
	var r := 24.0
	_compass_ctrl.draw_circle(c, r, Color(0.06, 0.08, 0.10, 0.78))
	_compass_ctrl.draw_arc(c, r, 0.0, TAU, 32, NiuTheme.BORDER, 1.0)
	var inv := _cam_quat.inverse()
	for pair in [[Vector3.RIGHT, NiuTheme.AXIS_X], [Vector3.UP, NiuTheme.AXIS_Y], [Vector3.BACK, NiuTheme.AXIS_Z]]:
		var v: Vector3 = inv * pair[0]
		var end := c + Vector2(v.x, -v.y) * 18.0
		_compass_ctrl.draw_line(c, end, pair[1], 1.8)
		_compass_ctrl.draw_circle(end, 2.8, pair[1])

func _apply_hierarchy_filter() -> void:
	var q := _search_input.text.strip_edges().to_lower()
	_hierarchy.clear()
	_hierarchy_ids.clear()
	for it in _all_items:
		var tp := String(it["type"])
		if _filter_cat == "structure" and tp != "structure" and tp != "parcel":
			continue
		if _filter_cat == "agent" and tp != "agent":
			continue
		if _filter_cat == "organism" and tp != "organism":
			continue
		var nm := String(it["name"])
		if not q.is_empty() and not nm.to_lower().contains(q):
			continue
		var tag := "[B]" if tp == "structure" else ("[H]" if tp == "agent" else ("[O]" if tp == "organism" else "[P]"))
		_hierarchy.add_item("%s %s" % [tag, nm])
		_hierarchy_ids.append(String(it["id"]))

func toggle_docks() -> void:
	_docks_visible = not _docks_visible
	_left_panel.visible = _docks_visible
	_right_panel.visible = _docks_visible
	_docks_btn.text = "«»" if _docks_visible else "»«"

func focus_inspector_tab() -> void:
	if _right_tabs:
		_right_tabs.current_tab = 0

func update_hover_coords(valid: bool, pos: Vector3, cell: Vector2i) -> void:
	if valid:
		_hover_lbl.text = "X %.1f m · Y %.1f m · Z %.1f m · Cell %d,%d" % [pos.x, pos.y, pos.z, cell.x, cell.y]
	else:
		_hover_lbl.text = "X — · Y — · Z —"

func update_status(fps: int, day_d: Dictionary, tick: int, running: bool, ent_count: int, cam_q: Quaternion) -> void:
	_fps_label.text = "%d FPS" % fps
	_fps_label.add_theme_color_override("font_color", NiuTheme.SUCCESS if fps >= 50 else NiuTheme.STEEL)
	_day_label.text = "Day %d · %02d:%02d · T%d · %s" % [
		int(day_d.get("day", 1)),
		int(day_d.get("hour", 8)),
		int(day_d.get("minute", 0)),
		tick,
		"LIVE" if running else "PAUSED"
	]
	_status_right_lbl.text = "%d ents · AI RPC :19420 ●" % ent_count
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

func show_entity_detail(d: Dictionary) -> void:
	if not d.get("ok", false):
		_ins_name.text = "No Selection"
		_ins_badge.text = "—"
		_ins_id.text = "Entity not found."
		return
	var p: Vector3 = d["position"]
	_ins_name.text = str(d["name"])
	_ins_badge.text = str(d["type"]).to_upper()
	_ins_id.text = "ID: %s" % str(d["id"])
	_ins_pos.text = "Pos: %.2f, %.2f, %.2f m" % [p.x, p.y, p.z]
	_ins_mass.text = "Mass: %.1f kg · Height: %.2f m" % [float(d["mass_kg"]), float(d["org_height_m"])]
	_ins_job.text = "Job: %s · Act: %s" % [str(d["job"]), str(d["activity"])]
	_ins_health_bar.value = clampf(float(d["health"]), 0.0, 100.0)
	_ins_env.text = "Water: %.2f · Temp: %.1f °C\npH: %.2f · Pollution: %.2f" % [
		float(d["env_water"]), float(d["env_temp_c"]), float(d["env_ph"]), float(d["env_pollution"])
	]
	var extra_parts: Array[String] = []
	if d.has("bodily_raw") and not str(d["bodily_raw"]).is_empty():
		extra_parts.append("Bodily:\n" + str(d["bodily_raw"]).left(420))
	if d.has("emotions_raw") and not str(d["emotions_raw"]).is_empty():
		extra_parts.append("Emotions:\n" + str(d["emotions_raw"]).left(420))
	_ins_extra.text = "\n\n".join(extra_parts) if not extra_parts.is_empty() else "Non-agent entity (physical/biological)."

func show_audit(a: Dictionary, scatter_counts: Dictionary, lod_counts: Dictionary) -> void:
	_chrono_is_on = bool(a.get("chrono_active", false))
	_dem_is_on = bool(a.get("dem_active", false))
	_sph_is_on = bool(a.get("sph_active", false))

	(_solver_dots["chem"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS)
	(_solver_state_lbls["chem"] as Label).text = str(a.get("chem_backend", "active"))

	(_solver_dots["chrono"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS if _chrono_is_on else (NiuTheme.STEEL if bool(a.get("chrono_available", false)) else NiuTheme.ERROR))
	(_solver_state_lbls["chrono"] as Label).text = "Coupled" if _chrono_is_on else ("Ready" if bool(a.get("chrono_available", false)) else "Unavailable")
	_chrono_toggle_btn.text = "Off" if _chrono_is_on else "On"

	var dem_bk := str(a.get("dem_backend", "auto"))
	var dem_label := "GPU CUDA sm_86" if (dem_bk.contains("cuda_sm86") or dem_bk.contains("gpu_cuda")) else ("CPU DEM-C" if dem_bk.contains("nsc") else dem_bk)
	(_solver_dots["dem"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS if _dem_is_on else (NiuTheme.STEEL if bool(a.get("dem_available", false)) else NiuTheme.ERROR))
	(_solver_state_lbls["dem"] as Label).text = ("Active · " + dem_label) if _dem_is_on else ("Ready · " + dem_label)
	_dem_toggle_btn.text = "Off" if _dem_is_on else "On"

	(_solver_dots["sph"] as Label).add_theme_color_override("font_color", NiuTheme.SUCCESS if _sph_is_on else (NiuTheme.STEEL if bool(a.get("sph_available", false)) else NiuTheme.ERROR))
	(_solver_state_lbls["sph"] as Label).text = "CUDA Active" if _sph_is_on else ("Ready (CUDA)" if bool(a.get("sph_available", false)) else "Unavailable")
	_sph_toggle_btn.text = "Off" if _sph_is_on else "On"

	(_stat_vals["tick"] as Label).text = "%d" % int(a["tick"])
	(_stat_vals["step_ms"] as Label).text = "%.2f ms" % float(a["last_tick_ms"])
	(_stat_vals["threaded"] as Label).text = "Active" if bool(a.get("sim_threaded", false)) else "Sync"
	(_stat_vals["ents"] as Label).text = "%d / %d" % [int(a["entity_count"]), int(a["parcel_count"])]
	(_stat_vals["cells"] as Label).text = "%d (%.0f m)" % [int(a["terrain_cells"]), float(a["cell_size_m"])]
	(_stat_vals["mass"] as Label).text = "%.0f kg" % float(a["total_parcel_mass_kg"])
	(_stat_vals["water"] as Label).text = "%.0f m³" % float(a["total_water_m3"])
	(_stat_vals["poll"] as Label).text = "%.2f" % float(a["total_pollution"])
	(_stat_vals["events"] as Label).text = "%d" % int(a["event_count"])

	(_stat_vals["foliage"] as Label).text = "%d / %d" % [int(scatter_counts.get("grass", 0)), int(scatter_counts.get("wheat", 0))]
	(_stat_vals["props"] as Label).text = "%d / %d / %d" % [int(scatter_counts.get("wildflowers", 0)), int(scatter_counts.get("rocks", 0)), int(scatter_counts.get("reeds", 0))]
	(_stat_vals["tier0"] as Label).text = "%d" % int(lod_counts.get("visible_tier0", 0))
	(_stat_vals["lod"] as Label).text = "%d / %d / %d" % [int(lod_counts.get("buildings", 0)), int(lod_counts.get("trees", 0)), int(lod_counts.get("agents", 0))]
	(_stat_vals["rpc"] as Label).text = "127.0.0.1:19420 ●"

func show_events(evs: Array) -> void:
	var lines := PackedStringArray()
	for ev in evs:
		lines.append("[color=#9ECAFF][t%d][/color] [color=#A8ABB4]%s[/color] %s" % [int(ev["tick"]), str(ev["kind"]), str(ev["text"])])
	_events_text.text = "\n".join(lines)

func append_cmd_output(cmd: String, res: Dictionary) -> void:
	var msg := str(res.get("output", "")) if res.get("ok", false) else ("ERR: " + str(res.get("error", "")))
	_cmd_output.text += "> %s\n%s\n\n" % [cmd, msg]
