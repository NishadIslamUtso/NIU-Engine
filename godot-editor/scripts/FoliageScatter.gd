extends Node3D
class_name FoliageScatter

var counts: Dictionary = {"grass": 0, "wildflowers": 0, "wheat": 0, "rocks": 0, "reeds": 0}
var _layers: Array[MultiMeshInstance3D] = []

func clear_all() -> void:
	for mm in _layers:
		mm.queue_free()
	_layers.clear()
	counts = {"grass": 0, "wildflowers": 0, "wheat": 0, "rocks": 0, "reeds": 0}

func rebuild(terrain: TerrainRenderer, building_centers: Array[Vector3]) -> void:
	clear_all()
	if terrain.grid_w < 8 or terrain.grid_d < 8:
		return

	var rng := RandomNumberGenerator.new()
	rng.seed = 918273
	var cs := terrain.cell_size_m
	var tc := Vector2(534.0, 606.0)
	if building_centers.size() > 0:
		var sx := 0.0
		var sz := 0.0
		for bc in building_centers:
			sx += bc.x
			sz += bc.z
		tc = Vector2(sx / float(building_centers.size()), sz / float(building_centers.size()))

	var grass_cells: Array[Dictionary] = []
	var wheat_pts: Array[Transform3D] = []
	var wheat_cols: Array[Color] = []
	var rock_pts: Array[Transform3D] = []
	var rock_cols: Array[Color] = []
	var reed_pts: Array[Transform3D] = []
	var reed_cols: Array[Color] = []

	var rock_pal := [Color("#767c85"), Color("#646a73"), Color("#878b93")]
	var reed_pal := [Color("#4e7834"), Color("#648c40"), Color("#42692d")]
	var wheat_pal := [Color("#c9962b"), Color("#d8a938"), Color("#b88622"), Color("#e3b644")]
	var grass_pal := [Color("#4b882e"), Color("#5d9b37"), Color("#3e7425"), Color("#6dae42")]
	var flower_pal := [Color("#f4d64e"), Color("#c396f0"), Color("#fff7dc"), Color("#ee6d54")]

	for gz in range(terrain.grid_d):
		for gx in range(terrain.grid_w):
			var idx := gz * terrain.grid_w + gx
			var h := terrain.heights[idx]
			if terrain.has_water and h < terrain.water_level + 0.15:
				continue
			var mat_id := int(terrain.materials[idx])
			var wx := (float(terrain.origin_x + gx) + 0.5) * cs
			var wz := (float(terrain.origin_z + gz) + 0.5) * cs

			if mat_id == 6: # Grass
				var d := Vector2(wx, wz).distance_to(tc)
				if d < 520.0:
					grass_cells.append({"x": wx, "z": wz, "d": d})
			elif mat_id == 8 and wheat_pts.size() < 4800: # Farmland -> crisp golden wheat rows
				for r in range(4):
					for c in range(4):
						if wheat_pts.size() >= 4800:
							break
						var px := wx + ((float(r) / 3.0) - 0.5) * cs * 0.82 + (rng.randf() - 0.5) * 0.32
						var pz := wz + ((float(c) / 3.0) - 0.5) * cs * 0.78 + (rng.randf() - 0.5) * 0.42
						var py := terrain.sample_height(px, pz)
						if terrain.has_water and py < terrain.water_level + 0.55:
							continue
						var s := 0.90 + rng.randf() * 0.42
						var xf := Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s, s)), Vector3(px, py, pz))
						wheat_pts.append(xf)
						wheat_cols.append(wheat_pal[wheat_pts.size() % wheat_pal.size()])
			elif (mat_id == 3 or mat_id == 7) and rock_pts.size() < 600 and rng.randf() < 0.32:
				var px := wx + (rng.randf() - 0.5) * cs * 0.85
				var pz := wz + (rng.randf() - 0.5) * cs * 0.85
				var py := terrain.sample_height(px, pz)
				var s := 0.55 + rng.randf() * 1.35
				var xf := Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s * 1.2, s * 0.72, s)), Vector3(px, py + 0.14 * s, pz))
				rock_pts.append(xf)
				rock_cols.append(rock_pal[rock_pts.size() % rock_pal.size()])
			elif (mat_id == 5 or mat_id == 2) and h < terrain.water_level + 3.4 and reed_pts.size() < 650:
				for _k in range(3):
					if reed_pts.size() >= 650:
						break
					var px := wx + (rng.randf() - 0.5) * cs * 0.85
					var pz := wz + (rng.randf() - 0.5) * cs * 0.85
					var py := terrain.sample_height(px, pz)
					var s := 0.8 + rng.randf() * 0.8
					var xf := Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s, s)), Vector3(px, py, pz))
					reed_pts.append(xf)
					reed_cols.append(reed_pal[reed_pts.size() % reed_pal.size()])

	grass_cells.sort_custom(func(a, b): return a["d"] < b["d"])
	var grass_pts: Array[Transform3D] = []
	var grass_cols: Array[Color] = []
	var flower_pts: Array[Transform3D] = []
	var flower_cols: Array[Color] = []

	for gc in grass_cells:
		if grass_pts.size() >= 24000:
			break
		var n_tufts := 18 if gc["d"] < 260.0 else 5
		for _k in range(n_tufts):
			if grass_pts.size() >= 24000:
				break
			var px: float = gc["x"] + (rng.randf() - 0.5) * cs * 0.98
			var pz: float = gc["z"] + (rng.randf() - 0.5) * cs * 0.98
			if _near_building(px, pz, building_centers, 5.2):
				continue
			var py := terrain.sample_height(px, pz)
			if terrain.has_water and py < terrain.water_level + 0.45:
				continue
			var s := 0.78 + rng.randf() * 0.78
			grass_pts.append(Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s, s)), Vector3(px, py, pz)))
			grass_cols.append(grass_pal[grass_pts.size() % grass_pal.size()])
		if gc["d"] < 260.0 and flower_pts.size() < 1500 and rng.randf() < 0.44:
			var cx: float = gc["x"] + (rng.randf() - 0.5) * cs * 0.7
			var cz: float = gc["z"] + (rng.randf() - 0.5) * cs * 0.7
			for _f in range(3):
				if flower_pts.size() >= 1500:
					break
				var fx := cx + (rng.randf() - 0.5) * 3.0
				var fz := cz + (rng.randf() - 0.5) * 3.0
				if _near_building(fx, fz, building_centers, 5.2):
					continue
				var fy := terrain.sample_height(fx, fz)
				if terrain.has_water and fy < terrain.water_level + 0.45:
					continue
				var s := 0.75 + rng.randf() * 0.5
				flower_pts.append(Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s, s)), Vector3(fx, fy, fz)))
				flower_cols.append(flower_pal[flower_pts.size() % flower_pal.size()])

	_spawn_layer("GrassTufts", _make_crossed_tuft_mesh(0.64, 0.60, 0.16, 3), _make_wind_mat(Color("#366622"), Color("#7fc242"), 0.15, 2.0, 0.60, true), grass_pts, grass_cols)
	_spawn_layer("Wildflowers", _make_flower_mesh(), _make_wind_mat(Color("#f4ead4"), Color("#ffffff"), 0.10, 2.2, 0.52, true), flower_pts, flower_cols)
	_spawn_layer("WheatSheaves", _make_crossed_tuft_mesh(0.58, 0.98, 0.26, 3), _make_wind_mat(Color("#8c6a1e"), Color("#ebbf48"), 0.22, 1.7, 0.98, true), wheat_pts, wheat_cols)

	var rock_mat := StandardMaterial3D.new()
	rock_mat.roughness = 0.88
	rock_mat.metallic = 0.04
	rock_mat.vertex_color_use_as_albedo = true
	var rock_mesh := SphereMesh.new()
	rock_mesh.radius = 0.52
	rock_mesh.height = 0.92
	rock_mesh.radial_segments = 6
	rock_mesh.rings = 3
	_spawn_layer("TerrainRocks", rock_mesh, rock_mat, rock_pts, rock_cols)

	_spawn_layer("RiverReeds", _make_crossed_tuft_mesh(0.24, 1.45, 0.16), _make_wind_mat(Color("#355524"), Color("#6b9944"), 0.20, 1.5, 1.45, true), reed_pts, reed_cols)

	counts = {
		"grass": grass_pts.size(),
		"wildflowers": flower_pts.size(),
		"wheat": wheat_pts.size(),
		"rocks": rock_pts.size(),
		"reeds": reed_pts.size(),
	}

func _near_building(px: float, pz: float, centers: Array[Vector3], pad: float) -> bool:
	var pad_sq := pad * pad
	for bc in centers:
		var dx := px - bc.x
		var dz := pz - bc.z
		if dx * dx + dz * dz < pad_sq:
			return true
	return false

func _make_crossed_tuft_mesh(w: float, h: float, tip_scale: float, blades: int = 3) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var hw := w * 0.5
	var htw := hw * tip_scale
	for i in range(blades):
		var ang := float(i) * (PI / float(blades))
		var ca := cos(ang)
		var sa := sin(ang)
		var n := Vector3(-sa, 0.28, ca).normalized()
		var lean := 0.08 * h * (1.0 if (i % 2 == 0) else -1.0)
		var p0 := Vector3(-hw * ca, 0.0, -hw * sa)
		var p1 := Vector3(hw * ca, 0.0, hw * sa)
		var p2 := Vector3(htw * ca - sa * lean, h, htw * sa + ca * lean)
		var p3 := Vector3(-htw * ca - sa * lean, h, -htw * sa + ca * lean)
		st.set_normal(n); st.add_vertex(p0)
		st.set_normal(n); st.add_vertex(p1)
		st.set_normal(n); st.add_vertex(p2)
		st.set_normal(n); st.add_vertex(p0)
		st.set_normal(n); st.add_vertex(p2)
		st.set_normal(n); st.add_vertex(p3)
	return st.commit()

func _make_flower_mesh() -> SphereMesh:
	var sm := SphereMesh.new()
	sm.radius = 0.14
	sm.height = 0.14
	sm.radial_segments = 5
	sm.rings = 2
	return sm

func _make_wind_mat(base_c: Color, tip_c: Color, strength: float, speed: float, blade_h: float, use_col: bool) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load("res://shaders/foliage_wind.gdshader")
	m.set_shader_parameter("base_color", base_c)
	m.set_shader_parameter("tip_color", tip_c)
	m.set_shader_parameter("wind_strength", strength)
	m.set_shader_parameter("wind_speed", speed)
	m.set_shader_parameter("blade_height", blade_h)
	m.set_shader_parameter("use_instance_color", use_col)
	return m

func _spawn_layer(layer_name: String, mesh: Mesh, mat: Material, xforms: Array[Transform3D], cols: Array[Color]) -> void:
	if xforms.is_empty():
		return
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	mm.mesh = mesh
	mm.instance_count = xforms.size()
	for i in range(xforms.size()):
		mm.set_instance_transform(i, xforms[i])
		mm.set_instance_color(i, cols[i])
	var inst := MultiMeshInstance3D.new()
	inst.name = layer_name
	inst.multimesh = mm
	inst.material_override = mat
	inst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(inst)
	_layers.append(inst)
