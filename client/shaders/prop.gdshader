// 生成的道具：颜色一张，另一张存 法线xy / 粗糙度 / 金属度（从颜色推出来的）。
shader_type spatial;
uniform sampler2D tex_a : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D tex_n : filter_linear_mipmap_anisotropic;
uniform vec3 tint : source_color = vec3(1.0);
uniform float dust = 0.35;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec4 N = texture(tex_n, UV);
	vec3 A = texture(tex_a, UV).rgb * tint;
	float up = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y;
	float d = smoothstep(0.35, 0.95, up) * dust * (0.6 + 0.8 * texture(noise, wp.xz / 0.7).b);
	ALBEDO = mix(A, vec3(0.20, 0.185, 0.155), clamp(d, 0.0, 0.85));
	METALLIC = N.a * (1.0 - d);
	ROUGHNESS = clamp(mix(N.b, 0.95, d), 0.1, 1.0);
	NORMAL_MAP = vec3(N.rg, 1.0);
	SPECULAR = 0.5;
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
