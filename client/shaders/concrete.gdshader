// 露着模板印的混凝土：拱圈、门洞、台座。UV 是米。
shader_type spatial;
uniform sampler2D tex_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D tex_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform float metres = 1.7;
uniform vec3 tint : source_color = vec3(0.80, 0.80, 0.76);
uniform float damp = 0.4;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec4 A = texture(tex_a, UV / metres), N = texture(tex_n, UV / metres);
	vec4 n0 = texture(noise, vec2(wp.x + wp.z, wp.y) / 4.3), n2 = texture(noise, vec2(wp.x + wp.z, wp.y) / 0.9);
	float w = smoothstep(0.60, 0.80, n0.a * 0.5 + n0.r * 0.6 + (damp - 0.5) * 0.4) + smoothstep(0.35, 0.0, wp.y + (n2.r - 0.5) * 0.4) * 0.6;
	w = clamp(w, 0.0, 1.0);
	A.rgb *= tint * (0.72 + 0.5 * n0.g) * mix(1.0, 0.52, w);
	ALBEDO = A.rgb;
	ROUGHNESS = N.b * mix(1.0, 0.55, w);
	NORMAL_MAP = vec3(N.rg, 1.0);
	NORMAL_MAP_DEPTH = 1.3;
	AO = N.a; AO_LIGHT_AFFECT = 0.45; SPECULAR = 0.42;
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
