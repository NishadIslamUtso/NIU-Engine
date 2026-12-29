shader_type spatial;
render_mode cull_disabled, diffuse_burley, specular_schlick_ggx;

uniform vec3 base_color : source_color = vec3(1.0, 1.0, 1.0);
uniform vec3 tip_color : source_color = vec3(1.0, 1.0, 1.0);
uniform float wind_strength = 0.16;
uniform float wind_speed = 1.9;
uniform float blade_height = 0.6;
uniform bool use_instance_color = true;

varying float v_h;

void vertex() {
	v_h = clamp(VERTEX.y / max(blade_height, 0.05), 0.0, 1.0);
	vec3 world_origin = (MODEL_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	float gust = sin(TIME * wind_speed + world_origin.x * 0.14 + world_origin.z * 0.11)
		+ 0.45 * cos(TIME * (wind_speed * 1.75) + world_origin.x * 0.23 - world_origin.z * 0.17);
	float sway = v_h * v_h * wind_strength;
	VERTEX.x += gust * sway;
	VERTEX.z += gust * sway * 0.55;
}

void fragment() {
	float t = smoothstep(0.0, 1.0, v_h);
	// Gentle linear root-to-tip shading multiplier (never double-darkens instance colors!)
	vec3 grad = mix(vec3(0.48, 0.58, 0.38), vec3(1.18, 1.26, 0.92), t);
	vec3 col = grad * (use_instance_color ? COLOR.rgb : tip_color);
	ALBEDO = col;
	ROUGHNESS = 0.86;
	SPECULAR = 0.18;
	BACKLIGHT = col * 0.32 * t;
}
