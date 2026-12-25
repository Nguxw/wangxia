// 刷过漆的铁件：风管、线管、门框、支架。两张照片里挑一张，颜色可换，锈多少可调。
shader_type spatial;
uniform sampler2D tex_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D tex_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform float metres = 0.9;
uniform vec3 tint : source_color = vec3(1.0);
uniform vec3 base : source_color = vec3(0.36, 0.40, 0.36);  // 照片里漆的平均色，用来换色
uniform float recolor = 0.0;
uniform float rust = 0.4;
uniform float metal = 0.0;
uniform float gloss = 0.0;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec4 A = texture(tex_a, UV / metres), N = texture(tex_n, UV / metres);
	vec4 n1 = texture(noise, UV / 1.7 + wp.xz * 0.05), n2 = texture(noise, UV / 0.42);
	float lum = dot(A.rgb, vec3(0.3, 0.59, 0.11));
	A.rgb = mix(A.rgb, lum * vec3(1.05, 1.0, 0.88), smoothstep(-0.03, 0.01, A.b - A.r)); // 照片里发蓝的底漆压成中性灰
	float sound = smoothstep(0.3, 0.8, A.a);
	vec3 painted = mix(A.rgb * tint, tint * lum * 3.0, recolor);
	vec3 col = mix(mix(A.rgb, vec3(lum) * vec3(1.04, 1.0, 0.92), recolor * 0.55 * (1.0 - smoothstep(0.05, 0.12, A.r - A.b))), painted, sound);
	float r = smoothstep(0.66 - rust * 0.34, 0.76 - rust * 0.34, n1.r * 0.55 + n2.b * 0.3 + n1.b * 0.2);
	vec3 ox = mix(vec3(0.052, 0.024, 0.013), vec3(0.150, 0.066, 0.030), smoothstep(0.35, 0.75, n2.r)) * (0.6 + 0.8 * n2.b);
	col = mix(col, ox, r * 0.92);
	float dust = smoothstep(0.45, 0.95, (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y) * (0.45 + 0.4 * n1.g);
	col = mix(col, vec3(0.20, 0.185, 0.155), dust * 0.55);
	ALBEDO = col;
	METALLIC = metal * (1.0 - r) * (1.0 - dust);
	ROUGHNESS = clamp(mix(mix(N.b, N.b * 0.6, gloss), 0.92, max(r, dust * 0.8)), 0.08, 1.0);
	NORMAL_MAP = vec3(mix(N.rg, vec2(0.5) + (vec2(n2.b, n2.r) - 0.5) * 0.25, r * 0.5), 1.0);
	AO = N.a; SPECULAR = 0.5;
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
