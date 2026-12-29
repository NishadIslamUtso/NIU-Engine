@tool
extends Control
class_name NiuBottomDock

# Complete 11-tab NIU Studio Bottom Panel living natively inside the original Godot 4.4.1 Editor.
# Deliberately inherits Godot 4.4.1's native crisp Editor theme (zero custom CSS overrides)
# and covers EVERY workspace from the previous NIU Engine frontend inside one single app!

signal tool_changed(tool_id: String, param: String, radius: int, strength: float)
signal cmd_requested(cmd: String)
signal solver_toggle(key: String)
signal env_changed(key: String, val: float)
signal tod_changed(frac: float)
signal quality_changed(q: String)
signal audio_changed(m: float, w: float, r: float, muted: bool)
signal rig_selected(id: String)
signal rig_preview(clip: String, spd: float, paused: bool)
signal rig_seek(t_norm: float)
signal rig_clear_preview()
signal inspect_skeleton_requested(id: String)
signal focus_rig_requested(id: String)
signal npc_selected(id: String)
signal ai_bridge_toggled(enabled: bool)
signal open_godot_settings(which: String)

const PAINT_MATS := ["grass", "dirt", "mud", "sand", "stone", "path", "farmland", "clay"]
const PREFABS := [
	"house_1", "house_2", "cottage", "hut", "barn", "inn", "smithy", "mill", "market_stall_1",
	"barrel", "crate", "bench", "cart", "well", "fence", "boat", "barge", "sailboat",
	"human", "cow", "horse", "dog", "sheep", "deer", "wolf", "fox", "fish", "tree_oak", "tree_pine", "bush",
]

var _tabs: TabContainer
var _active_tool := "select"
var _tool_param := "grass"
var _brush_radius := 1
var _brush_strength := 0.8
var _tool_btns: Dictionary = {}
var _tool_opt: OptionButton

var _world_stats: Label
var _solver_lbls: Dictionary = {}
var _solver_btns: Dictionary = {}
var _solver_states: Dictionary = {"chrono": false, "dem": false, "sph": false}

var _rig_items: Array[Dictionary] = []
var _rig_opt: OptionButton
var _rig_clip_opt: OptionButton
var _rig_cat_opt: OptionButton
var _rig_all_clips: Array[String] = []
var _rig_info: Label
var _rig_bones: ItemList
var _selected_rig_id := ""

var _npc_items: Array[Dictionary] = []
var _npc_opt: OptionButton
var _npc_sel_lbl: Label
var _npc_emo: RichTextLabel
var _npc_bod: RichTextLabel
var _npc_reg: RichTextLabel
var _med_list: ItemList
var _species_list: ItemList
var _mats_list: ItemList
var _recipes_list: ItemList
var _events_txt: RichTextLabel
var _console_out: RichTextLabel
var _plugins_list: ItemList
var _selected_ent_id := ""
var _last_cell := Vector2i(44, 50)
var _ai_btn: Button

func _init() -> void:
	name = "NIU Studio"
	custom_minimum_size = Vector2(0, 235)
	_build_ui()

func _make_tab(title: String) -> HBoxContainer:
	var hb := HBoxContainer.new()
	hb.name = title
	hb.add_theme_constant_override("separation", 10)
	_tabs.add_child(hb)
	return hb

func _slider(parent: Control, lbl_txt: String, mn: float, mx: float, step: float, val: float, fmt: String, on_val: Callable) -> HSlider:
	var r := HBoxContainer.new()
	var l := Label.new(); l.text = lbl_txt; l.custom_minimum_size = Vector2(88, 0); r.add_child(l)
	var s := HSlider.new(); s.min_value = mn; s.max_value = mx; s.step = step; s.value = val; s.size_flags_horizontal = Control.SIZE_EXPAND_FILL; r.add_child(s)
	var vl := Label.new(); vl.text = fmt % val; vl.custom_minimum_size = Vector2(46, 0); vl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT; r.add_child(vl)
	s.value_changed.connect(func(v: float): vl.text = fmt % v; on_val.call(v))
	parent.add_child(r)
	return s

func _build_ui() -> void:
	_tabs = TabContainer.new()
	_tabs.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(_tabs)

	# 1. World & Terrain
	var t1 := _make_tab("World & Terrain")
	var b_box := VBoxContainer.new(); b_box.custom_minimum_size = Vector2(360, 0); t1.add_child(b_box)
	var grid := GridContainer.new(); grid.columns = 5; b_box.add_child(grid)
	for pair in [["Select", "select"], ["Paint", "paint"], ["Raise", "raise"], ["Dig", "dig"], ["Smooth", "smooth"], ["Flatten", "flatten"], ["Water", "water"], ["Terrace", "terrace"], ["Spawn", "spawn"]]:
		var btn := Button.new(); btn.text = pair[0]; btn.toggle_mode = true
		var tid: String = pair[1]
		btn.pressed.connect(func(): _select_tool(tid))
		_tool_btns[tid] = btn; grid.add_child(btn)
	_tool_opt = OptionButton.new()
	_tool_opt.item_selected.connect(func(i: int): _tool_param = _tool_opt.get_item_text(i); _emit_tool())
	b_box.add_child(_tool_opt)
	_slider(b_box, "Brush Radius", 1, 5, 1, 1, "%d cells", func(v): _brush_radius = int(v); _emit_tool())
	_slider(b_box, "Strength", 0.2, 3.0, 0.2, 0.8, "%.1f m", func(v): _brush_strength = v; _emit_tool())

	var w_right := VBoxContainer.new(); w_right.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t1.add_child(w_right)
	_world_stats = Label.new(); _world_stats.text = "World loading..."; _world_stats.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; w_right.add_child(_world_stats)
	var climate_row := HBoxContainer.new(); w_right.add_child(climate_row)
	for pr in [["Morning", "t:0.35"], ["Noon", "t:0.50"], ["Golden Hr", "t:0.72"], ["Night", "t:0.05"], ["Rain", "climate rain"], ["Drought", "climate dry"], ["Erode", "erode_hydraulic 4"]]:
		var cb := Button.new(); cb.text = pr[0]
		var code: String = pr[1]
		cb.pressed.connect(func(): if code.begins_with("t:"): tod_changed.emit(float(code.substr(2))) else: cmd_requested.emit(code))
		climate_row.add_child(cb)
	var item_row := HBoxContainer.new(); w_right.add_child(item_row)
	var sc_btn := Button.new(); sc_btn.text = "Scoop Terrain -> Item"
	sc_btn.pressed.connect(func():
		var aid := _get_actor_id()
		if not aid.is_empty(): cmd_requested.emit("scoop_terrain %s %d %d 0.35" % [aid, _last_cell.x, _last_cell.y])
	)
	item_row.add_child(sc_btn)
	var pl_btn := Button.new(); pl_btn.text = "Place Terrain Item"
	pl_btn.pressed.connect(func():
		var aid := _get_actor_id()
		var mat := _tool_param if _active_tool == "paint" else "sand"
		if not aid.is_empty(): cmd_requested.emit("place_terrain %s %d %d %s 0.25" % [aid, _last_cell.x, _last_cell.y, mat])
	)
	item_row.add_child(pl_btn)

	# 2. Physics & CUDA
	var t2 := _make_tab("Physics & CUDA")
	var pg := GridContainer.new(); pg.columns = 4; pg.size_flags_horizontal = Control.SIZE_EXPAND_FILL; pg.add_theme_constant_override("h_separation", 12); t2.add_child(pg)
	for spec in [
		["chem", "Cantera 3.2 + Reaktoro 2.13", false, true],
		["chrono", "Project Chrono NSC Rigid", true, false],
		["dem", "CUDA sm_86 GPU DEM", true, true],
		["sph", "FSI-SPH CUDA (Safe 0.72m)", true, false],
	]:
		var key: String = spec[0]
		var nlbl := Label.new(); nlbl.text = spec[1]; pg.add_child(nlbl)
		var slbl := Label.new(); slbl.text = "Ready"; _solver_lbls[key] = slbl; pg.add_child(slbl)
		if spec[3]:
			var pb := Button.new(); pb.text = "Probe"; var pcmd := key + "_probe"
			pb.pressed.connect(func(): cmd_requested.emit(pcmd)); pg.add_child(pb)
		else:
			pg.add_child(Control.new())
		if spec[2]:
			var tb := Button.new(); tb.text = "Turn On"
			tb.pressed.connect(func(): solver_toggle.emit(key)); _solver_btns[key] = tb; pg.add_child(tb)
		else:
			pg.add_child(Control.new())

	# 3. Skeletons & Animate
	var t3 := _make_tab("Skeletons & Animate")
	var sl := VBoxContainer.new(); sl.custom_minimum_size = Vector2(360, 0); t3.add_child(sl)
	_rig_opt = OptionButton.new()
	_rig_opt.item_selected.connect(func(i: int):
		if i >= 0 and i < _rig_items.size():
			_selected_rig_id = String(_rig_items[i]["id"])
			rig_selected.emit(_selected_rig_id)
	)
	sl.add_child(_rig_opt)
	_rig_info = Label.new(); _rig_info.text = "Pick a rigged human (45 UAL clips) or animal (12-13 clips)."; sl.add_child(_rig_info)
	var clip_row := HBoxContainer.new(); sl.add_child(clip_row)
	_rig_cat_opt = OptionButton.new(); _rig_cat_opt.custom_minimum_size = Vector2(115, 0)
	for cat in ["All", "Locomotion", "Work & Social", "Combat", "Sit & Crouch"]: _rig_cat_opt.add_item(cat)
	_rig_cat_opt.item_selected.connect(func(_i: int): _apply_rig_clip_filter())
	clip_row.add_child(_rig_cat_opt)
	_rig_clip_opt = OptionButton.new(); _rig_clip_opt.size_flags_horizontal = Control.SIZE_EXPAND_FILL; clip_row.add_child(_rig_clip_opt)
	var sbtn := HBoxContainer.new(); sl.add_child(sbtn)
	var p1 := Button.new(); p1.text = "Preview"; p1.pressed.connect(func(): if _rig_clip_opt.selected >= 0: rig_preview.emit(_rig_clip_opt.get_item_text(_rig_clip_opt.selected), 1.0, false)); sbtn.add_child(p1)
	var p2 := Button.new(); p2.text = "Pause"; p2.pressed.connect(func(): if _rig_clip_opt.selected >= 0: rig_preview.emit(_rig_clip_opt.get_item_text(_rig_clip_opt.selected), 1.0, true)); sbtn.add_child(p2)
	var p3 := Button.new(); p3.text = "Auto AI"; p3.pressed.connect(func(): rig_clear_preview.emit()); sbtn.add_child(p3)
	var p4 := Button.new(); p4.text = "Inspect"; p4.pressed.connect(func(): if not _selected_rig_id.is_empty(): inspect_skeleton_requested.emit(_selected_rig_id)); sbtn.add_child(p4)
	var p5 := Button.new(); p5.text = "Focus"; p5.pressed.connect(func(): if not _selected_rig_id.is_empty(): focus_rig_requested.emit(_selected_rig_id)); sbtn.add_child(p5)
	_slider(sl, "Speed", 0.1, 2.5, 0.05, 1.0, "%.2fx", func(v): if _rig_clip_opt.selected >= 0: rig_preview.emit(_rig_clip_opt.get_item_text(_rig_clip_opt.selected), v, false))
	_slider(sl, "Scrub", 0.0, 1.0, 0.01, 0.0, "%.2f", func(v): rig_seek.emit(v))
	_rig_bones = ItemList.new(); _rig_bones.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t3.add_child(_rig_bones)

	# 4. NPC Mind & Emotions
	var t4 := _make_tab("NPC Mind & Emotions")
	var nl := VBoxContainer.new(); nl.custom_minimum_size = Vector2(310, 0); t4.add_child(nl)
	_npc_opt = OptionButton.new()
	_npc_opt.item_selected.connect(func(i: int):
		if i >= 0 and i < _npc_items.size():
			_selected_ent_id = String(_npc_items[i]["id"])
			npc_selected.emit(_selected_ent_id)
	)
	nl.add_child(_npc_opt)
	_npc_sel_lbl = Label.new(); _npc_sel_lbl.text = "Pick an NPC above or click in 3D."; _npc_sel_lbl.clip_text = true; nl.add_child(_npc_sel_lbl)
	var nb := HBoxContainer.new(); nl.add_child(nb)
	for pr in [["Heal", "heal"], ["Feed", "feed"], ["Give Goods", "give"], ["Focus", "focus"]]:
		var b := Button.new(); b.text = pr[0]
		var act: String = pr[1]
		b.pressed.connect(func():
			var aid := _get_actor_id()
			if aid.is_empty(): return
			if act == "focus": focus_rig_requested.emit(aid)
			elif act == "give": cmd_requested.emit("give %s goods 5" % aid)
			else: cmd_requested.emit("%s %s 30" % [act, aid])
		)
		nb.add_child(b)
	var r_in := LineEdit.new(); r_in.placeholder_text = "Rule: curfew:22:06 | no_hit"
	r_in.text_submitted.connect(func(tx: String): if not tx.strip_edges().is_empty(): cmd_requested.emit("rule add " + tx.strip_edges()); r_in.text = "")
	nl.add_child(r_in)
	var dr_in := LineEdit.new(); dr_in.placeholder_text = "Display rule: secrecy | rumor"
	dr_in.text_submitted.connect(func(tx: String): if not tx.strip_edges().is_empty(): cmd_requested.emit("display_rule add " + tx.strip_edges()); dr_in.text = "")
	nl.add_child(dr_in)
	_npc_emo = RichTextLabel.new(); _npc_emo.size_flags_horizontal = Control.SIZE_EXPAND_FILL; _npc_emo.text = "Emotions (select an agent)"; t4.add_child(_npc_emo)
	_npc_reg = RichTextLabel.new(); _npc_reg.size_flags_horizontal = Control.SIZE_EXPAND_FILL; _npc_reg.text = "Regulation & Display Rules"; t4.add_child(_npc_reg)

	# 5. Bodily & Medical
	var t5 := _make_tab("Bodily & Medical")
	_npc_bod = RichTextLabel.new(); _npc_bod.size_flags_horizontal = Control.SIZE_EXPAND_FILL; _npc_bod.text = "Bodily coupling state (select an agent)"; t5.add_child(_npc_bod)
	var m_mid := VBoxContainer.new(); m_mid.custom_minimum_size = Vector2(220, 0); t5.add_child(m_mid)
	var tr_b := Button.new(); tr_b.text = "Treat Selected"
	tr_b.pressed.connect(func(): var aid := _get_actor_id(); if not aid.is_empty(): cmd_requested.emit("heal %s 40" % aid))
	m_mid.add_child(tr_b)
	var inf_b := Button.new(); inf_b.text = "Infect Selected"
	inf_b.pressed.connect(func():
		var aid := _get_actor_id()
		if aid.is_empty(): return
		var sel := _med_list.get_selected_items()
		var dis := _med_list.get_item_text(sel[0]).split(" ")[0].to_lower() if not sel.is_empty() else "fever"
		cmd_requested.emit("contagion infect %s %s 0.4" % [aid, dis])
	)
	m_mid.add_child(inf_b)
	for pr in [["Contagion Stats", "contagion stats"], ["Contagion List", "contagion list"], ["Anatomy Help", "help"]]:
		var b := Button.new(); b.text = pr[0]; var c: String = pr[1]
		b.pressed.connect(func():
			if c == "contagion list":
				var aid := _get_actor_id()
				if not aid.is_empty(): cmd_requested.emit("contagion list " + aid)
			else:
				cmd_requested.emit(c)
		)
		m_mid.add_child(b)
	_med_list = ItemList.new(); _med_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t5.add_child(_med_list)

	# 6. Species & Ecology
	var t6 := _make_tab("Species & Ecology")
	_species_list = ItemList.new(); _species_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t6.add_child(_species_list)
	var sp_r := VBoxContainer.new(); sp_r.custom_minimum_size = Vector2(220, 0); t6.add_child(sp_r)
	var sp_l := Label.new(); sp_l.text = "28 DEB-audited species loaded.\nArm Spawn tool to place animals/flora in 3D."; sp_l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; sp_r.add_child(sp_l)
	for sk in ["cow", "horse", "sheep", "dog", "deer", "wolf", "fish", "tree_oak"]:
		var b := Button.new(); b.text = "Arm Spawn: " + sk
		var k: String = sk; b.pressed.connect(func(): _arm_spawn(k)); sp_r.add_child(b)

	# 7. Materials & Chem Lab
	var t7 := _make_tab("Materials & Chem Lab")
	_mats_list = ItemList.new(); _mats_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t7.add_child(_mats_list)
	_recipes_list = ItemList.new(); _recipes_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t7.add_child(_recipes_list)
	var ch_r := VBoxContainer.new(); ch_r.custom_minimum_size = Vector2(220, 0); t7.add_child(ch_r)
	var cr := Button.new(); cr.text = "Craft Selected Recipe"
	cr.pressed.connect(func():
		var aid := _get_actor_id()
		if aid.is_empty(): return
		var sel := _recipes_list.get_selected_items()
		var rname := _recipes_list.get_item_text(sel[0]).split(" ")[0] if not sel.is_empty() else "feast"
		cmd_requested.emit("craft %s %s" % [aid, rname])
	)
	ch_r.add_child(cr)
	var cp := Button.new(); cp.text = "Run Cantera+Reaktoro Probe"; cp.pressed.connect(func(): cmd_requested.emit("chem_probe")); ch_r.add_child(cp)
	var dp := Button.new(); dp.text = "Run CUDA sm_86 DEM Probe"; dp.pressed.connect(func(): cmd_requested.emit("dem_probe")); ch_r.add_child(dp)

	# 8. Assets & Prefabs
	var t8 := _make_tab("Assets & Prefabs")
	var pf_scroll := ScrollContainer.new(); pf_scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t8.add_child(pf_scroll)
	var pf_grid := GridContainer.new(); pf_grid.columns = 6; pf_scroll.add_child(pf_grid)
	for k in PREFABS:
		var b := Button.new(); b.text = k
		var kk: String = k; b.pressed.connect(func(): _arm_spawn(kk)); pf_grid.add_child(b)

	# 9. Env, Shaders & Audio
	var t9 := _make_tab("Env, Shaders & Audio")
	var el := VBoxContainer.new(); el.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t9.add_child(el)
	_slider(el, "Time of Day", 0.0, 0.99, 0.01, 0.35, "%.2f", func(v): tod_changed.emit(v))
	_slider(el, "Sun Power", 0.3, 2.0, 0.05, 1.0, "%.2f", func(v): env_changed.emit("sun", v))
	_slider(el, "Exposure", 0.5, 1.6, 0.02, 0.96, "%.2f", func(v): env_changed.emit("exposure", v))
	_slider(el, "Saturation", 0.6, 1.5, 0.02, 1.08, "%.2f", func(v): env_changed.emit("saturation", v))
	_slider(el, "Fog", 0.0, 0.0025, 0.0001, 0.00055, "%.4f", func(v): env_changed.emit("fog", v))
	var er := VBoxContainer.new(); er.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t9.add_child(er)
	var qrow := HBoxContainer.new(); er.add_child(qrow)
	for qm in ["high", "balanced", "performance"]:
		var qb := Button.new(); qb.text = qm.capitalize(); var qk: String = qm
		qb.pressed.connect(func(): quality_changed.emit(qk)); qrow.add_child(qb)
	var ssao := CheckBox.new(); ssao.text = "SSAO"; ssao.button_pressed = true; ssao.toggled.connect(func(on): env_changed.emit("ssao", 1.0 if on else 0.0)); er.add_child(ssao)
	var glow := CheckBox.new(); glow.text = "Glow / Bloom"; glow.button_pressed = true; glow.toggled.connect(func(on): env_changed.emit("glow", 1.0 if on else 0.0)); er.add_child(glow)
	var am := [0.55, 0.45, 0.60, false]
	_slider(er, "Master Vol", 0.0, 1.0, 0.02, 0.55, "%.2f", func(v): am[0] = v; audio_changed.emit(am[0], am[1], am[2], am[3]))
	_slider(er, "Wind Vol", 0.0, 1.0, 0.02, 0.45, "%.2f", func(v): am[1] = v; audio_changed.emit(am[0], am[1], am[2], am[3]))
	_slider(er, "Water Vol", 0.0, 1.0, 0.02, 0.60, "%.2f", func(v): am[2] = v; audio_changed.emit(am[0], am[1], am[2], am[3]))
	var mu := CheckBox.new(); mu.text = "Mute Audio"; mu.toggled.connect(func(on): am[3] = on; audio_changed.emit(am[0], am[1], am[2], am[3])); er.add_child(mu)

	# 10. Scripts, Logic & Plugins
	var t10 := _make_tab("Scripts & Plugins")
	var sc_box := VBoxContainer.new(); sc_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t10.add_child(sc_box)
	var sc_edit := TextEdit.new(); sc_edit.placeholder_text = "# Core command script (one command per line)\nstats\nchem_probe"; sc_edit.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var sc_presets := HBoxContainer.new(); sc_box.add_child(sc_presets)
	for pr in [
		["Village Census", "stats\ncontagion stats"],
		["Chem Stress", "chem_probe\ndem_probe"],
		["Hydraulic Erosion", "erode_hydraulic 6\nstats"],
	]:
		var pb := Button.new(); pb.text = pr[0]; var body: String = pr[1]
		pb.pressed.connect(func(): sc_edit_put(sc_edit, body)); sc_presets.add_child(pb)
	sc_box.add_child(sc_edit)
	var sc_run := Button.new(); sc_run.text = "Run Script Lines"
	sc_run.pressed.connect(func():
		for ln in sc_edit.text.split("\n"):
			var cl := ln.strip_edges()
			if not cl.is_empty() and not cl.begins_with("#"):
				cmd_requested.emit(cl)
	)
	sc_box.add_child(sc_run)
	var pl_col := VBoxContainer.new(); pl_col.custom_minimum_size = Vector2(210, 0); t10.add_child(pl_col)
	_plugins_list = ItemList.new(); _plugins_list.size_flags_vertical = Control.SIZE_EXPAND_FILL; pl_col.add_child(_plugins_list)
	var pl_rel := Button.new(); pl_rel.text = "Reload Plugins"; pl_rel.pressed.connect(_scan_plugins); pl_col.add_child(pl_rel)
	_scan_plugins()
	_events_txt = RichTextLabel.new(); _events_txt.bbcode_enabled = true; _events_txt.size_flags_horizontal = Control.SIZE_EXPAND_FILL; _events_txt.scroll_following = true; t10.add_child(_events_txt)

	# 11. AI Bridge & Console + Native Godot Settings
	var t11 := _make_tab("AI Bridge & Console")
	var cl_box := VBoxContainer.new(); cl_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL; t11.add_child(cl_box)
	var cmd_in := LineEdit.new(); cmd_in.placeholder_text = "stats | help | paint | dig | chem_probe | dem_probe | sph_on"
	cmd_in.text_submitted.connect(func(tx: String): if not tx.strip_edges().is_empty(): cmd_requested.emit(tx); cmd_in.text = "")
	cl_box.add_child(cmd_in)
	var chips := HBoxContainer.new(); cl_box.add_child(chips)
	for c in ["help", "stats", "chem_probe", "dem_probe"]:
		var cb := Button.new(); cb.text = c; var cc: String = c; cb.pressed.connect(func(): cmd_requested.emit(cc)); chips.add_child(cb)
	_ai_btn = Button.new(); _ai_btn.text = "Start AI Bridge (:19420)"; _ai_btn.toggle_mode = true
	_ai_btn.toggled.connect(func(on: bool):
		_ai_btn.text = "AI Bridge Active (:19420)" if on else "Start AI Bridge (:19420)"
		ai_bridge_toggled.emit(on)
	)
	chips.add_child(_ai_btn)
	var s_proj := Button.new(); s_proj.text = "Godot Project Settings"; s_proj.pressed.connect(func(): open_godot_settings.emit("project")); chips.add_child(s_proj)
	var s_edit := Button.new(); s_edit.text = "Godot Editor Settings"; s_edit.pressed.connect(func(): open_godot_settings.emit("editor")); chips.add_child(s_edit)
	_console_out = RichTextLabel.new(); _console_out.size_flags_vertical = Control.SIZE_EXPAND_FILL; _console_out.scroll_following = true; cl_box.add_child(_console_out)

	_select_tool("select")

func _select_tool(tid: String) -> void:
	_active_tool = tid
	for k in _tool_btns.keys():
		(_tool_btns[k] as Button).set_pressed_no_signal(k == tid)
	_tool_opt.clear()
	if tid == "paint":
		_tool_opt.visible = true
		for m in PAINT_MATS: _tool_opt.add_item(m)
		_tool_opt.selected = 0; _tool_param = PAINT_MATS[0]
	elif tid == "spawn":
		_tool_opt.visible = true
		for k in PREFABS: _tool_opt.add_item(k)
		_tool_opt.selected = 0; _tool_param = PREFABS[0]
	else:
		_tool_opt.visible = false
	_emit_tool()

func _arm_spawn(kind: String) -> void:
	_tabs.current_tab = 0
	_select_tool("spawn")
	for i in range(_tool_opt.item_count):
		if _tool_opt.get_item_text(i) == kind:
			_tool_opt.selected = i; _tool_param = kind; break
	_emit_tool()

func _emit_tool() -> void:
	tool_changed.emit(_active_tool, _tool_param, _brush_radius, _brush_strength)

func get_solver_active(k: String) -> bool:
	return bool(_solver_states.get(k, false))

func update_audit(a: Dictionary) -> void:
	if a.is_empty(): return
	_solver_states["chrono"] = bool(a.get("chrono_active", false))
	_solver_states["dem"] = bool(a.get("dem_active", false))
	_solver_states["sph"] = bool(a.get("sph_active", false))
	(_solver_lbls["chem"] as Label).text = "Active (native C++)"
	(_solver_lbls["chrono"] as Label).text = ("Coupled · %.1f ms" % float(a.get("chrono_last_ms", 0.0))) if _solver_states["chrono"] else "Ready"
	(_solver_btns["chrono"] as Button).text = "Turn Off" if _solver_states["chrono"] else "Turn On"
	var dbk := str(a.get("dem_backend", "auto"))
	(_solver_lbls["dem"] as Label).text = ("Active · %s (%.1f ms)" % [dbk, float(a.get("dem_last_ms", 0.0))]) if _solver_states["dem"] else ("Ready · " + dbk)
	(_solver_btns["dem"] as Button).text = "Turn Off" if _solver_states["dem"] else "Turn On"
	(_solver_lbls["sph"] as Label).text = ("CUDA Active · %.1f ms" % float(a.get("sph_last_ms", 0.0))) if _solver_states["sph"] else "Ready (Safe 0.72m)"
	(_solver_btns["sph"] as Button).text = "Turn Off" if _solver_states["sph"] else "Turn On"
	var sc: Dictionary = a.get("scatter_counts", {})
	var lc: Dictionary = a.get("lod_counts", {})
	_world_stats.text = "Tick %d (%.1f ms) · %d entities · %d parcels · %d cells\nWater %.0f m³ · Mass %.0f kg · Grass %d · Wheat %d\nLOD B:%d T:%d NPC:%d · Events %d" % [
		int(a.get("tick", 0)), float(a.get("last_tick_ms", 0.0)), int(a.get("entity_count", 0)),
		int(a.get("parcel_count", 0)), int(a.get("terrain_cells", 0)), float(a.get("total_water_m3", 0.0)),
		float(a.get("total_parcel_mass_kg", 0.0)), int(sc.get("grass", 0)), int(sc.get("wheat", 0)),
		int(lc.get("buildings", 0)), int(lc.get("trees", 0)), int(lc.get("agents", 0)), int(a.get("event_count", 0))
	]

func populate_registries(json_str: String) -> void:
	var parsed = JSON.parse_string(json_str)
	if typeof(parsed) != TYPE_DICTIONARY: return
	_fill_list(_mats_list, parsed.get("materials", []), "materials")
	_fill_list(_species_list, parsed.get("species", []), "species")
	_fill_list(_recipes_list, parsed.get("recipes", []), "recipes")
	_fill_list(_med_list, parsed.get("disorders", []), "disorders")

func _fill_list(lst: ItemList, raw, wrap_key: String) -> void:
	lst.clear()
	if typeof(raw) == TYPE_DICTIONARY and raw.has(wrap_key): raw = raw[wrap_key]
	if typeof(raw) != TYPE_ARRAY: return
	for it in raw:
		lst.add_item(str(it.get("name", it.get("id", "item"))) if typeof(it) == TYPE_DICTIONARY else str(it))

func populate_rig_list(items: Array[Dictionary]) -> void:
	_rig_items = items
	_rig_opt.clear()
	for it in items:
		_rig_opt.add_item("[%s] %s (%d clips)" % [str(it["type"]).substr(0, 1).to_upper(), str(it["name"]), int(it["clips"])])

func populate_npc_list(items: Array[Dictionary]) -> void:
	_npc_items.clear()
	_npc_opt.clear()
	for it in items:
		if str(it.get("type", "")) == "human":
			_npc_items.append(it)
			_npc_opt.add_item(str(it.get("name", "NPC")))
	if not _npc_items.is_empty() and _selected_ent_id.is_empty():
		_selected_ent_id = String(_npc_items[0]["id"])

func set_last_cell(cell: Vector2i) -> void:
	_last_cell = cell

func _get_actor_id() -> String:
	if not _selected_ent_id.is_empty():
		return _selected_ent_id
	if not _npc_items.is_empty():
		return String(_npc_items[0]["id"])
	return ""

func sc_edit_put(ed: TextEdit, txt: String) -> void:
	if ed != null:
		ed.text = txt

func _scan_plugins() -> void:
	if _plugins_list == null:
		return
	_plugins_list.clear()
	var root_path := ProjectSettings.globalize_path("res://../plugins")
	var da := DirAccess.open(root_path)
	if da == null:
		_plugins_list.add_item("(plugins/ dir missing)")
		return
	da.list_dir_begin()
	var nm := da.get_next()
	while not nm.is_empty():
		if da.current_is_dir() and not nm.begins_with("."):
			var kind := "pack"
			var mpath := root_path.path_join(nm).path_join("plugin.json")
			if FileAccess.file_exists(mpath):
				var f := FileAccess.open(mpath, FileAccess.READ)
				if f:
					var parsed = JSON.parse_string(f.get_as_text())
					f.close()
					if typeof(parsed) == TYPE_DICTIONARY:
						kind = str(parsed.get("kind", parsed.get("type", "pack")))
			_plugins_list.add_item("%s (%s)" % [nm, kind])
		nm = da.get_next()
	da.list_dir_end()
	if _plugins_list.item_count == 0:
		_plugins_list.add_item("(no plugins found)")

func _apply_rig_clip_filter() -> void:
	_rig_clip_opt.clear()
	var cat := _rig_cat_opt.get_item_text(_rig_cat_opt.selected) if _rig_cat_opt != null and _rig_cat_opt.selected >= 0 else "All"
	for c in _rig_all_clips:
		var cl := c.to_lower()
		var keep := true
		match cat:
			"Locomotion": keep = cl.contains("walk") or cl.contains("jog") or cl.contains("sprint") or cl.contains("run") or cl.contains("swim") or cl.contains("jump") or cl.contains("push") or cl.contains("gallop") or cl.contains("roll")
			"Work & Social": keep = cl.contains("idle") or cl.contains("talk") or cl.contains("interact") or cl.contains("fix") or cl.contains("pickup") or cl.contains("work") or cl.contains("cook") or cl.contains("farm") or cl.contains("build") or cl.contains("dance") or cl.contains("eat") or cl.contains("cut")
			"Combat": keep = cl.contains("sword") or cl.contains("punch") or cl.contains("pistol") or cl.contains("hit") or cl.contains("death") or cl.contains("fight") or cl.contains("attack") or cl.contains("spell")
			"Sit & Crouch": keep = cl.contains("sit") or cl.contains("crouch") or cl.contains("sleep") or cl.contains("driv")
		if keep:
			_rig_clip_opt.add_item(c)

func show_rig_detail(info: Dictionary) -> void:
	_rig_all_clips.clear(); _rig_clip_opt.clear(); _rig_bones.clear()
	if not info.get("ok", false):
		_rig_info.text = str(info.get("error", "No rig")); return
	_selected_rig_id = str(info.get("id", ""))
	for c in info.get("clips", []): _rig_all_clips.append(str(c))
	_apply_rig_clip_filter()
	for i in range(_rig_clip_opt.item_count):
		if _rig_clip_opt.get_item_text(i) == str(info.get("current_clip", "")):
			_rig_clip_opt.selected = i; break
	for bn in info.get("bones", []): _rig_bones.add_item(str(bn))
	_rig_info.text = "%s · %d bones · %d clips" % [str(info["name"]), int(info["bone_count"]), _rig_all_clips.size()]

func show_entity_detail(d: Dictionary) -> void:
	if not d.get("ok", false): return
	_selected_ent_id = str(d.get("id", ""))
	_npc_sel_lbl.text = "%s (%s · %s)" % [str(d["name"]), str(d["job"]), str(d["activity"])]
	_npc_emo.text = str(d.get("emotions_raw", "—")).left(420)
	_npc_bod.text = str(d.get("bodily_raw", "—")).left(480)
	_npc_reg.text = str(d.get("regulation_raw", "—")).left(300)

func show_events(evs: Array) -> void:
	var lines := PackedStringArray()
	for ev in evs:
		lines.append("[color=#9ECAFF][t%d][/color] %s — %s" % [int(ev["tick"]), str(ev["kind"]), str(ev["text"])])
	_events_txt.text = "\n".join(lines)

func append_output(cmd: String, res: Dictionary) -> void:
	var msg := str(res.get("output", "")) if res.get("ok", false) else ("ERR: " + str(res.get("error", "")))
	_console_out.text += "> %s\n%s\n" % [cmd, msg]
