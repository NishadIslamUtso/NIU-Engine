extends Node3D
class_name LightingAtmosphere

var sun: DirectionalLight3D
var world_env: WorldEnvironment
var env: Environment
var sky_mat: ProceduralSkyMaterial
var _sun_energy_mult: float = 1.0

func _ready() -> void:
	sun = DirectionalLight3D.new()
	sun.name = "SunLight"
	sun.rotation_degrees = Vector3(-40.0, -34.0, 0.0)
	sun.light_color = Color(1.0, 0.94, 0.82)
	sun.light_energy = 1.28
	sun.light_angular_distance = 0.0
	sun.shadow_enabled = true
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.directional_shadow_blend_splits = true
	sun.directional_shadow_max_distance = 140.0
	sun.shadow_bias = 0.04
	sun.shadow_normal_bias = 1.2
	add_child(sun)

	sky_mat = ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color(0.18, 0.44, 0.80)
	sky_mat.sky_horizon_color = Color(0.76, 0.84, 0.90)
	sky_mat.ground_bottom_color = Color(0.28, 0.34, 0.24)
	sky_mat.ground_horizon_color = Color(0.68, 0.76, 0.82)
	sky_mat.sun_angle_max = 26.0

	var sky := Sky.new()
	sky.sky_material = sky_mat

	env = Environment.new()
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.68
	env.ambient_light_sky_contribution = 0.78
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = 0.96
	env.adjustment_enabled = true
	env.adjustment_saturation = 1.08
	env.adjustment_contrast = 1.04
	env.ssao_enabled = true
	env.ssao_radius = 1.2
	env.ssao_intensity = 1.05
	env.ssil_enabled = false
	env.glow_enabled = true
	env.glow_intensity = 0.20
	env.glow_bloom = 0.08
	env.fog_enabled = true
	env.fog_light_color = Color(0.74, 0.82, 0.90)
	env.fog_density = 0.00055
	env.fog_sky_affect = 0.08

	world_env = WorldEnvironment.new()
	world_env.name = "WorldEnvironment"
	world_env.environment = env
	add_child(world_env)

func set_sun_energy(val: float) -> void:
	_sun_energy_mult = clampf(val, 0.2, 2.5)
	if sun:
		sun.light_energy = clampf(sun.light_energy, 0.24, 1.28) * _sun_energy_mult

func set_exposure(val: float) -> void:
	if env: env.tonemap_exposure = clampf(val, 0.4, 2.0)

func set_saturation(val: float) -> void:
	if env:
		env.adjustment_enabled = true
		env.adjustment_saturation = clampf(val, 0.4, 1.8)

func set_fog_density(val: float) -> void:
	if env: env.fog_density = clampf(val, 0.0, 0.005)

func set_ssao(on: bool) -> void:
	if env: env.ssao_enabled = on

func set_glow(on: bool) -> void:
	if env: env.glow_enabled = on

func apply_quality_preset(mode: String) -> void:
	if not env or not sun:
		return
	match mode:
		"high":
			env.ssao_enabled = true
			env.glow_enabled = true
			sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
			sun.directional_shadow_max_distance = 220.0
		"balanced":
			env.ssao_enabled = true
			env.glow_enabled = true
			sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
			sun.directional_shadow_max_distance = 175.0
		"performance":
			env.ssao_enabled = false
			env.glow_enabled = false
			sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS
			sun.directional_shadow_max_distance = 120.0

func update_day_time(day_frac: float) -> void:
	var angle := (day_frac - 0.25) * TAU
	var elev_sin := sin(angle)
	var pitch_deg := -clampf(rad_to_deg(asin(clampf(elev_sin, -0.95, 0.95))), -45.0, 82.0)
	if elev_sin < 0.0:
		pitch_deg = -25.0
	sun.rotation_degrees = Vector3(pitch_deg, -34.0 + (day_frac - 0.5) * 85.0, 0.0)

	var daylight := clampf((elev_sin + 0.08) / 0.35, 0.0, 1.0)
	var warm := clampf(1.0 - absf(elev_sin - 0.18) * 3.0, 0.0, 1.0) * daylight

	var noon_c := Color(1.0, 0.95, 0.84)
	var golden_c := Color(1.0, 0.72, 0.44)
	var night_c := Color(0.45, 0.58, 0.85)
	sun.light_color = night_c.lerp(noon_c.lerp(golden_c, warm * 0.70), daylight)
	sun.light_energy = lerpf(0.24, 1.28, daylight) * _sun_energy_mult
	env.ambient_light_energy = lerpf(0.28, 0.68, daylight)
	sky_mat.sky_top_color = Color(0.04, 0.07, 0.15).lerp(Color(0.18, 0.44, 0.80), daylight)
	sky_mat.sky_horizon_color = Color(0.10, 0.14, 0.24).lerp(Color(0.76, 0.84, 0.90).lerp(Color(0.96, 0.72, 0.50), warm * 0.55), daylight)
	env.fog_light_color = sky_mat.sky_horizon_color
