extends Node3D
class_name CameraController

signal viewport_clicked(screen_pos: Vector2)
signal viewport_hovered(screen_pos: Vector2)

var camera: Camera3D
var yaw: float = 0.0
var pitch: float = -0.35
var mouse_sensitivity: float = 0.0028
var move_speed: float = 28.0
var _rmb_down: bool = false
var _mmb_down: bool = false
var _orbit_pivot := Vector3(534.0, 5.2, 606.0)
var _orbit_dist: float = 120.0

func _ready() -> void:
	camera = Camera3D.new()
	camera.name = "MainCamera"
	camera.fov = 56.0
	camera.near = 0.15
	camera.far = 2600.0
	camera.current = true
	add_child(camera)
	look_at_pos(Vector3(534.0, 82.0, 742.0), Vector3(534.0, 5.2, 606.0))

func look_at_pos(pos: Vector3, target: Vector3) -> void:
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

func _apply_rot() -> void:
	camera.rotation = Vector3(pitch, yaw, 0.0)

func set_sensitivity(s: float) -> void:
	mouse_sensitivity = clampf(s, 0.0005, 0.015)

func get_sensitivity() -> float:
	return mouse_sensitivity

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_RIGHT:
			_rmb_down = mb.pressed
		elif mb.button_index == MOUSE_BUTTON_MIDDLE:
			_mmb_down = mb.pressed
		elif mb.button_index == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			var step := maxf(2.0, _orbit_dist * 0.14)
			camera.global_position += -camera.global_transform.basis.z * step
			_orbit_dist = maxf(2.0, _orbit_dist - step)
		elif mb.button_index == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			var step := maxf(2.0, _orbit_dist * 0.14)
			camera.global_position += camera.global_transform.basis.z * step
			_orbit_dist = minf(1200.0, _orbit_dist + step)
		elif mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed:
			viewport_clicked.emit(mb.position)
	elif event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		if _rmb_down:
			yaw -= mm.relative.x * mouse_sensitivity
			pitch = clampf(pitch - mm.relative.y * mouse_sensitivity, -1.48, 1.48)
			_apply_rot()
		elif _mmb_down:
			yaw -= mm.relative.x * mouse_sensitivity
			pitch = clampf(pitch - mm.relative.y * mouse_sensitivity, -1.48, 1.48)
			var dir := Vector3(sin(yaw) * cos(pitch), -sin(pitch), cos(yaw) * cos(pitch))
			camera.global_position = _orbit_pivot + dir * _orbit_dist
			_apply_rot()
		else:
			viewport_hovered.emit(mm.position)

func get_ray(screen_pos: Vector2) -> Array:
	return [camera.project_ray_origin(screen_pos), camera.project_ray_normal(screen_pos)]

func _process(delta: float) -> void:
	var dir := Vector3.ZERO
	var basis := camera.global_transform.basis
	if Input.is_key_pressed(KEY_W): dir -= basis.z
	if Input.is_key_pressed(KEY_S): dir += basis.z
	if Input.is_key_pressed(KEY_A): dir -= basis.x
	if Input.is_key_pressed(KEY_D): dir += basis.x
	if Input.is_key_pressed(KEY_E): dir += Vector3.UP
	if Input.is_key_pressed(KEY_Q): dir -= Vector3.UP
	if dir.length_squared() > 0.0:
		var speed := move_speed * (3.0 if Input.is_key_pressed(KEY_SHIFT) else 1.0)
		camera.global_position += dir.normalized() * speed * delta
		_orbit_pivot = camera.global_position - basis.z * _orbit_dist

func get_state() -> Dictionary:
	return {
		"pos": [camera.global_position.x, camera.global_position.y, camera.global_position.z],
		"yaw": yaw,
		"pitch": pitch,
		"sensitivity": mouse_sensitivity,
	}
