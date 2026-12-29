shader_type spatial;
render_mode cull_back, diffuse_burley, specular_schlick_ggx;

uniform sampler2D tex_grass : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_grass_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_grass_rough : filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_dirt : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_dirt_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_dirt_rough : filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_mud : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_mud_rough : filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_rock : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_rock_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_rock_rough : filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_sand : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_sand_rough : filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_cobble : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_cobble_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D tex_cobble_rough : filter_linear_mipmap, repeat_enable;

// 0 = Realistic PBR, 1 = Moisture, 2 = Heat, 3 = Pollution
uniform int view_mode = 0;

// Packed splat weights:
// CUSTOM0 = (grass, dirt/farmland, mud, rock)
// CUSTOM1 = (sand, cobble, moisture, heat)
// UV2.x   = pollution
varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec4 v_splat_a;
varying vec4 v_splat_b;
varying float v_poll;

void vertex() {
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	v_world_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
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

	// Auto-blend exposed rocky strata on steep slopes & riverbanks
	float slope = 1.0 - clamp(v_world_normal.y, 0.0, 1.0);
	float slope_rock = smoothstep(0.16, 0.34, slope);
	w_rock = max(w_rock, slope_rock * 1.4);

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

	vec3 alb = vec3(0.0);
	float rough_pbr = 0.0;
	vec3 nor_acc = vec3(0.0);
	float n_w = 0.0;

	if (w_grass > 0.002) {
		vec3 cg = texture(tex_grass, uv_world).rgb * vec3(0.84, 1.06, 0.68);
		vec3 ng = texture(tex_grass_nor, uv_world).rgb;
		float rg = texture(tex_grass_rough, uv_world).r;
		alb += cg * w_grass;
		rough_pbr += rg * w_grass;
		nor_acc += ng * w_grass;
		n_w += w_grass;
	}
	if (w_dirt > 0.002) {
		vec3 cd = texture(tex_dirt, uv_world).rgb * vec3(0.95, 0.88, 0.78);
		vec3 nd = texture(tex_dirt_nor, uv_world).rgb;
		float rd = texture(tex_dirt_rough, uv_world).r;
		alb += cd * w_dirt;
		rough_pbr += rd * w_dirt;
		nor_acc += nd * w_dirt;
		n_w += w_dirt;
	}
	if (w_mud > 0.002) {
		vec3 cm = texture(tex_mud, uv_world).rgb * vec3(0.68, 0.60, 0.50);
		float rm = texture(tex_mud_rough, uv_world).r;
		alb += cm * w_mud;
		rough_pbr += rm * w_mud;
		nor_acc += vec3(0.5, 0.5, 1.0) * w_mud;
		n_w += w_mud;
	}
	if (w_rock > 0.002) {
		vec2 uv_rock = uv_world * 0.75;
		vec3 cr = texture(tex_rock, uv_rock).rgb * vec3(0.90, 0.92, 0.95);
		vec3 nr = texture(tex_rock_nor, uv_rock).rgb;
		float rr = texture(tex_rock_rough, uv_rock).r;
		alb += cr * w_rock;
		rough_pbr += rr * w_rock;
		nor_acc += nr * w_rock;
		n_w += w_rock;
	}
	if (w_sand > 0.002) {
		vec3 cs = texture(tex_sand, uv_world).rgb * vec3(1.04, 0.98, 0.86);
		float rs = texture(tex_sand_rough, uv_world).r;
		alb += cs * w_sand;
		rough_pbr += rs * w_sand;
		nor_acc += vec3(0.5, 0.5, 1.0) * w_sand;
		n_w += w_sand;
	}
	if (w_cobble > 0.002) {
		vec3 cc = texture(tex_cobble, uv_cobble).rgb * vec3(1.06, 1.02, 0.96);
		vec3 nc = texture(tex_cobble_nor, uv_cobble).rgb;
		float rc = texture(tex_cobble_rough, uv_cobble).r;
		alb += cc * w_cobble;
		rough_pbr += rc * w_cobble;
		nor_acc += nc * w_cobble;
		n_w += w_cobble;
	}

	// Subtle macro meadow variation so 1.44 km2 never looks flat/tiled
	float macro = sin(v_world_pos.x * 0.023 + v_world_pos.z * 0.017) * 0.045 + cos(v_world_pos.x * 0.051 - v_world_pos.z * 0.039) * 0.03;
	alb *= (1.0 + macro);

	// Wet soil/mud darkening and specular sheen
	alb *= mix(1.0, 0.58, moist * 0.75);
	float rough = mix(clamp(rough_pbr, 0.42, 0.96), 0.24, moist * 0.80) - w_cobble * 0.08;
	rough = clamp(rough, 0.18, 0.96);

	// Normalize blended normal map
	vec3 nor = (n_w > 0.001) ? (nor_acc / n_w) : vec3(0.5, 0.5, 1.0);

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
	NORMAL_MAP_DEPTH = (view_mode == 0) ? 0.92 : 0.15;
	ROUGHNESS = rough;
	METALLIC = 0.0;
}
