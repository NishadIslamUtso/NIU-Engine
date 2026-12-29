extends Node3D
class_name EntityManager

var _glb_cache: Dictionary = {}
var _entity_nodes: Dictionary = {}
var _entity_meta: Dictionary = {}
var _animators: Dictionary = {}
var _prev_pos: Dictionary = {}
var _curr_pos: Dictionary = {}
var _curr_rot: Dictionary = {}
var _curr_scale: Dictionary = {}
var _curr_act: Dictionary = {}
var _curr_speed: Dictionary = {}
var _interp_alpha: float = 1.0
var _last_sync_tick: int = -1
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
	"boat": 1.65, "barge": 2.1, "dock": 1.2, "bridge": 3.2,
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

func _setup_lod_multimeshes() -> void:
	# Distant buildings (textured plaster walls + clay roof tiles)
	var wall_mesh := BoxMesh.new()
	wall_mesh.size = Vector3(6.6, 5.2, 5.4)
	wall_mesh.surface_set_material(0, _make_lod_mat(Color(0.92, 0.88, 0.82), 0.90, "plaster", 0.34))
	_lod_buildings_mm = _create_mm("LodBuildings", wall_mesh, 400)

	var roof_mesh := PrismMesh.new()
	roof_mesh.size = Vector3(7.4, 2.8, 6.2)
	roof_mesh.surface_set_material(0, _make_lod_mat(Color(1.0, 0.86, 0.74), 0.84, "rooftiles", 0.42))
	_lod_roofs_mm = _create_mm("LodBuildingRoofs", roof_mesh, 400)

	# Albion-style smooth 3-lobe canopy + textured bark trunk
	var canopy_mesh := _make_albion_canopy_mesh()
	canopy_mesh.surface_set_material(0, _make_lod_mat(Color(0.84, 0.94, 0.78), 0.86, "grass", 0.55))
	_lod_trees_mm = _create_mm("LodTrees", canopy_mesh, 600)

	var trunk_mesh := CylinderMesh.new()
	trunk_mesh.top_radius = 0.22
	trunk_mesh.bottom_radius = 0.36
	trunk_mesh.height = 4.6
	trunk_mesh.radial_segments = 6
	trunk_mesh.surface_set_material(0, _make_lod_mat(Color(0.76, 0.64, 0.52), 0.92, "wood", 0.65))
	_lod_trunks_mm = _create_mm("LodTreeTrunks", trunk_mesh, 600)

	# Distant human agent capsules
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

func _make_albion_canopy_mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	var s1 := SphereMesh.new(); s1.radius = 2.6; s1.height = 4.2; s1.radial_segments = 8; s1.rings = 5
	var s2 := SphereMesh.new(); s2.radius = 1.9; s2.height = 3.1; s2.radial_segments = 7; s2.rings = 4
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.append_from(s1, 0, Transform3D(Basis.IDENTITY, Vector3(0.0, 5.8, 0.0)))
	st.append_from(s2, 0, Transform3D(Basis.IDENTITY, Vector3(1.4, 5.0, 0.9)))
	st.append_from(s2, 0, Transform3D(Basis.IDENTITY, Vector3(-1.3, 5.2, -0.8)))
	return st.commit()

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
	_curr_rot.clear()
	_curr_scale.clear()
	_curr_act.clear()
	_curr_speed.clear()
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

func _apply_pbr_detail(sm: StandardMaterial3D, tex_id: String, scale_uv: float, rough_floor: float, norm_scale: float, use_albedo: bool = true, _has_tangents: bool = false) -> void:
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
			sm.albedo_color = Color(1.45, 0.85, 0.68) if (orig_c.r > orig_c.g * 1.4) else Color(1.15, 1.12, 1.08)
		else:
			var tint_lift := 0.85 if (tex_id == "wood" or tex_id == "stonewall" or tex_id == "bark") else 0.72
			sm.albedo_color = orig_c.lerp(Color.WHITE, tint_lift)
	if tex_id != "metal":
		# Quaternius GLBs export metallic=0.4 on wood/stone/plaster/roof; force dielectric PBR!
		sm.metallic = 0.0
	# World-space triplanar UVs don't share mesh-space tangent basis, and skipping
	# 3-way triplanar normal/roughness taps cuts overview fragment bandwidth dramatically.
	sm.normal_enabled = false
	sm.roughness = maxf(rough_floor, 0.42 if tex_id == "metal" else 0.82)
	var _unused_n := norm_scale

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
								_apply_pbr_detail(sm, "bark", 0.75, 0.90, 0.75, true, false)
							else:
								sm.albedo_color = Color("#4a8a2e").lerp(c, 0.35)
								_apply_pbr_detail(sm, "foliage", 0.95, 0.78, 0.42, false, false)
								sm.backlight_enabled = true
								sm.backlight = Color(0.24, 0.38, 0.14)
						elif is_agent:
							# Keep skin clean & warm (no noisy cloth normal on faces/hands)
							if key.contains("skin") or key.contains("face") or key.contains("head") or key.contains("hand"):
								sm.roughness = 0.68
								sm.metallic = 0.0
							elif key.contains("boot") or key.contains("shoe") or key.contains("belt") or key.contains("leather") or (lum < 0.18 and c.r >= c.b):
								_apply_pbr_detail(sm, "leather", 1.8, 0.65, 0.38, false, false)
							else:
								_apply_pbr_detail(sm, "fabric", 2.2, 0.84, 0.32, false, false)
						else:
							# Buildings, stalls, walls, boats, and props — explicit names FIRST, color heuristics last
							if key.contains("metal") or key.contains("iron") or key.contains("steel") or key.contains("anvil") or key.contains("lantern"):
								_apply_pbr_detail(sm, "metal", 0.75, 0.42, 0.55, false, false)
								sm.metallic = 0.72
								sm.roughness = 0.44
							elif key.contains("wood") or key.contains("beam") or key.contains("door") or key.contains("plank") or key.contains("fence") or key.contains("cart") or key.contains("crate") or key.contains("barrel") or key.contains("dock") or key.contains("boat"):
								_apply_pbr_detail(sm, "painted_wood", 0.55, 0.84, 0.65, true, false)
							elif key.contains("roof") or key.contains("shingle") or key.contains("tile"):
								var rtex := "thatch" if (model_low.contains("hut") or model_low.contains("barn") or model_low.contains("stable") or model_low.contains("mill")) else "rooftiles"
								_apply_pbr_detail(sm, rtex, 0.42, 0.82, 0.72, true, false)
							elif key.contains("stone") or key.contains("brick") or key.contains("chimney") or key.contains("foundation") or key.contains("well") or key.contains("tower"):
								_apply_pbr_detail(sm, "stonewall", 0.35, 0.86, 0.78, true, false)
							elif key.contains("plaster") or key.contains("white") or key.contains("beige") or key.contains("wall") or lum >= 0.60:
								_apply_pbr_detail(sm, "plaster", 0.34, 0.88, 0.52, true, false)
							elif sat < 0.14:
								_apply_pbr_detail(sm, "stonewall", 0.38, 0.86, 0.62, true, false)
							elif c.r > c.g * 1.65 and c.r > c.b * 2.0:
								_apply_pbr_detail(sm, "rooftiles", 0.42, 0.82, 0.72, true, false)
							else:
								_apply_pbr_detail(sm, "painted_wood", 0.55, 0.84, 0.65, true, false)
					else:
						sm.roughness = maxf(0.50, sm.roughness)
						sm.metallic = minf(sm.metallic, 0.15)
					_enhanced_mat_cache[cache_key] = sm
					mi.set_surface_override_material(s, sm)
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if is_plant else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	for ch in node.get_children():
		_enhance_materials(ch, is_plant, is_agent, model_low)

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
	if res_path.is_empty():
		res_path = _fallback_glb_for(id_str, name_low, entity_type, is_plant)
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
		# Clean procedural fallback (boats, stalls, crates, organisms without GLB)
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
		elif name_low.contains("boat") or name_low.contains("barge"):
			var bm := BoxMesh.new(); bm.size = Vector3(2.2, 0.8, 5.4)
			mi.mesh = bm; mi.position.y = 0.4
			mat.albedo_color = Color("#6e4b2e")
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

	var is_new_tick := (tick != _last_sync_tick)
	_last_sync_tick = tick
	if is_new_tick:
		_interp_alpha = 0.0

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

		var nm_low := nm.to_lower()
		var key_str := (nm + " " + mp).to_lower()
		var is_struct := (tp == "structure" or tp == "parcel") and (key_str.contains("house") or key_str.contains("hall") or key_str.contains("inn") or key_str.contains("clinic") or key_str.contains("school") or key_str.contains("tower") or key_str.contains("mill") or key_str.contains("market") or key_str.contains("barn") or key_str.contains("cottage") or key_str.contains("hut") or key_str.contains("gate") or key_str.contains("forge") or key_str.contains("bakery") or key_str.contains("courthouse") or key_str.contains("treasury") or key_str.contains("shop") or key_str.contains("smithy") or key_str.contains("shrine") or key_str.contains("watchhouse"))
		var is_small_prop := key_str.contains("fruit:") or key_str.contains("eggs:") or key_str.contains("lantern") or key_str.contains("chair") or key_str.contains("bed") or key_str.contains("wardrobe") or key_str.contains("stove") or key_str.contains("pot") or key_str.contains("table") or key_str.contains("barrel") or key_str.contains("crate") or key_str.contains("bench") or key_str.contains("hay") or key_str.contains("fence") or key_str.contains("cart") or key_str.contains("bonfire") or key_str.contains("log") or key_str.contains("rock") or key_str.contains("anvil") or key_str.contains("loom")
		var skip_building_lod := key_str.contains("farm_plot") or key_str.contains("farmland") or key_str.contains("dock") or key_str.contains("bridge") or key_str.contains("boat") or key_str.contains("barge") or key_str.contains("pier") or key_str.contains("field") or key_str.contains("kiln") or key_str.contains("trash")
		var is_tree := tp == "organism" and heights[i] >= 2.8
		var is_boat := key_str.contains("boat") or key_str.contains("barge")

		if full_rebuild and is_struct and not is_small_prop and not skip_building_lod:
			_building_centers.append(pos)

		if not _entity_nodes.has(id):
			var node := _build_visual(id, nm, tp, mp, heights[i])
			node.name = "Ent_" + id
			# Ground non-boat entities onto terrain cleanly on creation
			var gy := terrain.sample_height(pos.x, pos.z)
			if tp == "agent" or tp == "organism":
				pos.y = gy
			elif (tp == "structure" or tp == "parcel") and not is_boat and absf(pos.y - gy) < 6.0:
				pos.y = gy - 0.06
			node.position = pos
			node.rotation_degrees = rot
			node.scale = Vector3(maxf(0.05, scl.x), maxf(0.05, scl.y), maxf(0.05, scl.z))
			add_child(node)
			_entity_nodes[id] = node
			_prev_pos[id] = pos
			_curr_pos[id] = pos
			_curr_rot[id] = rot
			_curr_scale[id] = scl
			_curr_act[id] = act
			_curr_speed[id] = 0.0
			_entity_meta[id] = {
				"id": id, "name": nm, "type": tp, "model": mp, "job": jobs[i],
				"mass": masses[i], "health": healths[i], "org_height": heights[i],
				"visible": vis, "is_struct": is_struct, "is_small_prop": is_small_prop,
				"skip_building_lod": skip_building_lod, "is_tree": is_tree, "is_boat": is_boat,
			}
			if tp == "agent":
				var anim := CharacterAnimator.new()
				var ph := float(abs(id.hash()) % 628) * 0.01
				if anim.bind(node, ph):
					_animators[id] = anim
		else:
			if is_new_tick:
				var prev: Vector3 = _curr_pos[id]
				var dist_xz := Vector2(pos.x - prev.x, pos.z - prev.z).length()
				_prev_pos[id] = prev
				_curr_speed[id] = dist_xz / 0.25 # matches 4 ticks/sec at 1x
			if tp == "agent" or tp == "organism":
				pos.y = terrain.sample_height(pos.x, pos.z)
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

	# Clean despawned entities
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
			_curr_rot.erase(id)
			_curr_scale.erase(id)
			_curr_act.erase(id)
			_curr_speed.erase(id)

func update_frame(delta: float, cam_pos: Vector3, sim_running: bool, terrain: TerrainRenderer, time_sec: float) -> void:
	_interp_alpha = minf(1.0, _interp_alpha + delta * 4.0)
	var b_idx := 0
	var t_idx := 0
	var a_idx := 0
	var vis_t0 := 0

	var b_cols := [Color("#c6b396"), Color("#b8a384"), Color("#d0be9f"), Color("#ae9a7c")]
	var r_cols := [Color("#9e5b3f"), Color("#7a6558"), Color("#b06844"), Color("#6f5c52")]
	var t_cols := [Color("#5c9a36"), Color("#4d8a2d"), Color("#6ca840"), Color("#447c28")]
	var a_cols := [Color("#4f6246"), Color("#6b5344"), Color("#3f5266"), Color("#7a5c3c")]

	for id in _entity_nodes.keys():
		var node: Node3D = _entity_nodes[id]
		var meta: Dictionary = _entity_meta[id]
		if not bool(meta["visible"]):
			node.visible = false
			continue

		var p0: Vector3 = _prev_pos[id]
		var p1: Vector3 = _curr_pos[id]
		var ip := p0.lerp(p1, _interp_alpha)
		if bool(meta["is_boat"]):
			var bob := sin(time_sec * 1.6 + ip.x * 0.25) * 0.14 + cos(time_sec * 1.1 + ip.z * 0.19) * 0.08
			ip.y = terrain.water_level + bob - 0.12
			node.rotation.x = sin(time_sec * 1.2 + ip.z * 0.1) * 0.04
			node.rotation.z = cos(time_sec * 1.4 + ip.x * 0.1) * 0.03
		else:
			var dx := p1.x - p0.x
			var dz := p1.z - p0.z
			if dx * dx + dz * dz > 0.002 and String(meta["type"]) == "agent":
				var target_yaw := atan2(dx, dz)
				node.rotation.y = lerp_angle(node.rotation.y, target_yaw, clampf(delta * 8.0, 0.0, 1.0))
			else:
				node.rotation_degrees = _curr_rot[id]

		node.position = ip
		var dist := ip.distance_to(cam_pos)
		var is_sel: bool = (str(id) == _selected_id)

		# 3-Tier GPU MultiMesh LOD
		if is_sel:
			node.visible = true
			vis_t0 += 1
		elif bool(meta["is_small_prop"]):
			node.visible = dist < 28.0
			if node.visible: vis_t0 += 1
		elif bool(meta["skip_building_lod"]):
			node.visible = dist < 260.0
			if node.visible: vis_t0 += 1
		elif bool(meta["is_struct"]):
			if dist < 72.0:
				node.visible = true
				vis_t0 += 1
			elif dist < 900.0 and b_idx < 400:
				node.visible = false
				var xf := Transform3D(Basis(Vector3.UP, node.rotation.y), ip + Vector3(0, 2.6, 0))
				var rxf := Transform3D(Basis(Vector3.UP, node.rotation.y), ip + Vector3(0, 6.6, 0))
				var h: int = abs(str(id).hash())
				_lod_buildings_mm.multimesh.set_instance_transform(b_idx, xf)
				_lod_buildings_mm.multimesh.set_instance_color(b_idx, b_cols[h % b_cols.size()])
				_lod_roofs_mm.multimesh.set_instance_transform(b_idx, rxf)
				_lod_roofs_mm.multimesh.set_instance_color(b_idx, r_cols[h % r_cols.size()])
				b_idx += 1
			else:
				node.visible = false
		elif bool(meta["is_tree"]):
			if dist < 62.0:
				node.visible = true
				vis_t0 += 1
			elif dist < 850.0 and t_idx < 600:
				node.visible = false
				var sc := clampf(float(meta["org_height"]) / 9.5, 0.55, 1.55)
				var xf := Transform3D(Basis(Vector3.UP, node.rotation.y).scaled(Vector3(sc, sc, sc)), ip)
				var h: int = abs(str(id).hash())
				_lod_trees_mm.multimesh.set_instance_transform(t_idx, xf)
				_lod_trees_mm.multimesh.set_instance_color(t_idx, t_cols[h % t_cols.size()])
				_lod_trunks_mm.multimesh.set_instance_transform(t_idx, xf * Transform3D(Basis.IDENTITY, Vector3(0, 2.2, 0)))
				t_idx += 1
			else:
				node.visible = false
		elif String(meta["type"]) == "agent":
			if dist < 42.0:
				node.visible = true
				vis_t0 += 1
				if _animators.has(id):
					var anim: CharacterAnimator = _animators[id]
					anim.update_pose(delta, sim_running, float(_curr_speed[id]), String(_curr_act[id]))
			elif dist < 340.0 and a_idx < 400:
				node.visible = false
				var xf := Transform3D(Basis.IDENTITY, ip + Vector3(0, 0.85, 0))
				_lod_agents_mm.multimesh.set_instance_transform(a_idx, xf)
				_lod_agents_mm.multimesh.set_instance_color(a_idx, a_cols[abs(id.hash()) % a_cols.size()])
				a_idx += 1
			else:
				node.visible = false
		else:
			node.visible = dist < 140.0
			if node.visible: vis_t0 += 1

	_lod_buildings_mm.multimesh.visible_instance_count = b_idx
	_lod_roofs_mm.multimesh.visible_instance_count = b_idx
	_lod_trees_mm.multimesh.visible_instance_count = t_idx
	_lod_trunks_mm.multimesh.visible_instance_count = t_idx
	_lod_agents_mm.multimesh.visible_instance_count = a_idx
	lod_counts = {"buildings": b_idx, "trees": t_idx, "agents": a_idx, "visible_tier0": vis_t0}

func set_selected(id: String) -> void:
	_selected_id = id

func get_entity_pos(id: String) -> Vector3:
	return _curr_pos.get(id, Vector3.ZERO)

func pick_nearest(ray_origin: Vector3, ray_dir: Vector3, max_dist: float = 160.0) -> String:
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
			if _animators.has(id):
				walk_b = (_animators[id] as CharacterAnimator).walk_blend
			return {"ok": true, "id": id, "pos": [n.global_position.x, n.global_position.y, n.global_position.z], "walk_blend": walk_b}
	return {"ok": false}

func inspect_anim() -> Dictionary:
	var max_hand := 0.0
	var max_foot := 0.0
	var samples := []
	var best_pos := [534.0, 5.2, 606.0]
	for id in _animators.keys():
		var anim: CharacterAnimator = _animators[id]
		var ha := anim.max_hand_arc()
		var fa := anim.max_foot_arc()
		if ha > max_hand:
			max_hand = ha
			var n: Node3D = _entity_nodes[id]
			best_pos = [n.global_position.x, n.global_position.y, n.global_position.z]
		max_foot = maxf(max_foot, fa)
		if samples.size() < 12 and (ha > 0.01 or float(_curr_speed.get(id, 0.0)) > 0.05):
			samples.append({
				"id": id,
				"name": String(_entity_meta[id]["name"]),
				"activity": String(_curr_act.get(id, "")),
				"speed_mps": snappedf(float(_curr_speed.get(id, 0.0)), 0.01),
				"hand_arc_m": snappedf(ha, 0.001),
				"foot_arc_m": snappedf(fa, 0.001),
			})
	return {
		"ok": true,
		"animator_count": _animators.size(),
		"max_hand_swing_arc_m": snappedf(max_hand, 0.001),
		"max_foot_swing_arc_m": snappedf(max_foot, 0.001),
		"best_mover_pos": best_pos,
		"activity_counts": activity_counts,
		"samples": samples,
	}

func get_hierarchy_items(limit: int = 180) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for id in _entity_meta.keys():
		var m: Dictionary = _entity_meta[id]
		out.append({"id": id, "name": String(m["name"]), "type": String(m["type"]), "job": String(m["job"])})
		if out.size() >= limit:
			break
	return out
