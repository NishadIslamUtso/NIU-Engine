extends Node3D
class_name LightingAtmosphere

var sun: DirectionalLight3D
var world_env: WorldEnvironment
var env: Environment
var sky_mat: ProceduralSkyMaterial

func _ready() -> void:
	sun = DirectionalLight3D.new()
	sun.name = "SunLight"
	sun.rotation_degrees = Vector3(-42.0, -34.0, 0.0)
	sun.light_color = Color(1.0, 0.96, 0.88)
	sun.light_energy = 1.12
	sun.light_angular_distance = 0.0
	sun.shadow_enabled = true
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.directional_shadow_blend_splits = true
	sun.directional_shadow_max_distance = 175.0
	sun.shadow_bias = 0.04
	sun.shadow_normal_bias = 1.2
	add_child(sun)

	sky_mat = ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color(0.24, 0.48, 0.82)
	sky_mat.sky_horizon_color = Color(0.68, 0.80, 0.92)
	sky_mat.ground_bottom_color = Color(0.28, 0.34, 0.24)
	sky_mat.ground_horizon_color = Color(0.60, 0.70, 0.78)
	sky_mat.sun_angle_max = 28.0

	var sky := Sky.new()
	sky.sky_material = sky_mat

	env = Environment.new()
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.65
	env.ambient_light_sky_contribution = 0.75
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = 0.88
	env.ssao_enabled = true
	env.ssao_radius = 1.2
	env.ssao_intensity = 1.1
	# SSIL off by default on 4 GB laptop RTX 3050 to keep overview/live FPS at 65–85+
	env.ssil_enabled = false
	env.glow_enabled = true
	env.glow_intensity = 0.22
	env.glow_bloom = 0.10
	env.fog_enabled = true
	env.fog_light_color = Color(0.68, 0.79, 0.90)
	env.fog_density = 0.00085
	env.fog_sky_affect = 0.12

	world_env = WorldEnvironment.new()
	world_env.name = "WorldEnvironment"
	world_env.environment = env
	add_child(world_env)

func update_day_time(day_frac: float) -> void:
	# 0.0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset
	var angle := (day_frac - 0.25) * TAU
	var elev_sin := sin(angle)
	var pitch_deg := -clampf(rad_to_deg(asin(clampf(elev_sin, -0.95, 0.95))), -45.0, 82.0)
	if elev_sin < 0.0:
		pitch_deg = -25.0 # moonlight elevation
	sun.rotation_degrees = Vector3(pitch_deg, -34.0 + (day_frac - 0.5) * 85.0, 0.0)

	var daylight := clampf((elev_sin + 0.08) / 0.35, 0.0, 1.0)
	var warm := clampf(1.0 - absf(elev_sin - 0.18) * 3.0, 0.0, 1.0) * daylight

	var noon_c := Color(1.0, 0.96, 0.88)
	var golden_c := Color(1.0, 0.74, 0.48)
	var night_c := Color(0.45, 0.58, 0.85)
	sun.light_color = night_c.lerp(noon_c.lerp(golden_c, warm * 0.65), daylight)
	sun.light_energy = lerpf(0.24, 1.12, daylight)
	env.ambient_light_energy = lerpf(0.25, 0.68, daylight)
	sky_mat.sky_top_color = Color(0.04, 0.07, 0.15).lerp(Color(0.24, 0.48, 0.82), daylight)
	sky_mat.sky_horizon_color = Color(0.10, 0.14, 0.24).lerp(Color(0.68, 0.80, 0.92).lerp(Color(0.95, 0.70, 0.50), warm * 0.5), daylight)
	env.fog_light_color = sky_mat.sky_horizon_color
