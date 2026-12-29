extends Node3D
class_name EntityManager

var _glb_cache: Dictionary = {}
var _entity_nodes: Dictionary = {}
var _entity_meta: Dictionary = {}
var _animators: Dictionary = {}
var _prev_pos: Dictionary = {}
var _curr_pos: Dictionary = {}
var _smooth_pos: Dictionary = {}
var _curr_rot: Dictionary = {}
var _curr_scale: Dictionary = {}
var _curr_act: Dictionary = {}
var _curr_speed: Dictionary = {}
var _smooth_speed: Dictionary = {}
var _last_yaw: Dictionary = {}
var _last_sync_tick: int = -1
var _last_tick_wall_sec: float = 0.0
var _tick_period: float = 0.25
var _interp_elapsed: float = 0.0
var _lod_buildings_mm: MultiMeshInstance3D
var _lod_roofs_mm: MultiMeshInstance3D
var _lod_trees_mm: MultiMeshInstance3D
var _lod_trunks_mm: MultiMeshInstance3D
var _lod_agents_mm: MultiMeshInstance3D
var _selected_id: String = ""
var _building_centers: Array[Vector3] = []
var activity_counts: Dictionary = {}
var lod_counts: Dictionary = {"buildings": 0, "trees": 0, "agents": 0, "visible_tier0": 0}
var total_entities: int = 0

var _height_by_file: Dictionary = {
	"human": 1.72, "villager": 1.72, "peasant": 1.72, "character": 1.72, "person": 1.72,
	"cow": 1.45, "bull": 1.55, "horse": 1.65, "pig": 0.78, "sheep": 0.92, "deer": 1.35,
	"dog": 0.62, "cat": 0.34, "chicken": 0.38, "bird": 0.25, "rat": 0.14, "fish": 0.35,
	"house": 6.6, "cottage": 5.8, "hut": 4.4, "barn": 8.4, "mill": 11.2, "windmill": 13.5,
	"townhall": 10.2, "guild": 9.6, "tavern": 8.0, "inn": 8.2, "school": 7.6, "clinic": 7.0,
	"market_stall": 2.75, "stall": 2.75, "market": 4.2, "tower": 12.8, "wall": 4.2, "gate": 6.8,
	"tree": 9.6, "oak": 9.6, "pine": 10.8, "birch": 8.8, "bush": 1.45, "shrub": 1.25,
	"fence": 1.35, "bench": 0.85, "crate": 0.76, "barrel": 0.88, "cart": 1.45,
	"lantern": 0.48, "well": 2.6, "anvil": 0.92, "table": 0.80, "chair": 0.92, "bed": 0.85,
	"wardrobe": 2.05, "stove": 1.15, "pot": 0.42, "hay": 1.15, "log": 0.55, "rock": 1.25,
	"sailboat": 4.5, "barge": 2.6, "boat": 1.65, "dock": 1.2, "bridge": 3.2,
}

var _pbr_tex_cache: Dictionary = {}
var _enhanced_mat_cache: Dictionary = {}
var _fruit_mesh: SphereMesh
var _fruit_mat: StandardMaterial3D
var _egg_mat: StandardMaterial3D

func _ready() -> void:
	_setup_lod_multimeshes()
	_fruit_mesh = SphereMesh.new()
	_fruit_mesh.radius = 0.14
	_fruit_mesh.height = 0.28
	_fruit_mesh.radial_segments = 6
	_fruit_mesh.rings = 4
	_fruit_mat = StandardMaterial3D.new()
	_fruit_mat.albedo_color = Color("#d94c38")
	_fruit_mat.roughness = 0.55
	_egg_mat = StandardMaterial3D.new()
	_egg_mat.albedo_color = Color("#efe6cf")
	_egg_mat.roughness = 0.65

func _extract_mesh_pair_from_glb(res_path: String, target_h: float, pick_roof_split: bool) -> Dictionary:
	# Extracts REAL geometry directly from our actual CC0 GLBs so distant LODs match
	# close-up silhouettes 1:1 — zero ugly Box+Prism houses or lollipop sphere trees!
	if not ResourceLoader.exists(res_path):
		return {}
	var packed := load(res_path) as PackedScene
	if packed == null:
		return {}
	var inst := packed.instantiate() as Node3D
	if inst == null:
		return {}
	var bb := _compute_aabb(inst)
	var raw_h := maxf(0.1, bb.size.y)
	var s := target_h / raw_h
	var y_off := -bb.position.y * s

	var st_a := SurfaceTool.new(); st_a.begin(Mesh.PRIMITIVE_TRIANGLES)
	var st_b := SurfaceTool.new(); st_b.begin(Mesh.PRIMITIVE_TRIANGLES)
	var has_a := false
	var has_b := false

	var stack: Array = [[inst, Transform3D.IDENTITY]]
	while not stack.is_empty():
		var item: Array = stack.pop_back()
		var cur: Node = item[0]
		var px: Transform3D = item[1]
		var lx := px
		if cur != inst and cur is Node3D:
			lx = px * (cur as Node3D).transform
		if cur is MeshInstance3D:
			var mi := cur as MeshInstance3D
			if mi.mesh != null:
				var scaled_xf := Transform3D(lx.basis.scaled(Vector3(s, s, s)), lx.origin * s + Vector3(0.0, y_off, 0.0))
				for si in range(mi.mesh.get_surface_count()):
					var mat := mi.get_active_material(si)
					var mname := mat.resource_name.to_lower() if mat != null else ""
					var col := Color.WHITE
					if mat is StandardMaterial3D:
						col = (mat as StandardMaterial3D).albedo_color
					var to_b := false
					if pick_roof_split:
						to_b = mname.contains("roof") or mname.contains("shingle") or mname.contains("tile") or (col.r > col.g * 1.45 and col.r > col.b * 1.6)
					else:
						# Tree split: trunk/bark -> b, foliage canopy -> a
						var lum := col.r * 0.299 + col.g * 0.587 + col.b * 0.114
						to_b = mname.contains("trunk") or mname.contains("bark") or mname.contains("wood") or (col.r > col.g * 1.08 and lum < 0.52)
					if to_b:
						st_b.append_from(mi.mesh, si, scaled_xf)
						has_b = true
					else:
						st_a.append_from(mi.mesh, si, scaled_xf)
						has_a = true
		for ch in cur.get_children():
			stack.append([ch, lx])
	inst.free()
	return {
		"a": st_a.commit() if has_a else null,
		"b": st_b.commit() if has_b else null,
	}

func _make_timber_cottage_lod() -> Dictionary:
	# Clean pitched-roof half-timbered cottage fallback if GLB split is empty
	var wall_st := SurfaceTool.new(); wall_st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var b1 := BoxMesh.new(); b1.size = Vector3(6.4, 4.6, 5.2)
	wall_st.append_from(b1, 0, Transform3D(Basis.IDENTITY, Vector3(0, 2.3, 0)))
	var b_chim := BoxMesh.new(); b_chim.size = Vector3(0.95, 2.4, 0.95)
	wall_st.append_from(b_chim, 0, Transform3D(Basis.IDENTITY, Vector3(2.1, 6.2, -1.2)))
	var roof_st := SurfaceTool.new(); roof_st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var pr := PrismMesh.new(); pr.size = Vector3(7.6, 3.0, 6.2)
	roof_st.append_from(pr, 0, Transform3D(Basis.IDENTITY, Vector3(0, 6.0, 0)))
	return {"a": wall_st.commit(), "b": roof_st.commit()}

func _setup_lod_multimeshes() -> void:
	# REAL building LOD extracted from actual village house GLB!
	var b_pair := _extract_mesh_pair_from_glb("res://assets/3d/cottage.glb", 6.8, true)
	if b_pair.is_empty() or b_pair["a"] == null or b_pair["b"] == null:
		b_pair = _extract_mesh_pair_from_glb("res://assets/3d/house_1.glb", 7.2, true)
	if b_pair.is_empty() or b_pair["a"] == null or b_pair["b"] == null:
		b_pair = _make_timber_cottage_lod()
	var wall_mesh: Mesh = b_pair["a"]
	var roof_mesh: Mesh = b_pair["b"]
	wall_mesh.surface_set_material(0, _make_lod_mat(Color(0.92, 0.87, 0.79), 0.88, "plaster", 0.34))
	roof_mesh.surface_set_material(0, _make_lod_mat(Color(1.0, 0.82, 0.68), 0.82, "rooftiles", 0.42))
	_lod_buildings_mm = _create_mm("LodBuildings", wall_mesh, 400)
	_lod_roofs_mm = _create_mm("LodBuildingRoofs", roof_mesh, 400)

	# REAL oak tree LOD extracted from actual tree_oak.glb!
	var t_pair := _extract_mesh_pair_from_glb("res://assets/3d/tree_oak.glb", 9.6, false)
	var canopy_mesh: Mesh = t_pair.get("a", null)
	var trunk_mesh: Mesh = t_pair.get("b", null)
	if canopy_mesh == null:
		var sm := SphereMesh.new(); sm.radius = 2.6; sm.height = 4.6; sm.radial_segments = 8; sm.rings = 5
		var st := SurfaceTool.new(); st.begin(Mesh.PRIMITIVE_TRIANGLES)
		st.append_from(sm, 0, Transform3D(Basis.IDENTITY, Vector3(0, 6.2, 0)))
		canopy_mesh = st.commit()
	if trunk_mesh == null:
		var cm := CylinderMesh.new(); cm.top_radius = 0.22; cm.bottom_radius = 0.38; cm.height = 4.8; cm.radial_segments = 6
		var st2 := SurfaceTool.new(); st2.begin(Mesh.PRIMITIVE_TRIANGLES)
		st2.append_from(cm, 0, Transform3D(Basis.IDENTITY, Vector3(0, 2.4, 0)))
		trunk_mesh = st2.commit()
	canopy_mesh.surface_set_material(0, _make_lod_mat(Color(0.84, 0.96, 0.72), 0.86, "grass", 0.45))
	trunk_mesh.surface_set_material(0, _make_lod_mat(Color(0.76, 0.62, 0.48), 0.92, "wood", 0.65))
	_lod_trees_mm = _create_mm("LodTrees", canopy_mesh, 600)
	_lod_trunks_mm = _create_mm("LodTreeTrunks", trunk_mesh, 600)

	# Distant human agent capsules (only used beyond 85 m!)
	var cap_mesh := CapsuleMesh.new()
	cap_mesh.radius = 0.24
	cap_mesh.height = 1.65
	cap_mesh.radial_segments = 6
	cap_mesh.rings = 2
	cap_mesh.surface_set_material(0, _make_lod_mat(Color(0.78, 0.82, 0.88), 0.82))
	_lod_agents_mm = _create_mm("LodAgents", cap_mesh, 400)

func _create_mm(mm_name: String, mesh: Mesh, max_count: int) -> MultiMeshInstance3D:
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	mm.mesh = mesh
	mm.instance_count = max_count
	mm.visible_instance_count = 0
	var inst := MultiMeshInstance3D.new()
	inst.name = mm_name
	inst.multimesh = mm
	inst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(inst)
	return inst

func _make_lod_mat(base_col: Color, rough: float, tex_id: String = "", uv_scale: float = 0.4) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = base_col
	m.roughness = rough
	m.metallic = 0.0
	m.vertex_color_use_as_albedo = true
	if not tex_id.is_empty():
		var tex := _get_pbr_tex(tex_id, "diff")
		if tex != null:
			m.albedo_texture = tex
			m.uv1_triplanar = true
			m.uv1_world_triplanar = true
			m.uv1_scale = Vector3(uv_scale, uv_scale, uv_scale)
	return m

func clear_all() -> void:
	for k in _entity_nodes.keys():
		var n: Node = _entity_nodes[k]
		if is_instance_valid(n):
			n.queue_free()
	_entity_nodes.clear()
	_entity_meta.clear()
	_animators.clear()
	_prev_pos.clear()
	_curr_pos.clear()
	_smooth_pos.clear()
	_curr_rot.clear()
	_curr_scale.clear()
	_curr_act.clear()
	_curr_speed.clear()
	_smooth_speed.clear()
	_last_yaw.clear()
	_building_centers.clear()
	activity_counts.clear()
	total_entities = 0
	_last_sync_tick = -1

func get_building_centers() -> Array[Vector3]:
	return _building_centers

func _resolve_glb_path(model_path: String) -> String:
	if model_path.is_empty():
		return ""
	var mp := model_path.replace("\\", "/")
	var idx := mp.find("assets/3d/")
	if idx >= 0:
		return "res://" + mp.substr(idx)
	if mp.begins_with("res://"):
		return mp
	return "res://assets/3d/" + mp.get_file()

func _guess_si_height(name_low: String, model_low: String, entity_type: String) -> float:
	var key := model_low + " " + name_low
	for pat in _height_by_file.keys():
		if key.contains(pat):
			return float(_height_by_file[pat])
	if entity_type == "agent":
		return 1.72
	if entity_type == "organism":
		return 1.2
	return 1.8

func _get_pbr_tex(tex_id: String, suffix: String) -> Texture2D:
	var p := "res://assets/textures/%s_%s.jpg" % [tex_id, suffix]
	if _pbr_tex_cache.has(p):
		return _pbr_tex_cache[p]
	if ResourceLoader.exists(p):
		var t = load(p)
		_pbr_tex_cache[p] = t
		return t
	return null

func _apply_pbr_detail(sm: StandardMaterial3D, tex_id: String, scale_uv: float, rough_floor: float, use_albedo: bool = true) -> void:
	var orig_c := sm.albedo_color
	var orig_lum := orig_c.r * 0.299 + orig_c.g * 0.587 + orig_c.b * 0.114
	var diff := _get_pbr_tex(tex_id, "diff") if use_albedo else null
	sm.uv1_triplanar = true
	sm.uv1_world_triplanar = true
	sm.uv1_scale = Vector3(scale_uv, scale_uv, scale_uv)
	if diff != null:
		sm.albedo_texture = diff
		if tex_id == "painted_wood":
			sm.albedo_color = Color(0.68, 0.50, 0.34) if orig_lum < 0.25 else Color(0.94, 0.74, 0.50)
		elif tex_id == "rooftiles":
			sm.albedo_color = Color(1.42, 0.84, 0.66) if (orig_c.r > orig_c.g * 1.35) else Color(1.18, 1.08, 0.98)
		else:
			var tint_lift := 0.84 if (tex_id == "wood" or tex_id == "stonewall" or tex_id == "bark") else 0.72
			sm.albedo_color = orig_c.lerp(Color.WHITE, tint_lift)
	if tex_id != "metal":
		sm.metallic = 0.0
	sm.normal_enabled = false
	sm.roughness = maxf(rough_floor, 0.42 if tex_id == "metal" else 0.82)

func _enhance_materials(node: Node, is_plant: bool, is_agent: bool, model_low: String = "") -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		if mi.mesh != null:
			var mi_low := mi.name.to_lower()
			for s in range(mi.mesh.get_surface_count()):
				var mat := mi.get_active_material(s)
				if mat is StandardMaterial3D:
					var base_sm := mat as StandardMaterial3D
					var mname := base_sm.resource_name.to_lower()
					var c := base_sm.albedo_color
					var has_tex := base_sm.albedo_texture != null
					var cache_key := "%s|%s|%s|%d|%d|%d|%d" % [model_low, mi_low, mname, c.to_rgba32(), int(is_plant), int(is_agent), int(has_tex)]
					if _enhanced_mat_cache.has(cache_key):
						mi.set_surface_override_material(s, _enhanced_mat_cache[cache_key])
						continue
					var sm := base_sm.duplicate() as StandardMaterial3D
					if not has_tex:
						var key := mname + " " + mi_low
						var mx := maxf(c.r, maxf(c.g, c.b))
						var mn := minf(c.r, minf(c.g, c.b))
						var sat := (mx - mn) / maxf(mx, 0.001)
						var lum := c.r * 0.299 + c.g * 0.587 + c.b * 0.114
						if is_plant:
							if key.contains("trunk") or key.contains("bark") or key.contains("stem") or key.contains("wood") or (c.r > c.g * 1.06 and lum < 0.52):
								_apply_pbr_detail(sm, "bark", 0.75, 0.90, true)
							else:
								sm.albedo_color = Color("#4c8d30").lerp(c, 0.35)
								_apply_pbr_detail(sm, "foliage", 0.95, 0.78, false)
								sm.backlight_enabled = true
								sm.backlight = Color(0.24, 0.38, 0.14)
						elif is_agent:
							if key.contains("skin") or key.contains("face") or key.contains("head") or key.contains("hand"):
								sm.roughness = 0.68
								sm.metallic = 0.0
							elif key.contains("boot") or key.contains("shoe") or key.contains("belt") or key.contains("leather") or (lum < 0.18 and c.r >= c.b):
								_apply_pbr_detail(sm, "leather", 1.8, 0.65, false)
							else:
								_apply_pbr_detail(sm, "fabric", 2.2, 0.84, false)
						else:
							if key.contains("metal") or key.contains("iron") or key.contains("steel") or key.contains("anvil") or key.contains("lantern"):
								_apply_pbr_detail(sm, "metal", 0.75, 0.42, false)
								sm.metallic = 0.72
								sm.roughness = 0.44
							elif key.contains("wood") or key.contains("beam") or key.contains("door") or key.contains("plank") or key.contains("fence") or key.contains("cart") or key.contains("crate") or key.contains("barrel") or key.contains("dock") or key.contains("boat") or key.contains("barge") or key.contains("sail"):
								_apply_pbr_detail(sm, "painted_wood", 0.55, 0.84, true)
							elif key.contains("roof") or key.contains("shingle") or key.contains("tile"):
								var rtex := "thatch" if (model_low.contains("hut") or model_low.contains("barn") or model_low.contains("stable") or model_low.contains("mill")) else "rooftiles"
								_apply_pbr_detail(sm, rtex, 0.42, 0.82, true)
							elif key.contains("stone") or key.contains("brick") or key.contains("chimney") or key.contains("foundation") or key.contains("well") or key.contains("tower"):
								_apply_pbr_detail(sm, "stonewall", 0.35, 0.86, true)
							elif key.contains("plaster") or key.contains("white") or key.contains("beige") or key.contains("wall") or lum >= 0.60:
								_apply_pbr_detail(sm, "plaster", 0.34, 0.88, true)
							elif sat < 0.14:
								_apply_pbr_detail(sm, "stonewall", 0.38, 0.86, true)
							elif c.r > c.g * 1.65 and c.r > c.b * 2.0:
								_apply_pbr_detail(sm, "rooftiles", 0.42, 0.82, true)
							else:
								_apply_pbr_detail(sm, "painted_wood", 0.55, 0.84, true)
					else:
						sm.roughness = maxf(0.50, sm.roughness)
						sm.metallic = minf(sm.metallic, 0.15)
					_enhanced_mat_cache[cache_key] = sm
					mi.set_surface_override_material(s, sm)
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if is_plant else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	for ch in node.get_children():
		_enhance_materials(ch, is_plant, is_agent, model_low)

func _disable_shadows_recursive(node: Node) -> void:
	if node is MeshInstance3D:
		(node as MeshInstance3D).cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for ch in node.get_children():
		_disable_shadows_recursive(ch)

func _compute_aabb(root: Node3D) -> AABB:
	var found := false
	var combined := AABB()
	var stack: Array = [[root, Transform3D.IDENTITY]]
	while not stack.is_empty():
		var item: Array = stack.pop_back()
		var cur: Node = item[0]
		var parent_xf: Transform3D = item[1]
		var local_xf := parent_xf
		if cur != root and cur is Node3D:
			local_xf = parent_xf * (cur as Node3D).transform
		if cur is MeshInstance3D:
			var mi := cur as MeshInstance3D
			if mi.mesh != null:
				var a := local_xf * mi.mesh.get_aabb()
				if not found:
					combined = a
					found = true
				else:
					combined = combined.merge(a)
		for ch in cur.get_children():
			stack.append([ch, local_xf])
	return combined if found else AABB(Vector3(-0.5, 0, -0.5), Vector3(1, 1.7, 1))

const HUMAN_GLBS := [
	"res://assets/3d/human_casual.glb",
	"res://assets/3d/human_worker.glb",
	"res://assets/3d/human_farmer.glb",
	"res://assets/3d/human_adventurer.glb",
	"res://assets/3d/human_woman_casual.glb",
	"res://assets/3d/human_woman_formal.glb",
	"res://assets/3d/human_woman_medieval.glb",
	"res://assets/3d/human_woman_worker.glb",
]

func _fallback_glb_for(id_str: String, name_low: String, entity_type: String, is_plant: bool) -> String:
	var h: int = abs(id_str.hash())
	if entity_type == "agent":
		return HUMAN_GLBS[h % HUMAN_GLBS.size()]
	if name_low.contains("barge"): return "res://assets/3d/barge.glb"
	if name_low.contains("sailboat"): return "res://assets/3d/sailboat.glb"
	if name_low.contains("boat"): return "res://assets/3d/boat.glb"
	if is_plant:
		if name_low.contains("pine"): return "res://assets/3d/tree_pine.glb"
		if name_low.contains("birch"): return "res://assets/3d/tree_birch.glb"
		if name_low.contains("willow"): return "res://assets/3d/tree_willow.glb"
		if name_low.contains("palm"): return "res://assets/3d/tree_palm.glb"
		if name_low.contains("bush"): return "res://assets/3d/bush.glb"
		if name_low.contains("fern"): return "res://assets/3d/fern.glb"
		if name_low.contains("mushroom"): return "res://assets/3d/mushroom.glb"
		return "res://assets/3d/tree_oak.glb" if (h % 2 == 0) else "res://assets/3d/tree_oak_2.glb"
	if entity_type == "organism":
		if name_low.contains("grazer"): return "res://assets/3d/deer.glb"
		if name_low.contains("predator"): return "res://assets/3d/wolf.glb"
		if name_low.contains("cat"): return "res://assets/3d/fox.glb"
		for a in ["cow", "bull", "sheep", "horse", "donkey", "deer", "dog", "fox", "wolf", "rat", "frog", "fish", "snake"]:
			if name_low.contains(a):
				return "res://assets/3d/%s.glb" % a
	return ""

func _build_visual(id_str: String, name_s: String, entity_type: String, model_path: String, org_height: float) -> Node3D:
	var res_path := _resolve_glb_path(model_path)
	var name_low := name_s.to_lower()
	var is_agent := entity_type == "agent"
	var is_plant := entity_type == "organism" and (name_low.contains("tree") or name_low.contains("oak") or name_low.contains("pine") or name_low.contains("birch") or name_low.contains("bush") or org_height >= 2.8)
	var is_animal := entity_type == "organism" and not is_plant
	if res_path.is_empty() or (name_low.contains("boat") and not ResourceLoader.exists(res_path)):
		res_path = _fallback_glb_for(id_str, name_low, entity_type, is_plant)
	if name_low.contains("barge") and ResourceLoader.exists("res://assets/3d/barge.glb"):
		res_path = "res://assets/3d/barge.glb"
	elif name_low.contains("boat") and not name_low.contains("barge") and ResourceLoader.exists("res://assets/3d/boat.glb"):
		res_path = "res://assets/3d/boat.glb"
	var model_low := res_path.to_lower()

	var is_tiny_parcel := name_low.begins_with("fruit:") or name_low.begins_with("eggs:")
	if is_tiny_parcel:
		var twrap := Node3D.new()
		var tmi := MeshInstance3D.new()
		tmi.mesh = _fruit_mesh
		tmi.position.y = 0.14
		tmi.material_override = _fruit_mat if name_low.begins_with("fruit:") else _egg_mat
		tmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		twrap.add_child(tmi)
		return twrap

	var wrapper := Node3D.new()
	var inst: Node3D = null
	if not res_path.is_empty() and ResourceLoader.exists(res_path):
		var packed: PackedScene
		if _glb_cache.has(res_path):
			packed = _glb_cache[res_path]
		else:
			packed = load(res_path) as PackedScene
			if packed != null:
				_glb_cache[res_path] = packed
		if packed != null:
			inst = packed.instantiate() as Node3D

	if inst != null:
		_enhance_materials(inst, is_plant, is_agent, model_low)
		var bb := _compute_aabb(inst)
		var raw_h := maxf(0.05, bb.size.y)
		var target_h := org_height if (is_plant and org_height >= 2.5) else _guess_si_height(name_low, model_low, entity_type)
		var s := clampf(target_h / raw_h, 0.005, 12.0)
		inst.scale = Vector3(s, s, s)
		inst.position.y = -bb.position.y * s
		wrapper.add_child(inst)
	else:
		var mi := MeshInstance3D.new()
		var mat := StandardMaterial3D.new()
		if is_agent:
			var cap := CapsuleMesh.new(); cap.radius = 0.24; cap.height = 1.72
			mi.mesh = cap; mi.position.y = 0.86
			mat.albedo_color = Color("#5a7496")
		elif is_plant:
			var sph := SphereMesh.new(); sph.radius = 2.2; sph.height = 4.2
			mi.mesh = sph; mi.position.y = 4.4
			mat.albedo_color = Color("#4a8c2e")
		elif is_animal:
			var bm := BoxMesh.new(); bm.size = Vector3(0.65, 0.75, 1.2)
			mi.mesh = bm; mi.position.y = 0.42
			mat.albedo_color = Color("#8c6b4a")
		else:
			var bm := BoxMesh.new(); bm.size = Vector3(1.2, 1.2, 1.2)
			mi.mesh = bm; mi.position.y = 0.6
			mat.albedo_color = Color("#a89882")
		mat.roughness = 0.85
		mi.material_override = mat
		wrapper.add_child(mi)

	return wrapper

func sync_from_packed(data: Dictionary, terrain: TerrainRenderer, full_rebuild: bool = false) -> void:
	var count := int(data.get("count", 0))
	var tick := int(data.get("tick", 0))
	if full_rebuild:
		clear_all()

	var ids: PackedStringArray = data["ids"]
	var names: PackedStringArray = data["names"]
	var types: PackedStringArray = data["types"]
	var models: PackedStringArray = data["models"]
	var jobs: PackedStringArray = data["jobs"]
	var activities: PackedStringArray = data["activities"]
	var positions: PackedVector3Array = data["positions"]
	var rotations: PackedVector3Array = data["rotations"]
	var scales: PackedVector3Array = data["scales"]
	var masses: PackedFloat32Array = data["masses"]
	var healths: PackedFloat32Array = data["healths"]
	var heights: PackedFloat32Array = data["heights"]
	var visible_arr: PackedByteArray = data["visible"]

	var now_sec := float(Time.get_ticks_msec()) * 0.001
	var is_new_tick := (tick != _last_sync_tick)
	if is_new_tick:
		if _last_tick_wall_sec > 0.0:
			var dt_wall := now_sec - _last_tick_wall_sec
			if dt_wall > 0.06 and dt_wall < 2.0:
				_tick_period = lerpf(_tick_period, clampf(dt_wall, 0.14, 0.55), 0.35)
		_last_tick_wall_sec = now_sec
		_interp_elapsed = 0.0
	_last_sync_tick = tick

	activity_counts.clear()
	total_entities = count
	var seen := {}
	if full_rebuild:
		_building_centers.clear()

	for i in range(count):
		var id := ids[i]
		seen[id] = true
		var nm := names[i]
		var tp := types[i]
		var mp := models[i]
		var act := activities[i]
		var pos := positions[i]
		var rot := rotations[i]
		var scl := scales[i]
		var vis := int(visible_arr[i]) != 0

		if tp == "agent" and not act.is_empty():
			activity_counts[act] = int(activity_counts.get(act, 0)) + 1

		var key_str := (nm + " " + mp).to_lower()
		var is_struct := (tp == "structure" or tp == "parcel") and (key_str.contains("house") or key_str.contains("hall") or key_str.contains("inn") or key_str.contains("clinic") or key_str.contains("school") or key_str.contains("tower") or key_str.contains("mill") or key_str.contains("market") or key_str.contains("barn") or key_str.contains("cottage") or key_str.contains("hut") or key_str.contains("gate") or key_str.contains("forge") or key_str.contains("bakery") or key_str.contains("courthouse") or key_str.contains("treasury") or key_str.contains("shop") or key_str.contains("smithy") or key_str.contains("shrine") or key_str.contains("watchhouse"))
		var is_small_prop := key_str.contains("fruit:") or key_str.contains("eggs:") or key_str.contains("lantern") or key_str.contains("chair") or key_str.contains("bed") or key_str.contains("wardrobe") or key_str.contains("stove") or key_str.contains("pot") or key_str.contains("table") or key_str.contains("barrel") or key_str.contains("crate") or key_str.contains("bench") or key_str.contains("hay") or key_str.contains("fence") or key_str.contains("cart") or key_str.contains("bonfire") or key_str.contains("log") or key_str.contains("rock") or key_str.contains("anvil") or key_str.contains("loom")
		var skip_building_lod := key_str.contains("farm_plot") or key_str.contains("farmland") or key_str.contains("dock") or key_str.contains("bridge") or key_str.contains("boat") or key_str.contains("barge") or key_str.contains("pier") or key_str.contains("field") or key_str.contains("kiln") or key_str.contains("trash")
		var is_bridge_or_dock := key_str.contains("bridge") or key_str.contains("dock") or key_str.contains("pier")
		var is_market_stall := is_struct and (key_str.contains("stall") or key_str.contains("market_stall"))
		var is_landmark := is_struct and not is_market_stall and (key_str.contains("market") or key_str.contains("town hall") or key_str.contains("townhall") or key_str.contains("courthouse") or key_str.contains("treasury") or key_str.contains("guild") or key_str.contains("mill") or key_str.contains("watchhouse") or key_str.contains("watchtower"))
		var is_tree := tp == "organism" and (key_str.contains("tree") or key_str.contains("oak") or key_str.contains("pine") or key_str.contains("palm") or key_str.contains("birch") or key_str.contains("willow"))
		var is_micro_org := tp == "organism" and (key_str.contains("bacteria") or key_str.contains("virus") or key_str.contains("plankton"))
		var is_tiny_org := tp == "organism" and not is_tree and not is_micro_org and (key_str.contains("grass") or key_str.contains("plant") or key_str.contains("shrub") or key_str.contains("fungi") or key_str.contains("mushroom") or key_str.contains("fern") or key_str.contains("insect") or key_str.contains("ant") or key_str.contains("beetle") or key_str.contains("butterfly") or key_str.contains("frog") or key_str.contains("rat") or key_str.contains("bird") or key_str.contains("chicken"))
		var is_animal := tp == "organism" and not is_tree and not is_micro_org
		var is_boat := key_str.contains("boat") or key_str.contains("barge") or key_str.contains("sailboat")

		if full_rebuild and is_struct and not is_small_prop and not skip_building_lod:
			_building_centers.append(pos)

		if not _entity_nodes.has(id):
			var node := _build_visual(id, nm, tp, mp, heights[i])
			if is_small_prop or is_tiny_org:
				_disable_shadows_recursive(node)
			node.name = "Ent_" + id
			var gy := terrain.sample_height(pos.x, pos.z)
			if tp == "agent" or tp == "organism":
				pos.y = gy
			elif is_bridge_or_dock:
				pos.y = maxf(gy - 0.06, terrain.water_level - 0.15)
			elif (is_struct or skip_building_lod) and not is_boat:
				pos.y = gy - 0.06
			elif (tp == "structure" or tp == "parcel") and not is_boat and absf(pos.y - gy) < 6.0:
				pos.y = gy - 0.06
			node.position = pos
			node.rotation_degrees = rot
			node.scale = Vector3(maxf(0.05, scl.x), maxf(0.05, scl.y), maxf(0.05, scl.z))
			add_child(node)
			_entity_nodes[id] = node
			_prev_pos[id] = pos
			_curr_pos[id] = pos
			_smooth_pos[id] = pos
			_curr_rot[id] = rot
			_curr_scale[id] = scl
			_curr_act[id] = act
			_curr_speed[id] = 0.0
			_smooth_speed[id] = 0.0
			_last_yaw[id] = deg_to_rad(rot.y)
			_entity_meta[id] = {
				"id": id, "name": nm, "type": tp, "model": mp, "job": jobs[i],
				"mass": masses[i], "health": healths[i], "org_height": heights[i],
				"visible": vis, "is_struct": is_struct, "is_small_prop": is_small_prop,
				"skip_building_lod": skip_building_lod, "is_tree": is_tree,
				"is_landmark": is_landmark, "is_market_stall": is_market_stall,
				"is_bridge_or_dock": is_bridge_or_dock,
				"is_micro_org": is_micro_org, "is_tiny_org": is_tiny_org,
				"is_animal": is_animal, "is_boat": is_boat,
			}
			if tp == "agent" or is_animal:
				var anim := CharacterAnimator.new()
				var ph := float(abs(id.hash()) % 628) * 0.01
				var ckey := mp.get_file() if not mp.is_empty() else nm.to_lower()
				if anim.bind(node, ph, is_animal, ckey):
					_animators[id] = anim
		else:
			if is_new_tick:
				# Start next constant-velocity segment from CURRENT visual position (zero snap seam!)
				var vis_p: Vector3 = _smooth_pos.get(id, _curr_pos[id])
				var dist_xz := Vector2(pos.x - vis_p.x, pos.z - vis_p.z).length()
				_prev_pos[id] = vis_p
				_curr_speed[id] = dist_xz / maxf(_tick_period, 0.14)
			if tp == "agent" or tp == "organism":
				pos.y = terrain.sample_height(pos.x, pos.z)
			elif is_bridge_or_dock:
				pos.y = maxf(terrain.sample_height(pos.x, pos.z) - 0.06, terrain.water_level - 0.15)
			elif (is_struct or skip_building_lod) and not is_boat:
				pos.y = terrain.sample_height(pos.x, pos.z) - 0.06
			elif (tp == "structure" or tp == "parcel") and not is_boat:
				var gy2 := terrain.sample_height(pos.x, pos.z)
				if absf(pos.y - gy2) < 6.0:
					pos.y = gy2 - 0.06
			_curr_pos[id] = pos
			_curr_rot[id] = rot
			_curr_scale[id] = scl
			_curr_act[id] = act
			var meta: Dictionary = _entity_meta[id]
			meta["visible"] = vis
			meta["activity"] = act
			meta["health"] = healths[i]

	for id in _entity_nodes.keys():
		if not seen.has(id):
			var n: Node = _entity_nodes[id]
			if is_instance_valid(n):
				n.queue_free()
			_entity_nodes.erase(id)
			_entity_meta.erase(id)
			_animators.erase(id)
			_prev_pos.erase(id)
			_curr_pos.erase(id)
			_smooth_pos.erase(id)
			_curr_rot.erase(id)
			_curr_scale.erase(id)
			_curr_act.erase(id)
			_curr_speed.erase(id)
			_smooth_speed.erase(id)
			_last_yaw.erase(id)

func update_frame(delta: float, cam_pos: Vector3, sim_running: bool, terrain: TerrainRenderer, time_sec: float) -> void:
	# TRUE constant-velocity 1-tick linear snapshot buffering (zero fast-leap-then-brake pulsing!)
	_interp_elapsed += delta
	var alpha := clampf(_interp_elapsed / maxf(_tick_period, 0.14), 0.0, 1.0)
	var spd_k := 1.0 - exp(-5.0 * delta)
	var rot_k := 1.0 - exp(-8.5 * delta)
	var b_idx := 0
	var t_idx := 0
	var a_idx := 0
	var vis_t0 := 0

	var b_cols := [Color("#f0e4d2"), Color("#e6d6be"), Color("#f5ead8"), Color("#dfd0b8")]
	var r_cols := [Color("#b86b4a"), Color("#9a6a52"), Color("#c4764c"), Color("#8e624e")]
	var t_cols := [Color("#72ad44"), Color("#629c3a"), Color("#82ba4e"), Color("#568c32")]
	var a_cols := [Color("#4f6246"), Color("#6b5344"), Color("#3f5266"), Color("#7a5c3c")]

	for id in _entity_nodes.keys():
		var node: Node3D = _entity_nodes[id]
		var meta: Dictionary = _entity_meta[id]
		if not bool(meta["visible"]):
			node.visible = false
			if _animators.has(id):
				(_animators[id] as CharacterAnimator).set_culled(true)
			continue

		var p0: Vector3 = _prev_pos[id]
		var target_p: Vector3 = _curr_pos[id]
		var sp: Vector3 = p0.lerp(target_p, alpha) if sim_running else target_p
		var dist := sp.distance_to(cam_pos)
		if sim_running and dist < 90.0 and (String(meta["type"]) == "agent" or bool(meta["is_animal"])) and (absf(target_p.x - p0.x) + absf(target_p.z - p0.z) > 0.005):
			sp.y = terrain.sample_height(sp.x, sp.z)
		_smooth_pos[id] = sp
		var sm_spd := lerpf(float(_smooth_speed.get(id, 0.0)), float(_curr_speed.get(id, 0.0)), spd_k)
		_smooth_speed[id] = sm_spd

		if bool(meta["is_boat"]):
			var bob := sin(time_sec * 1.5 + sp.x * 0.25) * 0.14 + cos(time_sec * 1.1 + sp.z * 0.19) * 0.08
			sp.y = terrain.water_level + bob - 0.10
			node.rotation.x = sin(time_sec * 1.2 + sp.z * 0.1) * 0.035
			node.rotation.z = cos(time_sec * 1.4 + sp.x * 0.1) * 0.025
		elif String(meta["type"]) == "agent" or bool(meta["is_animal"]):
			var dx := target_p.x - p0.x
			var dz := target_p.z - p0.z
			var yaw_cur: float = float(_last_yaw.get(id, node.rotation.y))
			if sim_running and (dx * dx + dz * dz > 0.02):
				yaw_cur = lerp_angle(yaw_cur, atan2(dx, dz), rot_k)
				_last_yaw[id] = yaw_cur
			node.rotation.y = yaw_cur
		else:
			node.rotation_degrees = _curr_rot[id]

		node.position = sp
		var is_sel: bool = (str(id) == _selected_id)

		if is_sel:
			node.visible = true
			vis_t0 += 1
			if _animators.has(id):
				var sel_anim := _animators[id] as CharacterAnimator
				sel_anim.set_culled(false)
				sel_anim.update_pose(delta, sim_running, sm_spd, String(_curr_act[id]))
		elif bool(meta.get("is_micro_org", false)):
			node.visible = false
			if _animators.has(id):
				(_animators[id] as CharacterAnimator).set_culled(true)
		elif bool(meta.get("is_tiny_org", false)):
			node.visible = dist < 20.0
			if _animators.has(id):
				var tiny_anim := _animators[id] as CharacterAnimator
				tiny_anim.set_culled(not node.visible)
				if node.visible:
					tiny_anim.update_pose(delta, sim_running, sm_spd, String(_curr_act[id]))
			if node.visible: vis_t0 += 1
		elif bool(meta["is_small_prop"]):
			node.visible = dist < 24.0
			if node.visible: vis_t0 += 1
		elif bool(meta["skip_building_lod"]) or bool(meta.get("is_landmark", false)):
			node.visible = dist < 290.0
			if node.visible: vis_t0 += 1
		elif bool(meta.get("is_market_stall", false)):
			node.visible = dist < 190.0
			if node.visible: vis_t0 += 1
		elif bool(meta["is_struct"]):
			if dist < 50.0:
				node.visible = true
				vis_t0 += 1
			elif dist < 1000.0 and b_idx < 400:
				node.visible = false
				var xf := Transform3D(Basis(Vector3.UP, node.rotation.y), sp)
				var h: int = abs(str(id).hash())
				_lod_buildings_mm.multimesh.set_instance_transform(b_idx, xf)
				_lod_buildings_mm.multimesh.set_instance_color(b_idx, b_cols[h % b_cols.size()])
				_lod_roofs_mm.multimesh.set_instance_transform(b_idx, xf)
				_lod_roofs_mm.multimesh.set_instance_color(b_idx, r_cols[h % r_cols.size()])
				b_idx += 1
			else:
				node.visible = false
		elif bool(meta["is_tree"]):
			if dist < 48.0:
				node.visible = true
				vis_t0 += 1
			elif dist < 950.0 and t_idx < 600:
				node.visible = false
				var sc := clampf(float(meta["org_height"]) / 9.6, 0.55, 1.55)
				var xf := Transform3D(Basis(Vector3.UP, node.rotation.y).scaled(Vector3(sc, sc, sc)), sp)
				var h: int = abs(str(id).hash())
				_lod_trees_mm.multimesh.set_instance_transform(t_idx, xf)
				_lod_trees_mm.multimesh.set_instance_color(t_idx, t_cols[h % t_cols.size()])
				_lod_trunks_mm.multimesh.set_instance_transform(t_idx, xf)
				t_idx += 1
			else:
				node.visible = false
		elif String(meta["type"]) == "agent":
			if dist < 36.0:
				node.visible = true
				vis_t0 += 1
				if _animators.has(id):
					var ag_anim := _animators[id] as CharacterAnimator
					ag_anim.set_culled(false)
					ag_anim.update_pose(delta, sim_running, sm_spd, String(_curr_act[id]))
			elif dist < 380.0 and a_idx < 400:
				node.visible = false
				if _animators.has(id):
					(_animators[id] as CharacterAnimator).set_culled(true)
				var xf := Transform3D(Basis.IDENTITY, sp + Vector3(0, 0.85, 0))
				_lod_agents_mm.multimesh.set_instance_transform(a_idx, xf)
				_lod_agents_mm.multimesh.set_instance_color(a_idx, a_cols[abs(id.hash()) % a_cols.size()])
				a_idx += 1
			else:
				node.visible = false
				if _animators.has(id):
					(_animators[id] as CharacterAnimator).set_culled(true)
		else:
			node.visible = dist < 72.0
			if _animators.has(id):
				var oth_anim := _animators[id] as CharacterAnimator
				oth_anim.set_culled(not node.visible)
				if node.visible:
					oth_anim.update_pose(delta, sim_running, sm_spd, String(_curr_act[id]))
			if node.visible:
				vis_t0 += 1

	_lod_buildings_mm.multimesh.visible_instance_count = b_idx
	_lod_roofs_mm.multimesh.visible_instance_count = b_idx
	_lod_trees_mm.multimesh.visible_instance_count = t_idx
	_lod_trunks_mm.multimesh.visible_instance_count = t_idx
	_lod_agents_mm.multimesh.visible_instance_count = a_idx
	lod_counts = {"buildings": b_idx, "trees": t_idx, "agents": a_idx, "visible_tier0": vis_t0}

func set_selected(id: String) -> void:
	_selected_id = id

func get_entity_pos(id: String) -> Vector3:
	return _smooth_pos.get(id, _curr_pos.get(id, Vector3.ZERO))

func get_rig_info(id: String) -> Dictionary:
	if not _animators.has(id):
		return {"ok": false, "error": "Entity has no Skeleton3D / AnimationPlayer"}
	var info: Dictionary = (_animators[id] as CharacterAnimator).get_anim_info()
	info["ok"] = true
	info["id"] = id
	info["name"] = String(_entity_meta[id]["name"])
	return info

func preview_anim(id: String, clip_name: String, speed: float = 1.0, paused: bool = false) -> bool:
	if not _animators.has(id):
		return false
	(_animators[id] as CharacterAnimator).set_preview(clip_name, speed, paused)
	return true

func seek_anim(id: String, t_norm: float) -> void:
	if _animators.has(id):
		(_animators[id] as CharacterAnimator).seek_normalized(t_norm)

func clear_anim_preview(id: String) -> void:
	if _animators.has(id):
		(_animators[id] as CharacterAnimator).clear_preview()

func get_rigged_entity_ids() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for id in _animators.keys():
		var m: Dictionary = _entity_meta[id]
		var an: CharacterAnimator = _animators[id]
		out.append({
			"id": str(id),
			"name": String(m["name"]),
			"type": "animal" if an.is_animal else "human",
			"clips": an.clip_list.size(),
		})
	return out

func pick_nearest(ray_origin: Vector3, ray_dir: Vector3, max_dist: float = 180.0) -> String:
	var dir := ray_dir.normalized()
	var best_id := ""
	var best_t := max_dist
	for id in _entity_nodes.keys():
		var node: Node3D = _entity_nodes[id]
		if not is_instance_valid(node) or not node.visible:
			continue
		var center := node.global_position + Vector3(0.0, 1.0, 0.0)
		var to_c := center - ray_origin
		var t := to_c.dot(dir)
		if t < 0.5 or t > best_t:
			continue
		var closest := ray_origin + dir * t
		var d_sq := closest.distance_squared_to(center)
		var radius := maxf(1.2, t * 0.035)
		if d_sq <= radius * radius:
			best_t = t
			best_id = str(id)
	return best_id

func get_first_agent_pos() -> Dictionary:
	for id in _entity_meta.keys():
		if String(_entity_meta[id]["type"]) == "agent":
			var n: Node3D = _entity_nodes[id]
			var walk_b := 0.0
			var clip := ""
			if _animators.has(id):
				var a := _animators[id] as CharacterAnimator
				walk_b = a.walk_blend
				clip = a.current_clip
			return {"ok": true, "id": id, "pos": [n.global_position.x, n.global_position.y, n.global_position.z], "walk_blend": walk_b, "clip": clip}
	return {"ok": false}

func inspect_anim() -> Dictionary:
	var max_hand := 0.0
	var max_foot := 0.0
	var best_stride_score := -1.0
	var best_fallback_ha := -1.0
	var best_pos := [534.0, 5.2, 606.0]
	var best_yaw := 0.0
	var fallback_pos := [534.0, 5.2, 606.0]
	var fallback_yaw := 0.0
	var human_anims := 0
	var animal_anims := 0
	var human_clips := 0
	var samples := []
	for id in _animators.keys():
		var anim: CharacterAnimator = _animators[id]
		var n: Node3D = _entity_nodes[id]
		if anim.is_animal:
			animal_anims += 1
		else:
			human_anims += 1
			human_clips = maxi(human_clips, anim.clip_list.size())
		var ha := anim.max_hand_arc()
		var fa := anim.max_foot_arc()
		if ha > max_hand:
			max_hand = ha
		max_foot = maxf(max_foot, fa)
		if anim.is_animal or not is_instance_valid(n) or not n.visible:
			continue
		var sm_spd := float(_smooth_speed.get(id, 0.0))
		var is_striding := (anim.current_clip == "Walk" or anim.current_clip == "Jog_Fwd" or anim.current_clip == "Sprint" or anim.current_clip == "Run" or anim.current_clip == "Push" or anim.current_clip == "Carry") and sm_spd > 0.55
		if is_striding:
			var sc := ha + fa
			if sc > best_stride_score:
				best_stride_score = sc
				best_pos = [n.global_position.x, n.global_position.y, n.global_position.z]
				best_yaw = n.rotation.y
		if ha > best_fallback_ha:
			best_fallback_ha = ha
			fallback_pos = [n.global_position.x, n.global_position.y, n.global_position.z]
			fallback_yaw = n.rotation.y
		if samples.size() < 12 and (ha > 0.01 or sm_spd > 0.05):
			samples.append({
				"id": id,
				"name": String(_entity_meta[id]["name"]),
				"activity": String(_curr_act.get(id, "")),
				"clip": anim.current_clip,
				"speed_mps": snappedf(sm_spd, 0.01),
				"hand_arc_m": snappedf(ha, 0.001),
				"foot_arc_m": snappedf(fa, 0.001),
			})
	if best_stride_score < 0.0:
		best_pos = fallback_pos
		best_yaw = fallback_yaw
	return {
		"ok": true,
		"animator_count": _animators.size(),
		"human_animators": human_anims,
		"animal_animators": animal_anims,
		"human_clips": human_clips,
		"max_hand_swing_arc_m": snappedf(max_hand, 0.001),
		"max_foot_swing_arc_m": snappedf(max_foot, 0.001),
		"best_mover_pos": best_pos,
		"best_mover_yaw": snappedf(best_yaw, 0.001),
		"activity_counts": activity_counts,
		"samples": samples,
	}

func get_hierarchy_items(limit: int = 320) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for id in _entity_meta.keys():
		var m: Dictionary = _entity_meta[id]
		out.append({
			"id": id,
			"name": String(m["name"]),
			"type": String(m["type"]),
			"job": String(m["job"]),
			"is_tree": bool(m["is_tree"]),
			"is_animal": bool(m["is_animal"]),
			"is_small_prop": bool(m["is_small_prop"]),
		})
		if out.size() >= limit:
			break
	return out
