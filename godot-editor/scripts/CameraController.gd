extends Node3D
class_name CameraController

signal viewport_clicked(screen_pos: Vector2)
signal viewport_hovered(screen_pos: Vector2)

var camera: Camera3D
var yaw: float = 0.0
var pitch: float = -0.35
var mouse_sensitivity: float = 0.0028
var invert_y: bool = false
var speed_mult: float = 1.0
var terrain_ref: TerrainRenderer = null

var _rmb_down: bool = false
var _mmb_down: bool = false
var _vel := Vector3.ZERO
var _orbit_pivot := Vector3(534.0, 5.2, 606.0)
var _orbit_dist: float = 120.0
var _focus_active: bool = false
var _focus_target_pos := Vector3.ZERO
var _focus_look_pos := Vector3.ZERO
var _saved_mouse_pos := Vector2.ZERO

func _ready() -> void:
	camera = Camera3D.new()
	camera.name = "MainCamera"
	camera.fov = 56.0
	camera.near = 0.15
	camera.far = 2800.0
	camera.current = true
	add_child(camera)
	look_at_pos(Vector3(534.0, 82.0, 742.0), Vector3(534.0, 5.2, 606.0))

func look_at_pos(pos: Vector3, target: Vector3) -> void:
	_focus_active = false
	_vel = Vector3.ZERO
	camera.global_position = pos
	var dir := (target - pos)
	if dir.length_squared() < 0.001:
		return
	dir = dir.normalized()
	yaw = atan2(-dir.x, -dir.z)
	pitch = clampf(asin(clampf(dir.y, -0.99, 0.99)), -1.48, 1.48)
	_apply_rot()
	_orbit_pivot = target
	_orbit_dist = pos.distance_to(target)

func focus_on(target: Vector3, dist: float = 14.0) -> void:
	var back_dir := Vector3(sin(yaw) * cos(pitch), 0.35, cos(yaw) * cos(pitch)).normalized()
	_focus_look_pos = target
	_focus_target_pos = target + back_dir * maxf(4.0, dist)
	_orbit_pivot = target
	_orbit_dist = maxf(4.0, dist)
	_focus_active = true

func _apply_rot() -> void:
	camera.rotation = Vector3(pitch, yaw, 0.0)

func set_sensitivity(s: float) -> void:
	mouse_sensitivity = clampf(s, 0.0005, 0.015)

func get_sensitivity() -> float:
	return mouse_sensitivity

func _ui_has_text_focus() -> bool:
	var vp := get_viewport()
	if vp == null:
		return false
	var fo := vp.gui_get_focus_owner()
	return (fo is LineEdit) or (fo is TextEdit) or (fo is CodeEdit)

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_RIGHT:
			_rmb_down = mb.pressed
			if mb.pressed:
				_saved_mouse_pos = mb.position
				Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
				_focus_active = false
			else:
				Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
				get_viewport().warp_mouse(_saved_mouse_pos)
		elif mb.button_index == MOUSE_BUTTON_MIDDLE or (mb.button_index == MOUSE_BUTTON_LEFT and mb.alt_pressed):
			_mmb_down = mb.pressed
			_focus_active = false
		elif mb.button_index == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			if _rmb_down:
				speed_mult = clampf(speed_mult * 1.18, 0.25, 5.0)
			else:
				_focus_active = false
				var step := maxf(1.8, _orbit_dist * 0.14)
				camera.global_position += -camera.global_transform.basis.z * step
				_orbit_dist = maxf(2.0, _orbit_dist - step)
		elif mb.button_index == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			if _rmb_down:
				speed_mult = clampf(speed_mult / 1.18, 0.25, 5.0)
			else:
				_focus_active = false
				var step := maxf(1.8, _orbit_dist * 0.14)
				camera.global_position += camera.global_transform.basis.z * step
				_orbit_dist = minf(1200.0, _orbit_dist + step)
		elif mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed and not mb.alt_pressed:
			viewport_clicked.emit(mb.position)
	elif event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		var y_sign := -1.0 if invert_y else 1.0
		if _rmb_down:
			yaw -= mm.relative.x * mouse_sensitivity
			pitch = clampf(pitch - mm.relative.y * mouse_sensitivity * y_sign, -1.48, 1.48)
			_apply_rot()
		elif _mmb_down:
			yaw -= mm.relative.x * mouse_sensitivity
			pitch = clampf(pitch - mm.relative.y * mouse_sensitivity * y_sign, -1.48, 1.48)
			var dir := Vector3(sin(yaw) * cos(pitch), -sin(pitch), cos(yaw) * cos(pitch))
			camera.global_position = _orbit_pivot + dir * _orbit_dist
			_apply_rot()
		else:
			viewport_hovered.emit(mm.position)

func get_ray(screen_pos: Vector2) -> Array:
	return [camera.project_ray_origin(screen_pos), camera.project_ray_normal(screen_pos)]

func _process(delta: float) -> void:
	if _focus_active:
		var k := 1.0 - exp(-8.5 * delta)
		camera.global_position = camera.global_position.lerp(_focus_target_pos, k)
		var dir := (_focus_look_pos - camera.global_position).normalized()
		if dir.length_squared() > 0.001:
			var tgt_yaw := atan2(-dir.x, -dir.z)
			var tgt_pitch := clampf(asin(clampf(dir.y, -0.99, 0.99)), -1.48, 1.48)
			yaw = lerp_angle(yaw, tgt_yaw, k)
			pitch = lerpf(pitch, tgt_pitch, k)
			_apply_rot()
		if camera.global_position.distance_to(_focus_target_pos) < 0.25:
			_focus_active = false

	var move_dir := Vector3.ZERO
	var basis := camera.global_transform.basis
	if not _ui_has_text_focus():
		if Input.is_key_pressed(KEY_W): move_dir -= basis.z
		if Input.is_key_pressed(KEY_S): move_dir += basis.z
		if Input.is_key_pressed(KEY_A): move_dir -= basis.x
		if Input.is_key_pressed(KEY_D): move_dir += basis.x
		if Input.is_key_pressed(KEY_E): move_dir += Vector3.UP
		if Input.is_key_pressed(KEY_Q): move_dir -= Vector3.UP

	var alt := 20.0
	if terrain_ref != null and terrain_ref.grid_w >= 2:
		alt = maxf(1.5, camera.global_position.y - terrain_ref.sample_height(camera.global_position.x, camera.global_position.z))
	var base_speed := clampf(alt * 0.42, 4.5, 85.0) * speed_mult
	if Input.is_key_pressed(KEY_SHIFT): base_speed *= 2.5
	elif Input.is_key_pressed(KEY_CTRL): base_speed *= 0.35

	var target_vel := move_dir.normalized() * base_speed if move_dir.length_squared() > 0.0 else Vector3.ZERO
	if target_vel.length_squared() > 0.0:
		_focus_active = false
	_vel = _vel.lerp(target_vel, 1.0 - exp(-12.0 * delta))
	if _vel.length_squared() > 0.0004:
		camera.global_position += _vel * delta
		_orbit_pivot = camera.global_position - basis.z * _orbit_dist

	# Terrain floor clearance so camera never clips underground
	if terrain_ref != null and terrain_ref.grid_w >= 2:
		var floor_y := terrain_ref.sample_height(camera.global_position.x, camera.global_position.z) + 0.85
		if camera.global_position.y < floor_y:
			camera.global_position.y = floor_y

func get_state() -> Dictionary:
	return {
		"pos": [camera.global_position.x, camera.global_position.y, camera.global_position.z],
		"yaw": yaw,
		"pitch": pitch,
		"sensitivity": mouse_sensitivity,
		"speed_mult": speed_mult,
		"invert_y": invert_y,
	}
