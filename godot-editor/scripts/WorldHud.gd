extends CanvasLayer
class_name WorldHud

signal play_toggled(running: bool)
signal step_requested()
signal reset_requested()
signal view_mode_changed(idx: int)
signal wireframe_toggled(on: bool)
signal sensitivity_changed(val: float)
signal preset_requested(preset_name: String)
signal command_submitted(cmd: String)
signal entity_selected(id: String)
signal toggle_solver_requested(solver_name: String)

var _top_bar: PanelContainer
var _status_label: Label
var _day_label: Label
var _fps_label: Label
var _play_btn: Button
var _wire_btn: Button
var _hierarchy: ItemList
var _hierarchy_ids: Array[String] = []
var _inspector_text: RichTextLabel
var _audit_text: RichTextLabel
var _events_text: RichTextLabel
var _cmd_input: LineEdit
var _cmd_output: RichTextLabel
var _compass_ctrl: Control
var _cam_quat := Quaternion.IDENTITY

func _ready() -> void:
	var root := Control.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)

	# --- Top Bar ---
	_top_bar = PanelContainer.new()
	_top_bar.set_anchors_preset(Control.PRESET_TOP_WIDE)
	_top_bar.custom_minimum_size = Vector2(0, 42)
	var tb_style := StyleBoxFlat.new()
	tb_style.bg_color = Color(0.08, 0.10, 0.14, 0.90)
	tb_style.content_margin_left = 10
	tb_style.content_margin_right = 10
	tb_style.content_margin_top = 6
	tb_style.content_margin_bottom = 6
	_top_bar.add_theme_stylebox_override("panel", tb_style)
	root.add_child(_top_bar)

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 8)
	_top_bar.add_child(hbox)

	var brand := Label.new()
	brand.text = "NIU Engine · Godot 4.4 Vulkan"
	brand.add_theme_font_size_override("font_size", 14)
	brand.add_theme_color_override("font_color", Color(0.92, 0.95, 1.0))
	hbox.add_child(brand)

	_play_btn = Button.new()
	_play_btn.text = "Play"
	_play_btn.toggle_mode = true
	_play_btn.toggled.connect(func(p):
		_play_btn.text = "Pause" if p else "Play"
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

	var view_opt := OptionButton.new()
	view_opt.add_item("Realistic PBR", 0)
	view_opt.add_item("Moisture", 1)
	view_opt.add_item("Heat", 2)
	view_opt.add_item("Pollution", 3)
	view_opt.item_selected.connect(func(i): view_mode_changed.emit(i))
	hbox.add_child(view_opt)

	_wire_btn = Button.new()
	_wire_btn.text = "Wireframe"
	_wire_btn.toggle_mode = true
	_wire_btn.toggled.connect(func(on): wireframe_toggled.emit(on))
	hbox.add_child(_wire_btn)

	var sens_lbl := Label.new()
	sens_lbl.text = "Sens:"
	sens_lbl.add_theme_font_size_override("font_size", 12)
	hbox.add_child(sens_lbl)

	var sens_slider := HSlider.new()
	sens_slider.min_value = 0.0008
	sens_slider.max_value = 0.008
	sens_slider.step = 0.0002
	sens_slider.value = 0.0028
	sens_slider.custom_minimum_size = Vector2(72, 20)
	sens_slider.value_changed.connect(func(v): sensitivity_changed.emit(v))
	hbox.add_child(sens_slider)

	for p in [["Overview", "overview"], ["Square", "plaza"], ["Farms", "meadow"], ["River", "river"]]:
		var b := Button.new()
		b.text = p[0]
		var pname: String = p[1]
		b.pressed.connect(func(): preset_requested.emit(pname))
		hbox.add_child(b)

	var spacer := Control.new()
	spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hbox.add_child(spacer)

	_day_label = Label.new()
	_day_label.text = "Day 1 · 08:30"
	_day_label.add_theme_font_size_override("font_size", 12)
	hbox.add_child(_day_label)

	_fps_label = Label.new()
	_fps_label.text = "0 FPS"
	_fps_label.add_theme_font_size_override("font_size", 12)
	_fps_label.add_theme_color_override("font_color", Color(0.55, 0.92, 0.62))
	hbox.add_child(_fps_label)

	# --- Resizable Left & Right Docks around transparent center viewport ---
	var outer := HSplitContainer.new()
	outer.set_anchors_preset(Control.PRESET_FULL_RECT)
	outer.offset_top = 42
	outer.offset_bottom = -26
	outer.split_offset = 200
	outer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(outer)

	var left_panel := _make_dock_panel()
	left_panel.custom_minimum_size = Vector2(175, 0)
	outer.add_child(left_panel)

	var left_vb := VBoxContainer.new()
	left_panel.add_child(left_vb)
	var lt := Label.new(); lt.text = "Hierarchy & Tools"; lt.add_theme_font_size_override("font_size", 13)
	left_vb.add_child(lt)
	_hierarchy = ItemList.new()
	_hierarchy.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_hierarchy.item_selected.connect(func(i):
		if i >= 0 and i < _hierarchy_ids.size():
			entity_selected.emit(_hierarchy_ids[i])
	)
	left_vb.add_child(_hierarchy)

	var tools_hb := GridContainer.new()
	tools_hb.columns = 2
	left_vb.add_child(tools_hb)
	for cmd_pair in [
		["Chem Probe", "chem_probe"],
		["DEM Probe", "dem_probe"],
		["Chrono On", "chrono_on"],
		["Chrono Off", "chrono_off"],
		["DEM On", "dem_on"],
		["SPH On", "sph_on"],
		["Dig Center", "dig 44 50 0.8"],
		["Paint Sand", "paint 44 50 sand"],
		["Pour Water", "pour 44 50 0.5"],
		["Spawn Barrel", "spawn_entity kind=barrel x=536 z=608"],
	]:
		var bt := Button.new()
		bt.text = cmd_pair[0]
		var c: String = cmd_pair[1]
		bt.pressed.connect(func(): command_submitted.emit(c))
		tools_hb.add_child(bt)

	var inner := HSplitContainer.new()
	inner.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	inner.split_offset = 735
	inner.mouse_filter = Control.MOUSE_FILTER_IGNORE
	outer.add_child(inner)

	var center_pass := Control.new()
	center_pass.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center_pass.mouse_filter = Control.MOUSE_FILTER_IGNORE
	inner.add_child(center_pass)

	# Compact non-blocking 3D axis compass in top-right of center viewport
	_compass_ctrl = Control.new()
	_compass_ctrl.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_compass_ctrl.offset_left = -74
	_compass_ctrl.offset_top = 12
	_compass_ctrl.offset_right = -12
	_compass_ctrl.offset_bottom = 74
	_compass_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_compass_ctrl.draw.connect(_draw_compass)
	center_pass.add_child(_compass_ctrl)

	var right_panel := _make_dock_panel()
	right_panel.custom_minimum_size = Vector2(315, 0)
	inner.add_child(right_panel)

	var tabs := TabContainer.new()
	tabs.name = "RightTabs"
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	tabs.add_theme_font_size_override("font_size", 11)
	right_panel.add_child(tabs)

	_inspector_text = _add_tab(tabs, "Inspect")
	_audit_text = _add_tab(tabs, "Physics")
	_events_text = _add_tab(tabs, "Events")

	var cmd_tab := VBoxContainer.new()
	cmd_tab.name = "AI/Cmd"
	tabs.add_child(cmd_tab)
	tabs.current_tab = 1
	_cmd_input = LineEdit.new()
	_cmd_input.placeholder_text = "paint / dig / pour / chem_probe / dem_probe / chrono_on"
	_cmd_input.text_submitted.connect(func(t):
		command_submitted.emit(t)
		_cmd_input.text = ""
	)
	cmd_tab.add_child(_cmd_input)
	var quick_solvers := HBoxContainer.new()
	cmd_tab.add_child(quick_solvers)
	for sp in [["Chem", "chem_probe"], ["DEM", "dem_probe"], ["Chrono+", "chrono_on"], ["Chrono-", "chrono_off"], ["SPH+", "sph_on"]]:
		var qb := Button.new()
		qb.text = sp[0]
		var qc: String = sp[1]
		qb.pressed.connect(func(): command_submitted.emit(qc))
		quick_solvers.add_child(qb)
	_cmd_output = RichTextLabel.new()
	_cmd_output.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_cmd_output.scroll_following = true
	cmd_tab.add_child(_cmd_output)

	# --- Bottom Status Bar ---
	var bot := PanelContainer.new()
	bot.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bot.custom_minimum_size = Vector2(0, 26)
	var bs := StyleBoxFlat.new()
	bs.bg_color = Color(0.07, 0.09, 0.12, 0.90)
	bs.content_margin_left = 10
	bs.content_margin_right = 10
	bot.add_theme_stylebox_override("panel", bs)
	root.add_child(bot)
	_status_label = Label.new()
	_status_label.text = "Ready · AI RPC: http://127.0.0.1:19420"
	_status_label.add_theme_font_size_override("font_size", 11)
	bot.add_child(_status_label)

func _make_dock_panel() -> PanelContainer:
	var pc := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.09, 0.11, 0.15, 0.86)
	sb.content_margin_left = 8
	sb.content_margin_right = 8
	sb.content_margin_top = 8
	sb.content_margin_bottom = 8
	pc.add_theme_stylebox_override("panel", sb)
	return pc

func _add_tab(tabs: TabContainer, tab_name: String) -> RichTextLabel:
	var rtl := RichTextLabel.new()
	rtl.name = tab_name
	rtl.bbcode_enabled = false
	rtl.scroll_following = false
	tabs.add_child(rtl)
	return rtl

func _draw_compass() -> void:
	var c := _compass_ctrl.size * 0.5
	var inv := _cam_quat.inverse()
	_compass_ctrl.draw_circle(c, 26.0, Color(0.08, 0.10, 0.14, 0.65))
	for pair in [[Vector3.RIGHT, Color("#eb5b5b"), "X"], [Vector3.UP, Color("#5ce075"), "Y"], [Vector3.BACK, Color("#5b9ef2"), "Z"]]:
		var v: Vector3 = inv * pair[0]
		var end := c + Vector2(v.x, -v.y) * 20.0
		_compass_ctrl.draw_line(c, end, pair[1], 2.0)
		_compass_ctrl.draw_circle(end, 3.0, pair[1])

func update_status(fps: int, day_d: Dictionary, tick: int, running: bool, ent_count: int, cam_q: Quaternion) -> void:
	_fps_label.text = "%d FPS" % fps
	_day_label.text = "Day %d · %02d:%02d · Tick %d · %s" % [
		int(day_d.get("day", 1)),
		int(day_d.get("hour", 8)),
		int(day_d.get("minute", 0)),
		tick,
		"Running" if running else "Paused"
	]
	_status_label.text = "Entities: %d · Authoritative Rust+Chrono+Cantera+Reaktoro · AI RPC: 127.0.0.1:19420" % ent_count
	_cam_quat = cam_q
	_compass_ctrl.queue_redraw()

func set_play_state(running: bool) -> void:
	_play_btn.set_pressed_no_signal(running)
	_play_btn.text = "Pause" if running else "Play"

func set_wireframe_state(on: bool) -> void:
	_wire_btn.set_pressed_no_signal(on)

func populate_hierarchy(items: Array[Dictionary]) -> void:
	_hierarchy.clear()
	_hierarchy_ids.clear()
	for it in items:
		var lbl := "%s [%s]" % [it["name"], it["type"]]
		_hierarchy.add_item(lbl)
		_hierarchy_ids.append(String(it["id"]))

func show_entity_detail(d: Dictionary) -> void:
	if not d.get("ok", false):
		_inspector_text.text = "No entity selected."
		return
	var p: Vector3 = d["position"]
	var lines := [
		"Name: %s" % str(d["name"]),
		"ID: %s | Type: %s" % [str(d["id"]), str(d["type"])],
		"Pos (m): %.2f, %.2f, %.2f" % [p.x, p.y, p.z],
		"Mass: %.2f kg | Height: %.2f m" % [float(d["mass_kg"]), float(d["org_height_m"])],
		"Job: %s | Activity: %s" % [str(d["job"]), str(d["activity"])],
		"Health: %.1f | Age: %.1f" % [float(d["health"]), float(d["age"])],
		"Env: water=%.2f T=%.1fC pH=%.2f pol=%.2f" % [float(d["env_water"]), float(d["env_temp_c"]), float(d["env_ph"]), float(d["env_pollution"])],
	]
	if d.has("bodily_raw") and not str(d["bodily_raw"]).is_empty():
		lines.append("\n--- Bodily ---\n" + str(d["bodily_raw"]).left(400))
	if d.has("emotions_raw") and not str(d["emotions_raw"]).is_empty():
		lines.append("\n--- Emotions ---\n" + str(d["emotions_raw"]).left(400))
	_inspector_text.text = "\n".join(lines)

func show_audit(a: Dictionary, scatter_counts: Dictionary, lod_counts: Dictionary) -> void:
	_audit_text.text = "\n".join([
		"Tick: %d (%.2f ms/tick, threaded=%s)" % [int(a["tick"]), float(a["last_tick_ms"]), str(a.get("sim_threaded", false))],
		"Entities: %d | Parcels: %d" % [int(a["entity_count"]), int(a["parcel_count"])],
		"Terrain: %d cells (%.1f m/cell)" % [int(a["terrain_cells"]), float(a["cell_size_m"])],
		"Total parcel mass: %.1f kg" % float(a["total_parcel_mass_kg"]),
		"Total water volume: %.1f m^3" % float(a["total_water_m3"]),
		"Total pollution: %.3f" % float(a["total_pollution"]),
		"Chemistry: %s" % str(a["chem_backend"]),
		"Chrono NSC: avail=%s active=%s" % [str(a["chrono_available"]), str(a["chrono_active"])],
		"DEM: avail=%s active=%s (%s)" % [str(a.get("dem_available", false)), str(a.get("dem_active", false)), str(a.get("dem_backend", "none"))],
		"FSI-SPH CUDA: avail=%s active=%s" % [str(a["sph_available"]), str(a["sph_active"])],
		"Foliage: grass=%d wheat=%d flowers=%d" % [int(scatter_counts.get("grass", 0)), int(scatter_counts.get("wheat", 0)), int(scatter_counts.get("wildflowers", 0))],
		"Rocks=%d Reeds=%d" % [int(scatter_counts.get("rocks", 0)), int(scatter_counts.get("reeds", 0))],
		"LOD: tier0=%d bldg=%d trees=%d agents=%d" % [int(lod_counts.get("visible_tier0", 0)), int(lod_counts.get("buildings", 0)), int(lod_counts.get("trees", 0)), int(lod_counts.get("agents", 0))],
		"Events logged: %d" % int(a["event_count"]),
		"AI RPC: %s" % str(a["ai_bridge_url"]),
	])

func show_events(evs: Array) -> void:
	var lines := PackedStringArray()
	for ev in evs:
		lines.append("#%d [t%d] %s (cause=%d): %s" % [int(ev["id"]), int(ev["tick"]), str(ev["kind"]), int(ev["cause_id"]), str(ev["text"])])
	_events_text.text = "\n".join(lines)

func append_cmd_output(cmd: String, res: Dictionary) -> void:
	var msg := str(res.get("output", "")) if res.get("ok", false) else ("ERR: " + str(res.get("error", "")))
	_cmd_output.text += "> %s\n%s\n\n" % [cmd, msg]
