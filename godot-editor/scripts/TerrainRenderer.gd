extends Node3D
class_name TerrainRenderer

var terrain_mesh_inst: MeshInstance3D
var water_mesh_inst: MeshInstance3D
var terrain_mat: ShaderMaterial
var water_mat: ShaderMaterial

var grid_w: int = 0
var grid_d: int = 0
var origin_x: int = 0
var origin_z: int = 0
var cell_size_m: float = 1.0
var water_level: float = 0.0
var has_water: bool = false
var heights := PackedFloat32Array()
var materials := PackedByteArray()
var moisture := PackedFloat32Array()
var heat := PackedFloat32Array()
var pollution := PackedFloat32Array()

func _ready() -> void:
	terrain_mat = ShaderMaterial.new()
	terrain_mat.shader = load("res://shaders/terrain_splat.gdshader")
	_bind_tex("tex_grass", "res://assets/textures/grass_diff.jpg")
	_bind_tex("tex_grass_nor", "res://assets/textures/grass_nor.jpg")
	_bind_tex("tex_grass_rough", "res://assets/textures/grass_rough.jpg")
	_bind_tex("tex_dirt", "res://assets/textures/dirt_diff.jpg")
	_bind_tex("tex_dirt_nor", "res://assets/textures/dirt_nor.jpg")
	_bind_tex("tex_dirt_rough", "res://assets/textures/dirt_rough.jpg")
	_bind_tex("tex_mud", "res://assets/textures/mud_diff.jpg")
	_bind_tex("tex_mud_rough", "res://assets/textures/mud_rough.jpg")
	_bind_tex("tex_rock", "res://assets/textures/rock_diff.jpg")
	_bind_tex("tex_rock_nor", "res://assets/textures/rock_nor.jpg")
	_bind_tex("tex_rock_rough", "res://assets/textures/rock_rough.jpg")
	_bind_tex("tex_sand", "res://assets/textures/sand_diff.jpg")
	_bind_tex("tex_sand_rough", "res://assets/textures/sand_rough.jpg")
	_bind_tex("tex_cobble", "res://assets/textures/cobble_diff.jpg")
	_bind_tex("tex_cobble_nor", "res://assets/textures/cobble_nor.jpg")
	_bind_tex("tex_cobble_rough", "res://assets/textures/cobble_rough.jpg")

	terrain_mesh_inst = MeshInstance3D.new()
	terrain_mesh_inst.name = "TerrainMesh"
	terrain_mesh_inst.material_override = terrain_mat
	terrain_mesh_inst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(terrain_mesh_inst)

	water_mat = ShaderMaterial.new()
	water_mat.shader = load("res://shaders/water.gdshader")
	water_mesh_inst = MeshInstance3D.new()
	water_mesh_inst.name = "WaterMesh"
	water_mesh_inst.material_override = water_mat
	water_mesh_inst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(water_mesh_inst)

func _bind_tex(uniform_name: String, path: String) -> void:
	if ResourceLoader.exists(path):
		var tex = load(path)
		if tex:
			terrain_mat.set_shader_parameter(uniform_name, tex)

func set_view_mode(mode_idx: int) -> void:
	if terrain_mat:
		terrain_mat.set_shader_parameter("view_mode", mode_idx)

func build_from_grid(grid: Dictionary) -> void:
	if not grid.get("ok", false):
		return
	grid_w = int(grid["width"])
	grid_d = int(grid["depth"])
	origin_x = int(grid["origin_x"])
	origin_z = int(grid["origin_z"])
	cell_size_m = maxf(1.0, float(grid["cell_size_m"]))
	water_level = float(grid["water_level"])
	has_water = bool(grid["has_water"])
	heights = grid["heights"]
	materials = grid["materials"]
	moisture = grid["moisture"]
	heat = grid["heat"]
	pollution = grid["pollution"]

	var verts := PackedVector3Array()
	var normals := PackedVector3Array()
	var uvs := PackedVector2Array()
	var uv2s := PackedVector2Array()
	var custom0 := PackedFloat32Array()
	var custom1 := PackedFloat32Array()
	var indices := PackedInt32Array()

	var vcount := grid_w * grid_d
	verts.resize(vcount)
	normals.resize(vcount)
	uvs.resize(vcount)
	uv2s.resize(vcount)
	custom0.resize(vcount * 4)
	custom1.resize(vcount * 4)

	for gz in range(grid_d):
		for gx in range(grid_w):
			var idx := gz * grid_w + gx
			var h := heights[idx]
			var wx := (float(origin_x + gx) + 0.5) * cell_size_m
			var wz := (float(origin_z + gz) + 0.5) * cell_size_m
			verts[idx] = Vector3(wx, h, wz)
			normals[idx] = Vector3.UP
			uvs[idx] = Vector2(wx * 0.14, wz * 0.14)
			uv2s[idx] = Vector2(clampf(pollution[idx], 0.0, 1.0), 0.0)

			var mat_id := int(materials[idx])
			var w_grass := 0.0
			var w_dirt := 0.0
			var w_mud := 0.0
			var w_rock := 0.0
			var w_sand := 0.0
			var w_cobble := 0.0
			# Core material constants:
			# 0=Dirt, 1=Clay, 2=Sand, 3=Stone, 4=Path/Cobble, 5=Mud, 6=Grass, 7=Gravel, 8=Farmland
			if has_water and h < water_level:
				w_mud = 0.65
				w_sand = 0.35
			elif mat_id == 5:
				w_mud = 1.0
			elif mat_id == 4:
				w_cobble = 1.0
			elif mat_id == 7:
				w_rock = 0.55
				w_sand = 0.45
			elif mat_id == 3 or h > 16.0:
				w_rock = 1.0
			elif mat_id == 2:
				w_sand = 1.0
			elif mat_id == 1:
				w_mud = 0.5
				w_dirt = 0.5
			elif mat_id == 8:
				w_dirt = 0.78
				w_mud = 0.22
			elif mat_id == 0:
				w_dirt = 0.85
				w_grass = 0.15
			else:
				w_grass = 1.0

			var c4 := idx * 4
			custom0[c4] = w_grass
			custom0[c4 + 1] = w_dirt
			custom0[c4 + 2] = w_mud
			custom0[c4 + 3] = w_rock
			custom1[c4] = w_sand
			custom1[c4 + 1] = w_cobble
			custom1[c4 + 2] = clampf(moisture[idx], 0.0, 1.0)
			custom1[c4 + 3] = clampf(heat[idx], 0.0, 1.0)

	# Compute smooth finite-difference normals
	for gz in range(grid_d):
		var gz0 := maxi(0, gz - 1)
		var gz1 := mini(grid_d - 1, gz + 1)
		for gx in range(grid_w):
			var gx0 := maxi(0, gx - 1)
			var gx1 := mini(grid_w - 1, gx + 1)
			var hl := heights[gz * grid_w + gx0]
			var hr := heights[gz * grid_w + gx1]
			var hd := heights[gz0 * grid_w + gx]
			var hu := heights[gz1 * grid_w + gx]
			var dx := float(gx1 - gx0) * cell_size_m
			var dz := float(gz1 - gz0) * cell_size_m
			var n := Vector3(-(hr - hl) / maxf(dx, 0.001), 1.0, -(hu - hd) / maxf(dz, 0.001)).normalized()
			normals[gz * grid_w + gx] = n

	var qcount := (grid_w - 1) * (grid_d - 1)
	indices.resize(qcount * 6)
	var ii := 0
	for gz in range(grid_d - 1):
		for gx in range(grid_w - 1):
			var i0 := gz * grid_w + gx
			var i1 := i0 + 1
			var i2 := i0 + grid_w
			var i3 := i2 + 1
			indices[ii] = i0
			indices[ii + 1] = i1
			indices[ii + 2] = i2
			indices[ii + 3] = i1
			indices[ii + 4] = i3
			indices[ii + 5] = i2
			ii += 6

	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_TEX_UV2] = uv2s
	arrays[Mesh.ARRAY_CUSTOM0] = custom0
	arrays[Mesh.ARRAY_CUSTOM1] = custom1
	arrays[Mesh.ARRAY_INDEX] = indices

	var fmt_flags: int = (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT) | (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT)
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, fmt_flags)
	terrain_mesh_inst.mesh = mesh

	_rebuild_water()

func _rebuild_water() -> void:
	water_mesh_inst.visible = has_water
	if not has_water or grid_w < 2 or grid_d < 2:
		return
	var span_x := float(grid_w) * cell_size_m
	var span_z := float(grid_d) * cell_size_m
	var center_x := (float(origin_x) + float(grid_w) * 0.5) * cell_size_m
	var center_z := (float(origin_z) + float(grid_d) * 0.5) * cell_size_m
	var pm := PlaneMesh.new()
	pm.size = Vector2(span_x, span_z)
	pm.subdivide_width = 72
	pm.subdivide_depth = 72
	water_mesh_inst.mesh = pm
	water_mesh_inst.position = Vector3(center_x, water_level, center_z)

func sample_height(wx: float, wz: float) -> float:
	if grid_w < 2 or grid_d < 2 or heights.is_empty():
		return 0.0
	var fx := (wx / cell_size_m) - float(origin_x) - 0.5
	var fz := (wz / cell_size_m) - float(origin_z) - 0.5
	fx = clampf(fx, 0.0, float(grid_w - 1) - 0.001)
	fz = clampf(fz, 0.0, float(grid_d - 1) - 0.001)
	var ix := int(floor(fx))
	var iz := int(floor(fz))
	var tx := fx - float(ix)
	var tz := fz - float(iz)
	var i00 := iz * grid_w + ix
	var h00 := heights[i00]
	var h10 := heights[i00 + 1]
	var h01 := heights[i00 + grid_w]
	var h11 := heights[i00 + grid_w + 1]
	var hx0 := lerpf(h00, h10, tx)
	var hx1 := lerpf(h01, h11, tx)
	return lerpf(hx0, hx1, tz)

func world_to_cell(wx: float, wz: float) -> Vector2i:
	var cs := maxf(1.0, cell_size_m)
	return Vector2i(int(floor(wx / cs)), int(floor(wz / cs)))

func raycast_terrain(ray_origin: Vector3, ray_dir: Vector3, max_dist: float = 900.0) -> Dictionary:
	if grid_w < 2 or grid_d < 2 or heights.is_empty():
		return {"hit": false}
	var dir := ray_dir.normalized()
	var step := 4.0
	var prev_t := 0.0
	var prev_above := ray_origin.y >= sample_height(ray_origin.x, ray_origin.z)
	var t := step
	while t <= max_dist:
		var p := ray_origin + dir * t
		var h := sample_height(p.x, p.z)
		var above := p.y >= h
		if prev_above and not above:
			# Binary refine intersection for crisp SI placement
			var lo := prev_t
			var hi := t
			for _i in range(8):
				var mid := (lo + hi) * 0.5
				var mp := ray_origin + dir * mid
				if mp.y >= sample_height(mp.x, mp.z):
					lo = mid
				else:
					hi = mid
			var hit_p := ray_origin + dir * hi
			hit_p.y = sample_height(hit_p.x, hit_p.z)
			return {"hit": true, "pos": hit_p, "cell": world_to_cell(hit_p.x, hit_p.z)}
		prev_t = t
		prev_above = above
		t += step
	return {"hit": false}

func get_center() -> Vector3:
	if grid_w < 1:
		return Vector3.ZERO
	var cx := (float(origin_x) + float(grid_w) * 0.5) * cell_size_m
	var cz := (float(origin_z) + float(grid_d) * 0.5) * cell_size_m
	return Vector3(cx, sample_height(cx, cz), cz)
