extends RefCounted
class_name StudioPanels

const NiuTheme := preload("res://scripts/NiuTheme.gd")

const PREFAB_CATALOG := [
	{"cat": "Buildings", "kind": "house_1", "label": "Timber House 1 (7.5 m)"},
	{"cat": "Buildings", "kind": "house_2", "label": "Timber House 2 (7.8 m)"},
	{"cat": "Buildings", "kind": "cottage", "label": "Village Cottage (6.4 m)"},
	{"cat": "Buildings", "kind": "hut", "label": "Rural Hut (5.0 m)"},
	{"cat": "Buildings", "kind": "barn", "label": "Barn / Stable (6.8 m)"},
	{"cat": "Buildings", "kind": "inn", "label": "Inn / Bakery (9.2 m)"},
	{"cat": "Buildings", "kind": "smithy", "label": "Smithy / Forge (7.0 m)"},
	{"cat": "Buildings", "kind": "mill", "label": "Windmill (12.5 m)"},
	{"cat": "Buildings", "kind": "market_stall_1", "label": "Market Stall (3.4 m)"},
	{"cat": "Props", "kind": "barrel", "label": "Wooden Barrel PBR (1.0 m)"},
	{"cat": "Props", "kind": "crate", "label": "Wooden Crate PBR (0.85 m)"},
	{"cat": "Props", "kind": "bench", "label": "Wooden Bench PBR (0.9 m)"},
	{"cat": "Props", "kind": "cart", "label": "Hand Cart (1.9 m)"},
	{"cat": "Props", "kind": "well", "label": "Village Well (3.2 m)"},
	{"cat": "Props", "kind": "fence", "label": "Timber Fence (1.4 m)"},
	{"cat": "Props", "kind": "boat", "label": "Wooden Rowboat (1.6 m)"},
	{"cat": "Props", "kind": "barge", "label": "River Barge (2.6 m)"},
	{"cat": "Humans", "kind": "human", "label": "Villager (14-clip rig)"},
	{"cat": "Animals", "kind": "cow", "label": "Cow (12 baked clips)"},
	{"cat": "Animals", "kind": "horse", "label": "Horse (13 baked clips)"},
	{"cat": "Animals", "kind": "dog", "label": "Dog (12 baked clips)"},
	{"cat": "Animals", "kind": "sheep", "label": "Sheep (baked clips)"},
	{"cat": "Animals", "kind": "deer", "label": "Deer (13 baked clips)"},
	{"cat": "Animals", "kind": "wolf", "label": "Wolf (12 baked clips)"},
	{"cat": "Animals", "kind": "fish", "label": "River Fish (Swim clip)"},
	{"cat": "Flora", "kind": "tree_oak", "label": "Oak Tree (9.6 m)"},
	{"cat": "Flora", "kind": "tree_pine", "label": "Pine Tree (12.5 m)"},
	{"cat": "Flora", "kind": "bush", "label": "Photogrammetry Shrub"},
]

static func _wrap_scroll(panel_name: String) -> Dictionary:
	var sc := ScrollContainer.new()
	sc.name = panel_name
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vb.add_theme_constant_override("separation", 6)
	sc.add_child(vb)
	return {"root": sc, "vb": vb}

static func _slider_row(parent: VBoxContainer, label_txt: String, mn: float, mx: float, step: float, val: float, fmt: String = "%.2f") -> Dictionary:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	var lbl := Label.new()
	lbl.text = label_txt
	lbl.custom_minimum_size = Vector2(78, 0)
	lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
	row.add_child(lbl)
	var sl := HSlider.new()
	sl.min_value = mn; sl.max_value = mx; sl.step = step; sl.value = val
	sl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(sl)
	var vl := Label.new()
	vl.text = fmt % val
	vl.custom_minimum_size = Vector2(44, 0)
	vl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	row.add_child(vl)
	sl.value_changed.connect(func(v: float): vl.text = fmt % v)
	parent.add_child(row)
	return {"slider": sl, "val_lbl": vl}

static func build_all(cb: Dictionary) -> Dictionary:
	var refs: Dictionary = {"panels": {}}

	# 1. WORLD (Inspector + Transform + World Presets)
	var w := _wrap_scroll("World")
	var wvb: VBoxContainer = w["vb"]
	var hdr := NiuTheme.make_card()
	var hvb := VBoxContainer.new(); hvb.add_theme_constant_override("separation", 4); hdr.add_child(hvb)
	var top := HBoxContainer.new()
	var ins_name := Label.new(); ins_name.text = "No Selection"; ins_name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	ins_name.add_theme_font_size_override("font_size", 12); top.add_child(ins_name)
	var bpc := PanelContainer.new(); bpc.add_theme_stylebox_override("panel", NiuTheme.box(NiuTheme.HARBOUR, NiuTheme.BORDER, 2, 5, 1, 0))
	var ins_badge := Label.new(); ins_badge.text = "—"; ins_badge.add_theme_font_size_override("font_size", 10); ins_badge.add_theme_color_override("font_color", NiuTheme.ICE)
	bpc.add_child(ins_badge); top.add_child(bpc); hvb.add_child(top)
	var ins_id := Label.new(); ins_id.text = "LMB an entity in 3D or Hierarchy."; ins_id.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); ins_id.add_theme_font_size_override("font_size", 10); hvb.add_child(ins_id)
	var act_row := HBoxContainer.new(); act_row.add_theme_constant_override("separation", 4)
	for pair in [["Focus (F)", "focus"], ["Duplicate", "dup"], ["Delete", "del"]]:
		var b := Button.new(); b.text = pair[0]; b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var mode: String = pair[1]
		b.pressed.connect(func(): cb["entity_action"].call(mode))
		act_row.add_child(b)
	hvb.add_child(act_row); wvb.add_child(hdr)

	var xc := NiuTheme.make_card()
	var xvb := VBoxContainer.new(); xvb.add_theme_constant_override("separation", 3); xc.add_child(xvb)
	xvb.add_child(NiuTheme.make_section_header("Transform & SI Properties"))
	var ins_pos := Label.new(); ins_pos.text = "Pos: —"; xvb.add_child(ins_pos)
	var ins_mass := Label.new(); ins_mass.text = "Mass: —  ·  Height: —"; xvb.add_child(ins_mass)
	var ins_job := Label.new(); ins_job.text = "Job: —  ·  Act: —"; xvb.add_child(ins_job)
	var hp_bar := ProgressBar.new(); hp_bar.min_value = 0.0; hp_bar.max_value = 100.0; hp_bar.custom_minimum_size = Vector2(0, 14); xvb.add_child(hp_bar)
	var ins_env := Label.new(); ins_env.text = "Water: —  ·  Temp: —\npH: —  ·  Pollution: —"; xvb.add_child(ins_env)
	wvb.add_child(xc)

	var wc := NiuTheme.make_card()
	var wcvb := VBoxContainer.new(); wcvb.add_theme_constant_override("separation", 4); wc.add_child(wcvb)
	wcvb.add_child(NiuTheme.make_section_header("Time & Climate Presets"))
	var wg := GridContainer.new(); wg.columns = 2; wg.add_theme_constant_override("h_separation", 4); wg.add_theme_constant_override("v_separation", 4)
	for pr in [["Morning", "time:0.35"], ["Noon", "time:0.50"], ["Golden Hr", "time:0.72"], ["Night", "time:0.05"], ["Rain Burst", "cmd:climate rain"], ["Drought", "cmd:climate dry"], ["Erode", "cmd:erode_hydraulic 4"], ["Clear Sel", "clear"]]:
		var pb := Button.new(); pb.text = pr[0]; pb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var code: String = pr[1]
		pb.pressed.connect(func(): cb["quick_preset"].call(code))
		wg.add_child(pb)
	wcvb.add_child(wg); wvb.add_child(wc)
	refs["panels"]["world"] = w["root"]
	refs["ins_name"] = ins_name; refs["ins_badge"] = ins_badge; refs["ins_id"] = ins_id
	refs["ins_pos"] = ins_pos; refs["ins_mass"] = ins_mass; refs["ins_job"] = ins_job
	refs["ins_hp"] = hp_bar; refs["ins_env"] = ins_env

	# 2. ENTITIES (Prefab & Placement Catalog)
	var e := _wrap_scroll("Entities")
	var evb: VBoxContainer = e["vb"]
	evb.add_child(NiuTheme.make_section_header("Baked-In Prefab Library"))
	var e_hint := Label.new(); e_hint.text = "Select a prefab to arm Spawn tool, then LMB in 3D."; e_hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; e_hint.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); evb.add_child(e_hint)
	var last_cat := ""
	for pf in PREFAB_CATALOG:
		if pf["cat"] != last_cat:
			last_cat = pf["cat"]
			evb.add_child(NiuTheme.make_section_header(last_cat))
		var b := Button.new(); b.text = "+ " + pf["label"]; b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		var k: String = pf["kind"]
		b.pressed.connect(func(): cb["arm_spawn"].call(k))
		evb.add_child(b)
	refs["panels"]["entities"] = e["root"]

	# 3. SKELETONS (Rig & Animation Studio)
	var s := _wrap_scroll("Skeletons")
	var svb: VBoxContainer = s["vb"]
	var sc_card := NiuTheme.make_card()
	var scvb := VBoxContainer.new(); scvb.add_theme_constant_override("separation", 5); sc_card.add_child(scvb)
	scvb.add_child(NiuTheme.make_section_header("Skeleton & Animation Studio"))
	var sk_entity_opt := OptionButton.new(); sk_entity_opt.size_flags_horizontal = Control.SIZE_EXPAND_FILL; scvb.add_child(sk_entity_opt)
	var sk_info_lbl := Label.new(); sk_info_lbl.text = "Pick a rigged human or animal."; sk_info_lbl.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); scvb.add_child(sk_info_lbl)
	var sk_clip_opt := OptionButton.new(); sk_clip_opt.size_flags_horizontal = Control.SIZE_EXPAND_FILL; scvb.add_child(sk_clip_opt)
	var sk_ctrl_row := HBoxContainer.new(); sk_ctrl_row.add_theme_constant_override("separation", 4)
	var sk_play_b := Button.new(); sk_play_b.text = "Preview"; sk_play_b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var sk_pause_b := Button.new(); sk_pause_b.text = "Pause"; sk_pause_b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var sk_auto_b := Button.new(); sk_auto_b.text = "Auto AI"; sk_auto_b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sk_ctrl_row.add_child(sk_play_b); sk_ctrl_row.add_child(sk_pause_b); sk_ctrl_row.add_child(sk_auto_b)
	scvb.add_child(sk_ctrl_row)
	var sk_spd := _slider_row(scvb, "Speed", 0.1, 2.5, 0.05, 1.0, "%.2fx")
	var sk_scrub := _slider_row(scvb, "Scrub", 0.0, 1.0, 0.01, 0.0, "%.2f")
	svb.add_child(sc_card)

	var bc := NiuTheme.make_card()
	var bcvb := VBoxContainer.new(); bcvb.add_theme_constant_override("separation", 4); bc.add_child(bcvb)
	bcvb.add_child(NiuTheme.make_section_header("Bone Hierarchy"))
	var sk_bones := ItemList.new(); sk_bones.custom_minimum_size = Vector2(0, 260); bcvb.add_child(sk_bones)
	svb.add_child(bc)

	var sk_refresh := Button.new(); sk_refresh.text = "Refresh Rigged Entities"
	sk_refresh.pressed.connect(func(): cb["sk_refresh"].call())
	svb.add_child(sk_refresh)
	sk_entity_opt.item_selected.connect(func(i: int): cb["sk_select_idx"].call(i))
	sk_play_b.pressed.connect(func(): cb["sk_preview"].call(sk_clip_opt.get_item_text(sk_clip_opt.selected) if sk_clip_opt.selected >= 0 else "", float(sk_spd["slider"].value), false))
	sk_pause_b.pressed.connect(func(): cb["sk_preview"].call(sk_clip_opt.get_item_text(sk_clip_opt.selected) if sk_clip_opt.selected >= 0 else "", float(sk_spd["slider"].value), true))
	sk_auto_b.pressed.connect(func(): cb["sk_clear_preview"].call())
	sk_spd["slider"].value_changed.connect(func(v: float): cb["sk_preview"].call(sk_clip_opt.get_item_text(sk_clip_opt.selected) if sk_clip_opt.selected >= 0 else "", v, false))
	sk_scrub["slider"].value_changed.connect(func(v: float): cb["sk_seek"].call(v))

	refs["panels"]["skeletons"] = s["root"]
	refs["sk_entity_opt"] = sk_entity_opt; refs["sk_clip_opt"] = sk_clip_opt
	refs["sk_info_lbl"] = sk_info_lbl; refs["sk_bones"] = sk_bones

	# 4. NPCs (Mind, Body, Emotion, Medical, Rules)
	var n := _wrap_scroll("NPCs")
	var nvb: VBoxContainer = n["vb"]
	var nc_hdr := NiuTheme.make_card()
	var nch := VBoxContainer.new(); nch.add_theme_constant_override("separation", 4); nc_hdr.add_child(nch)
	nch.add_child(NiuTheme.make_section_header("Selected Agent / Creature"))
	var npc_name := Label.new(); npc_name.text = "Select a human or animal."; nch.add_child(npc_name)
	var n_btns := HBoxContainer.new(); n_btns.add_theme_constant_override("separation", 4)
	for pr in [["Heal", "heal"], ["Feed", "feed"], ["Focus", "focus"]]:
		var b := Button.new(); b.text = pr[0]; b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var a: String = pr[1]; b.pressed.connect(func(): cb["npc_action"].call(a))
		n_btns.add_child(b)
	nch.add_child(n_btns); nvb.add_child(nc_hdr)

	var emo_c := NiuTheme.make_card(); var ev := VBoxContainer.new(); emo_c.add_child(ev)
	ev.add_child(NiuTheme.make_section_header("Emotions & Appraisal"))
	var npc_emo := RichTextLabel.new(); npc_emo.custom_minimum_size = Vector2(0, 96); npc_emo.text = "—"; ev.add_child(npc_emo)
	nvb.add_child(emo_c)

	var bod_c := NiuTheme.make_card(); var bv := VBoxContainer.new(); bod_c.add_child(bv)
	bv.add_child(NiuTheme.make_section_header("Bodily State & Medical"))
	var npc_bod := RichTextLabel.new(); npc_bod.custom_minimum_size = Vector2(0, 110); npc_bod.text = "—"; bv.add_child(npc_bod)
	nvb.add_child(bod_c)

	var reg_c := NiuTheme.make_card(); var rv := VBoxContainer.new(); rv.add_theme_constant_override("separation", 4); reg_c.add_child(rv)
	rv.add_child(NiuTheme.make_section_header("Regulation Rules"))
	var npc_reg := RichTextLabel.new(); npc_reg.custom_minimum_size = Vector2(0, 72); npc_reg.text = "—"; rv.add_child(npc_reg)
	var rr := HBoxContainer.new(); rr.add_theme_constant_override("separation", 4)
	var r_in := LineEdit.new(); r_in.placeholder_text = "e.g. curfew:22:06 or no_hit"; r_in.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var r_add := Button.new(); r_add.text = "Add"
	r_add.pressed.connect(func(): if not r_in.text.strip_edges().is_empty(): cb["cmd"].call("rule add " + r_in.text.strip_edges()); r_in.text = "")
	rr.add_child(r_in); rr.add_child(r_add); rv.add_child(rr)
	nvb.add_child(reg_c)

	refs["panels"]["npcs"] = n["root"]
	refs["npc_name"] = npc_name; refs["npc_emo"] = npc_emo; refs["npc_bod"] = npc_bod; refs["npc_reg"] = npc_reg

	# 5. PHYSICS (Authoritative Solvers + Core Registries)
	var p := _wrap_scroll("Physics")
	var pvb: VBoxContainer = p["vb"]
	var scard := NiuTheme.make_card(); var sv := VBoxContainer.new(); sv.add_theme_constant_override("separation", 5); scard.add_child(sv)
	sv.add_child(NiuTheme.make_section_header("Authoritative SI Solvers"))
	var dots: Dictionary = {}; var lbls: Dictionary = {}; var tbtns: Dictionary = {}
	for spec in [
		["chem", "Cantera + Reaktoro", "Active", false, true],
		["chrono", "Chrono NSC Rigid", "Ready", true, false],
		["dem", "CUDA sm_86 GPU DEM", "Ready", true, true],
		["sph", "FSI-SPH CUDA Pocket", "Ready", true, false],
	]:
		var key: String = spec[0]
		var row := HBoxContainer.new(); row.add_theme_constant_override("separation", 5)
		var dot := Label.new(); dot.text = "●"; dot.add_theme_color_override("font_color", NiuTheme.SUCCESS if key == "chem" else NiuTheme.STEEL); row.add_child(dot)
		var col := VBoxContainer.new(); col.size_flags_horizontal = Control.SIZE_EXPAND_FILL; col.add_theme_constant_override("separation", 0)
		var nm := Label.new(); nm.text = spec[1]
		var st := Label.new(); st.text = spec[2]; st.add_theme_font_size_override("font_size", 10); st.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED)
		col.add_child(nm); col.add_child(st); row.add_child(col)
		if spec[4]:
			var pb := Button.new(); pb.text = "Probe"; var pcmd := key + "_probe"
			pb.pressed.connect(func(): cb["cmd"].call(pcmd))
			row.add_child(pb)
		if spec[3]:
			var tb := Button.new(); tb.text = "On"; tb.custom_minimum_size = Vector2(40, 0)
			tb.pressed.connect(func(): cb["toggle_solver"].call(key))
			row.add_child(tb); tbtns[key] = tb
		dots[key] = dot; lbls[key] = st
		sv.add_child(row)
		if key != "sph": sv.add_child(NiuTheme.make_h_divider())
	pvb.add_child(scard)

	var mcard := NiuTheme.make_card(); var mv := VBoxContainer.new(); mv.add_theme_constant_override("separation", 3); mcard.add_child(mv)
	mv.add_child(NiuTheme.make_section_header("Simulation & Conservation"))
	var mg := GridContainer.new(); mg.columns = 2; mg.add_theme_constant_override("h_separation", 8); mg.add_theme_constant_override("v_separation", 2)
	var stat_vals: Dictionary = {}
	for kp in [["tick", "Tick"], ["step_ms", "Step ms"], ["ents", "Entities / Parcels"], ["cells", "Terrain Cells"], ["mass", "Parcel Mass"], ["water", "Water Volume"], ["poll", "Pollution"], ["foliage", "Grass / Wheat"], ["lod", "LOD B / T / NPC"], ["events", "Events"]]:
		var k := Label.new(); k.text = kp[1]; k.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); k.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var v := Label.new(); v.text = "—"; v.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		stat_vals[kp[0]] = v; mg.add_child(k); mg.add_child(v)
	mv.add_child(mg); pvb.add_child(mcard)

	var reg_card := NiuTheme.make_card(); var rcv := VBoxContainer.new(); rcv.add_theme_constant_override("separation", 4); reg_card.add_child(rcv)
	rcv.add_child(NiuTheme.make_section_header("Baked-In Core Registries"))
	var reg_tabs := TabContainer.new(); reg_tabs.custom_minimum_size = Vector2(0, 180)
	var reg_mats := ItemList.new(); reg_mats.name = "Mats"; reg_tabs.add_child(reg_mats)
	var reg_spec := ItemList.new(); reg_spec.name = "Species"; reg_tabs.add_child(reg_spec)
	var reg_rec := ItemList.new(); reg_rec.name = "Recipes"; reg_tabs.add_child(reg_rec)
	var reg_dis := ItemList.new(); reg_dis.name = "Medical"; reg_tabs.add_child(reg_dis)
	rcv.add_child(reg_tabs); pvb.add_child(reg_card)

	refs["panels"]["physics"] = p["root"]
	refs["solver_dots"] = dots; refs["solver_lbls"] = lbls; refs["solver_btns"] = tbtns; refs["stat_vals"] = stat_vals
	refs["reg_mats"] = reg_mats; refs["reg_spec"] = reg_spec; refs["reg_rec"] = reg_rec; refs["reg_dis"] = reg_dis

	# 6. ENVIRONMENT (Lighting, Atmosphere, Quality)
	var en := _wrap_scroll("Environment")
	var envb: VBoxContainer = en["vb"]
	var ec := NiuTheme.make_card(); var ecv := VBoxContainer.new(); ecv.add_theme_constant_override("separation", 6); ec.add_child(ecv)
	ecv.add_child(NiuTheme.make_section_header("Sky, Lighting & Post-FX"))
	var tod := _slider_row(ecv, "Time of Day", 0.0, 0.99, 0.01, 0.35, "%.2f")
	var sun_e := _slider_row(ecv, "Sun Power", 0.3, 2.0, 0.05, 1.0, "%.2f")
	var expo := _slider_row(ecv, "Exposure", 0.5, 1.6, 0.02, 0.96, "%.2f")
	var sat := _slider_row(ecv, "Saturation", 0.6, 1.5, 0.02, 1.08, "%.2f")
	var fog := _slider_row(ecv, "Fog Density", 0.0, 0.0025, 0.0001, 0.00055, "%.4f")
	var ssao_ck := CheckBox.new(); ssao_ck.text = "SSAO Ambient Occlusion"; ssao_ck.button_pressed = true; ecv.add_child(ssao_ck)
	var glow_ck := CheckBox.new(); glow_ck.text = "Glow / Bloom"; glow_ck.button_pressed = true; ecv.add_child(glow_ck)
	ecv.add_child(NiuTheme.make_section_header("Graphics Quality Preset"))
	var qrow := HBoxContainer.new(); qrow.add_theme_constant_override("separation", 4)
	for qm in ["high", "balanced", "performance"]:
		var qb := Button.new(); qb.text = qm.capitalize(); qb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var qkey: String = qm
		qb.pressed.connect(func(): cb["quality"].call(qkey))
		qrow.add_child(qb)
	ecv.add_child(qrow); envb.add_child(ec)

	tod["slider"].value_changed.connect(func(v: float): cb["set_tod"].call(v))
	sun_e["slider"].value_changed.connect(func(v: float): cb["env"].call("sun", v))
	expo["slider"].value_changed.connect(func(v: float): cb["env"].call("exposure", v))
	sat["slider"].value_changed.connect(func(v: float): cb["env"].call("saturation", v))
	fog["slider"].value_changed.connect(func(v: float): cb["env"].call("fog", v))
	ssao_ck.toggled.connect(func(on: bool): cb["env"].call("ssao", 1.0 if on else 0.0))
	glow_ck.toggled.connect(func(on: bool): cb["env"].call("glow", 1.0 if on else 0.0))
	refs["panels"]["environment"] = en["root"]

	# 7. AUDIO & SCRIPTS (Ambient Mixer + Command Console + Events)
	var au := _wrap_scroll("Audio")
	var auvb: VBoxContainer = au["vb"]
	var ac := NiuTheme.make_card(); var acv := VBoxContainer.new(); acv.add_theme_constant_override("separation", 5); ac.add_child(acv)
	acv.add_child(NiuTheme.make_section_header("Procedural Ambient Audio"))
	var a_m := _slider_row(acv, "Master", 0.0, 1.0, 0.02, 0.55, "%.2f")
	var a_w := _slider_row(acv, "Wind", 0.0, 1.0, 0.02, 0.45, "%.2f")
	var a_r := _slider_row(acv, "Water", 0.0, 1.0, 0.02, 0.60, "%.2f")
	var a_mute := CheckBox.new(); a_mute.text = "Mute Audio"; acv.add_child(a_mute)
	auvb.add_child(ac)
	var push_aud := func(_v = 0.0): cb["audio"].call(float(a_m["slider"].value), float(a_w["slider"].value), float(a_r["slider"].value), a_mute.button_pressed)
	a_m["slider"].value_changed.connect(push_aud); a_w["slider"].value_changed.connect(push_aud)
	a_r["slider"].value_changed.connect(push_aud); a_mute.toggled.connect(push_aud)

	var cc := NiuTheme.make_card(); var ccv := VBoxContainer.new(); ccv.add_theme_constant_override("separation", 4); cc.add_child(ccv)
	ccv.add_child(NiuTheme.make_section_header("Core Console & AI RPC (:19420)"))
	var cmd_in := LineEdit.new(); cmd_in.placeholder_text = "paint / dig / pour / chem_probe / dem_probe / sph_on"
	var cmd_out := RichTextLabel.new(); cmd_out.custom_minimum_size = Vector2(0, 140); cmd_out.scroll_following = true
	cmd_in.text_submitted.connect(func(t: String): if not t.strip_edges().is_empty(): cb["cmd"].call(t); cmd_in.text = "")
	ccv.add_child(cmd_in)
	var chips := HBoxContainer.new(); chips.add_theme_constant_override("separation", 3)
	for c in ["help", "stats", "chem_probe", "dem_probe"]:
		var ch := Button.new(); ch.text = c; ch.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var cc_s: String = c; ch.pressed.connect(func(): cb["cmd"].call(cc_s)); chips.add_child(ch)
	ccv.add_child(chips); ccv.add_child(cmd_out); auvb.add_child(cc)

	var evc := NiuTheme.make_card(); var evcv := VBoxContainer.new(); evc.add_child(evcv)
	evcv.add_child(NiuTheme.make_section_header("Causal Event Stream"))
	var events_txt := RichTextLabel.new(); events_txt.bbcode_enabled = true; events_txt.custom_minimum_size = Vector2(0, 160); events_txt.scroll_following = true
	evcv.add_child(events_txt); auvb.add_child(evc)

	refs["panels"]["audio"] = au["root"]
	refs["cmd_out"] = cmd_out; refs["events_txt"] = events_txt

	# 8. SETTINGS (Camera, Controls, Persisted Preferences)
	var st := _wrap_scroll("Settings")
	var stvb: VBoxContainer = st["vb"]
	var stc := NiuTheme.make_card(); var stcv := VBoxContainer.new(); stcv.add_theme_constant_override("separation", 6); stc.add_child(stcv)
	stcv.add_child(NiuTheme.make_section_header("Camera & Input Preferences"))
	var s_sens := _slider_row(stcv, "Mouse Sens", 0.0008, 0.008, 0.0002, 0.0028, "%.4f")
	var s_spd := _slider_row(stcv, "Fly Speed", 0.25, 3.0, 0.05, 1.0, "%.2fx")
	var s_inv := CheckBox.new(); s_inv.text = "Invert Mouse Y"; stcv.add_child(s_inv)
	var save_b := Button.new(); save_b.text = "Save Studio Settings"
	stcv.add_child(save_b); stvb.add_child(stc)

	var kbc := NiuTheme.make_card(); var kbv := VBoxContainer.new(); kbv.add_theme_constant_override("separation", 2); kbc.add_child(kbv)
	kbv.add_child(NiuTheme.make_section_header("Controls & Keybinds"))
	var kb := Label.new(); kb.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	kb.text = "RMB + WASD/QE: Smooth captured fly\nRMB + Wheel: Adjust fly speed\nShift: 2.5x Sprint · Ctrl: Precision\nMMB or Alt+LMB: Orbit pivot\nF: Focus camera on selected\nLMB: Pick / Apply Terrain Brush\nTab: Toggle docks (Full 3D)"
	kb.add_theme_color_override("font_color", NiuTheme.TEXT_MUTED); kbv.add_child(kb)
	stvb.add_child(kbc)

	s_sens["slider"].value_changed.connect(func(v: float): cb["cam_pref"].call("sens", v))
	s_spd["slider"].value_changed.connect(func(v: float): cb["cam_pref"].call("speed", v))
	s_inv.toggled.connect(func(on: bool): cb["cam_pref"].call("invert_y", 1.0 if on else 0.0))
	save_b.pressed.connect(func(): cb["save_prefs"].call())

	refs["panels"]["settings"] = st["root"]
	refs["s_sens"] = s_sens["slider"]; refs["s_spd"] = s_spd["slider"]; refs["s_inv"] = s_inv
	return refs
