// 小件：搪瓷、玻璃罩外圈、木头、布。照片贴图可有可无。
shader_type spatial;
uniform sampler2D tex_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic, hint_default_white;
uniform sampler2D tex_n : repeat_enable, filter_linear_mipmap_anisotropic, hint_normal;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform float metres = 0.6;
uniform vec3 tint : source_color = vec3(1.0);
uniform float rough = 0.7;
uniform float from_tex = 0.0;
uniform float grime = 0.4;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec4 A = texture(tex_a, UV / metres), N = texture(tex_n, UV / metres);
	vec4 n = texture(noise, (wp.xy + wp.zz) / 0.8), m = texture(noise, (wp.zy + wp.xx) / 0.21);
	float g = smoothstep(0.45, 0.8, n.r * 0.6 + m.b * 0.4) * grime;
	ALBEDO = mix(vec3(1.0), A.rgb, from_tex) * tint * mix(1.0, 0.45, g);
	ROUGHNESS = clamp(mix(rough, N.b, from_tex) + g * 0.35, 0.05, 1.0);
	NORMAL_MAP = vec3(mix(vec2(0.5), N.rg, from_tex), 1.0);
	SPECULAR = 0.5;
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
