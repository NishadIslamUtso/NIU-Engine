shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, specular_schlick_ggx;

uniform sampler2D depth_tex : hint_depth_texture, filter_linear_mipmap;
uniform vec3 shallow_color : source_color = vec3(0.14, 0.46, 0.56);
uniform vec3 deep_color : source_color = vec3(0.03, 0.15, 0.28);
uniform vec3 sky_reflect_color : source_color = vec3(0.64, 0.80, 0.94);
uniform float wave_amp = 0.14;
uniform float time_scale = 1.0;

varying vec3 v_world_pos;
varying float v_crest;

vec3 gerstner(vec2 p, vec2 dir, float steep, float wl, float t, inout vec3 tangent, inout vec3 binormal) {
	float k = 6.2831853 / wl;
	float c = sqrt(9.81 / k);
	vec2 d = normalize(dir);
	float f = k * (dot(d, p) - c * t);
	float a = steep / k;
	tangent += vec3(-d.x * d.x * (steep * sin(f)), d.x * (steep * cos(f)), -d.x * d.y * (steep * sin(f)));
	binormal += vec3(-d.x * d.y * (steep * sin(f)), d.y * (steep * cos(f)), -d.y * d.y * (steep * sin(f)));
	return vec3(d.x * (a * cos(f)), a * sin(f), d.y * (a * cos(f)));
}

void vertex() {
	vec3 wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	float t = TIME * time_scale;
	vec3 tan_v = vec3(1.0, 0.0, 0.0);
	vec3 bin_v = vec3(0.0, 0.0, 1.0);
	vec3 disp = vec3(0.0);
	disp += gerstner(wp.xz, vec2(0.82, 0.57), 0.12 * wave_amp, 12.0, t, tan_v, bin_v);
	disp += gerstner(wp.xz, vec2(-0.48, 0.88), 0.09 * wave_amp, 6.8, t * 1.18, tan_v, bin_v);
	disp += gerstner(wp.xz, vec2(0.28, -0.96), 0.07 * wave_amp, 4.1, t * 1.38, tan_v, bin_v);
	VERTEX += disp;
	v_crest = clamp(disp.y * 5.0, 0.0, 1.0);
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	NORMAL = normalize(cross(bin_v, tan_v));
}

void fragment() {
	// Linearized water depth for crisp shoreline blending & foam
	float scene_depth = texture(depth_tex, SCREEN_UV).r;
	vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, scene_depth);
	vec4 view_pos = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
	view_pos.xyz /= max(view_pos.w, 0.0001);
	float depth_diff = max(0.0, -view_pos.z - (-VERTEX.z));

	// Dual-layer procedural ripple normal perturbation for sunlit glints
	vec2 p1 = v_world_pos.xz * 0.42 + vec2(TIME * 0.24, TIME * 0.13);
	vec2 p2 = v_world_pos.xz * 0.78 + vec2(-TIME * 0.19, TIME * 0.29);
	float rx = (cos(p1.x * 2.1 + sin(p1.y * 1.7)) + cos(p2.x * 2.6 - p2.y * 1.9)) * 0.045;
	float rz = (sin(p1.y * 2.3 - p1.x * 1.4) + sin(p2.y * 2.4 + p2.x * 1.8)) * 0.045;
	NORMAL = normalize(NORMAL + vec3(rx, 0.0, rz));

	float ndv = max(dot(NORMAL, VIEW), 0.0);
	float fresnel = pow(1.0 - ndv, 4.0);
	float refl = mix(0.03, 0.94, fresnel);

	// Subtle shallow caustics tint near banks
	float shallow_fac = 1.0 - clamp(depth_diff / 4.2, 0.0, 1.0);
	float caustic = 0.5 + 0.5 * sin(p1.x * 3.1 + p2.y * 2.7) * cos(p2.x * 2.4 - p1.y * 3.3);
	vec3 water_col = mix(deep_color, shallow_color, shallow_fac * 0.85 + 0.18);
	water_col += vec3(0.08, 0.14, 0.16) * caustic * shallow_fac * 0.65;
	water_col = mix(water_col, sky_reflect_color, refl * 0.68);

	// Shoreline edge foam + wave crest highlights
	float shore_foam = (1.0 - smoothstep(0.0, 0.72, depth_diff)) * (0.45 + 0.35 * sin(v_world_pos.x * 0.9 + v_world_pos.z * 0.7 + TIME * 1.8));
	float crest_foam = smoothstep(0.68, 0.98, v_crest) * 0.32;
	float foam = clamp(shore_foam * 0.78 + crest_foam, 0.0, 1.0);

	ALBEDO = mix(water_col, vec3(0.92, 0.96, 0.99), foam);
	ROUGHNESS = mix(0.05, 0.28, foam);
	SPECULAR = 0.92;
	ALPHA = clamp(smoothstep(0.0, 0.45, depth_diff) * mix(0.76, 0.97, refl) + foam * 0.35, 0.0, 0.98);
}
