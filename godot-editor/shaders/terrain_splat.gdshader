shader_type spatial;
render_mode cull_back, diffuse_burley, specular_schlick_ggx;

uniform sampler2D tex_grass : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_grass_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_dirt : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_dirt_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_mud : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_rock : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_rock_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_sand : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_cobble : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_cobble_nor : hint_normal, filter_linear_mipmap, repeat_enable;

// 0 = Realistic PBR, 1 = Moisture, 2 = Heat, 3 = Pollution
uniform int view_mode = 0;

// Packed splat weights:
// CUSTOM0 = (grass, dirt/farmland, mud, rock)
// CUSTOM1 = (sand, cobble, moisture, heat)
// UV2.x   = pollution
varying vec3 v_world_pos;
varying vec4 v_splat_a;
varying vec4 v_splat_b;
varying float v_poll;

void vertex() {
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	v_splat_a = CUSTOM0;
	v_splat_b = CUSTOM1;
	v_poll = UV2.x;
}

void fragment() {
	vec2 uv_world = v_world_pos.xz * 0.14;
	vec2 uv_cobble = v_world_pos.xz * 0.24;

	float w_grass = max(v_splat_a.x, 0.0);
	float w_dirt = max(v_splat_a.y, 0.0);
	float w_mud = max(v_splat_a.z, 0.0);
	float w_rock = max(v_splat_a.w, 0.0);
	float w_sand = max(v_splat_b.x, 0.0);
	float w_cobble = max(v_splat_b.y, 0.0);
	float moist = clamp(v_splat_b.z, 0.0, 1.0);
	float heat = clamp(v_splat_b.w, 0.0, 1.0);
	float poll = clamp(v_poll, 0.0, 1.0);

	float w_sum = w_grass + w_dirt + w_mud + w_rock + w_sand + w_cobble;
	if (w_sum < 0.001) {
		w_grass = 1.0;
		w_sum = 1.0;
	}
	w_grass /= w_sum;
	w_dirt /= w_sum;
	w_mud /= w_sum;
	w_rock /= w_sum;
	w_sand /= w_sum;
	w_cobble /= w_sum;

	vec3 c_grass = texture(tex_grass, uv_world).rgb * vec3(0.84, 1.06, 0.68);
	vec3 c_dirt = texture(tex_dirt, uv_world).rgb * vec3(0.95, 0.88, 0.78);
	vec3 c_mud = texture(tex_mud, uv_world).rgb * vec3(0.68, 0.60, 0.50);
	vec3 c_rock = texture(tex_rock, uv_world * 0.75).rgb * vec3(0.90, 0.92, 0.95);
	vec3 c_sand = texture(tex_sand, uv_world).rgb * vec3(1.04, 0.98, 0.86);
	vec3 c_cobble = texture(tex_cobble, uv_cobble).rgb * vec3(1.06, 1.02, 0.96);

	vec3 n_grass = texture(tex_grass_nor, uv_world).rgb;
	vec3 n_dirt = texture(tex_dirt_nor, uv_world).rgb;
	vec3 n_rock = texture(tex_rock_nor, uv_world * 0.75).rgb;
	vec3 n_cobble = texture(tex_cobble_nor, uv_cobble).rgb;

	vec3 alb = c_grass * w_grass + c_dirt * w_dirt + c_mud * w_mud + c_rock * w_rock + c_sand * w_sand + c_cobble * w_cobble;
	// Subtle macro meadow variation so 1.44 km2 never looks flat/tiled
	float macro = sin(v_world_pos.x * 0.023 + v_world_pos.z * 0.017) * 0.045 + cos(v_world_pos.x * 0.051 - v_world_pos.z * 0.039) * 0.03;
	alb *= (1.0 + macro);

	// Wet soil/mud darkening and specular sheen
	alb *= mix(1.0, 0.58, moist * 0.75);
	float rough = mix(0.90, 0.28, moist * 0.85) - w_cobble * 0.14;
	rough = clamp(rough, 0.20, 0.96);

	// Normalize blended normal map
	float n_w = w_grass + w_dirt + w_mud + w_rock + w_sand + w_cobble;
	vec3 nor = (n_grass * (w_grass + w_sand) + n_dirt * (w_dirt + w_mud) + n_rock * w_rock + n_cobble * w_cobble) / max(n_w, 0.001);

	if (view_mode == 1) {
		alb = mix(vec3(0.28, 0.24, 0.18), vec3(0.08, 0.56, 0.92), moist);
		rough = 0.65;
	} else if (view_mode == 2) {
		alb = mix(vec3(0.18, 0.34, 0.78), vec3(0.96, 0.32, 0.10), clamp(heat, 0.0, 1.0));
		rough = 0.65;
	} else if (view_mode == 3) {
		alb = mix(vec3(0.22, 0.56, 0.28), vec3(0.88, 0.22, 0.68), poll);
		rough = 0.65;
	}

	ALBEDO = alb;
	NORMAL_MAP = nor;
	NORMAL_MAP_DEPTH = (view_mode == 0) ? 0.85 : 0.15;
	ROUGHNESS = rough;
	METALLIC = 0.0;
}
