extends Node3D
class_name TerrainRenderer

var terrain_mesh_inst: MeshInstance3D
var water_mesh_inst: MeshInstance3D
var terrain_mat: ShaderMaterial
var water_mat: ShaderMaterial
var _brush_ring: MeshInstance3D
var _brush_mat: StandardMaterial3D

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

	# Terrain-hugging translucent 3D brush cursor ring
	var torus := TorusMesh.new()
	torus.inner_radius = 0.90
	torus.outer_radius = 1.0
	torus.rings = 32
	torus.ring_segments = 6
	_brush_mat = StandardMaterial3D.new()
	_brush_mat.albedo_color = Color(0.62, 0.79, 1.0, 0.85)
	_brush_mat.emission_enabled = true
	_brush_mat.emission = Color(0.35, 0.65, 1.0)
	_brush_mat.emission_energy_multiplier = 1.2
	_brush_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_brush_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_brush_ring = MeshInstance3D.new()
	_brush_ring.name = "BrushCursor"
	_brush_ring.mesh = torus
	_brush_ring.material_override = _brush_mat
	_brush_ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_brush_ring.visible = false
	add_child(_brush_ring)

func set_brush_cursor(vis: bool, pos: Vector3, radius_m: float, col: Color = Color(0.62, 0.79, 1.0, 0.85)) -> void:
	if _brush_ring == null:
		return
	_brush_ring.visible = vis
	if not vis:
		return
	_brush_ring.position = pos + Vector3(0.0, 0.22, 0.0)
	var r := maxf(1.2, radius_m)
	_brush_ring.scale = Vector3(r, 0.35, r)
	_brush_mat.albedo_color = col
	_brush_mat.emission = Color(col.r, col.g, col.b)

func _bind_tex(uniform_name: String, path: String) -> void:
	if ResourceLoader.exists(path):
		var tex = load(path)
		if tex:
			terrain_mat.set_shader_parameter(uniform_name, tex)

func set_view_mode(mode_idx: int) -> void:
	if terrain_mat:
		terrain_mat.set_shader_parameter("view_mode", mode_idx)

func _cubic_1d(p0: float, p1: float, p2: float, p3: float, t: float) -> float:
	var a := -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3
	var b := p0 - 2.5 * p1 + 2.0 * p2 - 0.5 * p3
	var c := -0.5 * p0 + 0.5 * p2
	return ((a * t + b) * t + c) * t + p1

func _h_at(ix: int, iz: int) -> float:
	var cx := clampi(ix, 0, grid_w - 1)
	var cz := clampi(iz, 0, grid_d - 1)
	return heights[cz * grid_w + cx]

func _sample_catmull(fx: float, fz: float) -> float:
	var ix := int(floor(fx))
	var iz := int(floor(fz))
	var tx := fx - float(ix)
	var tz := fz - float(iz)
	var r0 := _cubic_1d(_h_at(ix - 1, iz - 1), _h_at(ix, iz - 1), _h_at(ix + 1, iz - 1), _h_at(ix + 2, iz - 1), tx)
	var r1 := _cubic_1d(_h_at(ix - 1, iz),     _h_at(ix, iz),     _h_at(ix + 1, iz),     _h_at(ix + 2, iz),     tx)
	var r2 := _cubic_1d(_h_at(ix - 1, iz + 1), _h_at(ix, iz + 1), _h_at(ix + 1, iz + 1), _h_at(ix + 2, iz + 1), tx)
	var r3 := _cubic_1d(_h_at(ix - 1, iz + 2), _h_at(ix, iz + 2), _h_at(ix + 1, iz + 2), _h_at(ix + 2, iz + 2), tx)
	return _cubic_1d(r0, r1, r2, r3, tz)

func _mat_weights_for_cell(idx: int, h: float) -> PackedFloat32Array:
	var mat_id := int(materials[idx])
	var w := PackedFloat32Array([0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
	# 0=grass, 1=dirt, 2=mud, 3=rock, 4=sand, 5=cobble
	if has_water and h < water_level:
		w[2] = 0.65; w[4] = 0.35
	elif mat_id == 5:
		w[2] = 1.0
	elif mat_id == 4:
		w[5] = 1.0
	elif mat_id == 7:
		w[3] = 0.55; w[4] = 0.45
	elif mat_id == 3 or h > 16.0:
		w[3] = 1.0
	elif mat_id == 2:
		w[4] = 1.0
	elif mat_id == 1:
		w[2] = 0.5; w[1] = 0.5
	elif mat_id == 8:
		w[1] = 0.78; w[2] = 0.22
	elif mat_id == 0:
		w[1] = 0.85; w[0] = 0.15
	else:
		w[0] = 1.0
	return w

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

	# 2x smooth visual subdivision for rounded hills & natural riverbanks
	var sub := 2
	var vw := (grid_w - 1) * sub + 1
	var vd := (grid_d - 1) * sub + 1
	var vstep := cell_size_m / float(sub)
	var vcount := vw * vd

	var verts := PackedVector3Array()
	var normals := PackedVector3Array()
	var uvs := PackedVector2Array()
	var uv2s := PackedVector2Array()
	var custom0 := PackedFloat32Array()
	var custom1 := PackedFloat32Array()
	var indices := PackedInt32Array()

	verts.resize(vcount)
	normals.resize(vcount)
	uvs.resize(vcount)
	uv2s.resize(vcount)
	custom0.resize(vcount * 4)
	custom1.resize(vcount * 4)

	# Precompute per-cell weights once for fast bilinear blending
	var cell_w := PackedFloat32Array()
	cell_w.resize(grid_w * grid_d * 6)
	for gz in range(grid_d):
		for gx in range(grid_w):
			var idx := gz * grid_w + gx
			var w := _mat_weights_for_cell(idx, heights[idx])
			var b := idx * 6
			for k in range(6):
				cell_w[b + k] = w[k]

	for vz in range(vd):
		var fz := float(vz) / float(sub)
		var iz := clampi(int(floor(fz)), 0, grid_d - 2)
		var tz := fz - float(iz)
		for vx in range(vw):
			var fx := float(vx) / float(sub)
			var ix := clampi(int(floor(fx)), 0, grid_w - 2)
			var tx := fx - float(ix)

			var vidx := vz * vw + vx
			var h := _sample_catmull(fx, fz)
			var wx := (float(origin_x) + fx + 0.5) * cell_size_m
			var wz := (float(origin_z) + fz + 0.5) * cell_size_m
			verts[vidx] = Vector3(wx, h, wz)
			normals[vidx] = Vector3.UP
			uvs[vidx] = Vector2(wx * 0.14, wz * 0.14)

			var i00 := iz * grid_w + ix
			var i10 := i00 + 1
			var i01 := i00 + grid_w
			var i11 := i01 + 1
			var m00 := moisture[i00]; var m10 := moisture[i10]; var m01 := moisture[i01]; var m11 := moisture[i11]
			var mv := lerpf(lerpf(m00, m10, tx), lerpf(m01, m11, tx), tz)
			var hv := lerpf(lerpf(heat[i00], heat[i10], tx), lerpf(heat[i01], heat[i11], tx), tz)
			var pv := lerpf(lerpf(pollution[i00], pollution[i10], tx), lerpf(pollution[i01], pollution[i11], tx), tz)
			uv2s[vidx] = Vector2(clampf(pv, 0.0, 1.0), 0.0)

			var c4 := vidx * 4
			var b00 := i00 * 6; var b10 := i10 * 6; var b01 := i01 * 6; var b11 := i11 * 6
			var wg := lerpf(lerpf(cell_w[b00 + 0], cell_w[b10 + 0], tx), lerpf(cell_w[b01 + 0], cell_w[b11 + 0], tx), tz)
			var wd := lerpf(lerpf(cell_w[b00 + 1], cell_w[b10 + 1], tx), lerpf(cell_w[b01 + 1], cell_w[b11 + 1], tx), tz)
			var wm := lerpf(lerpf(cell_w[b00 + 2], cell_w[b10 + 2], tx), lerpf(cell_w[b01 + 2], cell_w[b11 + 2], tx), tz)
			var wr := lerpf(lerpf(cell_w[b00 + 3], cell_w[b10 + 3], tx), lerpf(cell_w[b01 + 3], cell_w[b11 + 3], tx), tz)
			var ws := lerpf(lerpf(cell_w[b00 + 4], cell_w[b10 + 4], tx), lerpf(cell_w[b01 + 4], cell_w[b11 + 4], tx), tz)
			var wc := lerpf(lerpf(cell_w[b00 + 5], cell_w[b10 + 5], tx), lerpf(cell_w[b01 + 5], cell_w[b11 + 5], tx), tz)
			custom0[c4] = wg
			custom0[c4 + 1] = wd
			custom0[c4 + 2] = wm
			custom0[c4 + 3] = wr
			custom1[c4] = ws
			custom1[c4 + 1] = wc
			custom1[c4 + 2] = clampf(mv, 0.0, 1.0)
			custom1[c4 + 3] = clampf(hv, 0.0, 1.0)

	# Smooth finite-difference normals on the 2x subdivided surface
	for vz in range(vd):
		var vz0 := maxi(0, vz - 1)
		var vz1 := mini(vd - 1, vz + 1)
		for vx in range(vw):
			var vx0 := maxi(0, vx - 1)
			var vx1 := mini(vw - 1, vx + 1)
			var hl := verts[vz * vw + vx0].y
			var hr := verts[vz * vw + vx1].y
			var hd := verts[vz0 * vw + vx].y
			var hu := verts[vz1 * vw + vx].y
			var dx := float(vx1 - vx0) * vstep
			var dz := float(vz1 - vz0) * vstep
			normals[vz * vw + vx] = Vector3(-(hr - hl) / maxf(dx, 0.001), 1.0, -(hu - hd) / maxf(dz, 0.001)).normalized()

	var qcount := (vw - 1) * (vd - 1)
	indices.resize(qcount * 6)
	var ii := 0
	for vz in range(vd - 1):
		for vx in range(vw - 1):
			var i0 := vz * vw + vx
			var i1 := i0 + 1
			var i2 := i0 + vw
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
	pm.subdivide_width = 56
	pm.subdivide_depth = 56
	water_mesh_inst.mesh = pm
	water_mesh_inst.position = Vector3(center_x, water_level, center_z)

func sample_height(wx: float, wz: float) -> float:
	if grid_w < 2 or grid_d < 2 or heights.is_empty():
		return 0.0
	var fx := clampf((wx / cell_size_m) - float(origin_x) - 0.5, 0.0, float(grid_w - 1) - 0.001)
	var fz := clampf((wz / cell_size_m) - float(origin_z) - 0.5, 0.0, float(grid_d - 1) - 0.001)
	return _sample_catmull(fx, fz)

func world_to_cell(wx: float, wz: float) -> Vector2i:
	var cs := maxf(1.0, cell_size_m)
	return Vector2i(int(floor(wx / cs)), int(floor(wz / cs)))

func raycast_terrain(ray_origin: Vector3, ray_dir: Vector3, max_dist: float = 950.0) -> Dictionary:
	if grid_w < 2 or grid_d < 2 or heights.is_empty():
		return {"hit": false}
	var dir := ray_dir.normalized()
	var step := 3.5
	var prev_t := 0.0
	var prev_above := ray_origin.y >= sample_height(ray_origin.x, ray_origin.z)
	var t := step
	while t <= max_dist:
		var p := ray_origin + dir * t
		var h := sample_height(p.x, p.z)
		var above := p.y >= h
		if prev_above and not above:
			var lo := prev_t
			var hi := t
			for _i in range(9):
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
