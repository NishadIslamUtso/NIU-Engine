shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, specular_schlick_ggx;

uniform vec3 shallow_color : source_color = vec3(0.12, 0.44, 0.58);
uniform vec3 deep_color : source_color = vec3(0.04, 0.18, 0.32);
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
	disp += gerstner(wp.xz, vec2(0.8, 0.6), 0.14 * wave_amp, 11.0, t, tan_v, bin_v);
	disp += gerstner(wp.xz, vec2(-0.5, 0.85), 0.11 * wave_amp, 6.2, t * 1.15, tan_v, bin_v);
	disp += gerstner(wp.xz, vec2(0.25, -0.95), 0.08 * wave_amp, 3.8, t * 1.35, tan_v, bin_v);
	VERTEX += disp;
	v_crest = clamp(disp.y * 4.5, 0.0, 1.0);
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	NORMAL = normalize(cross(bin_v, tan_v));
}

void fragment() {
	float fresnel = pow(1.0 - max(dot(NORMAL, VIEW), 0.0), 4.0);
	// Real water IOR = 1.333 => F0 = 0.02
	float refl = mix(0.02, 0.92, fresnel);
	vec3 col = mix(deep_color, shallow_color, 0.45 + 0.35 * sin(v_world_pos.x * 0.08 + TIME * 0.6));
	vec3 sky_tint = vec3(0.60, 0.78, 0.95);
	col = mix(col, sky_tint, refl * 0.62);
	float foam = smoothstep(0.62, 0.95, v_crest) * 0.38;
	ALBEDO = mix(col, vec3(0.92, 0.96, 1.0), foam);
	ROUGHNESS = mix(0.06, 0.25, foam);
	SPECULAR = 0.85;
	ALPHA = mix(0.82, 0.96, refl);
}
