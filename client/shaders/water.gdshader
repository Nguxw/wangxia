// 排水沟和蓄水池里的水面
shader_type spatial;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform vec3 deep : source_color = vec3(0.030, 0.034, 0.026);
uniform vec2 flow = vec2(0.012, 0.0);
uniform float ripple = 0.10;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 q = wp.xz;
	vec2 a = texture(noise, q * 0.9 + flow * TIME).rg, b = texture(noise, q.yx * 1.7 - flow * TIME * 1.6).gb;
	float scum = smoothstep(0.58, 0.70, texture(noise, q * 0.55 + flow * TIME * 0.3).r * 0.6 + texture(noise, q * 3.1).b * 0.4);
	ALBEDO = mix(deep, vec3(0.13, 0.12, 0.09), scum * 0.7);
	ROUGHNESS = mix(0.03, 0.6, scum);
	NORMAL_MAP = vec3((a + b - 1.0) * ripple * (1.0 - scum) + 0.5, 1.0);
	SPECULAR = 0.32;
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
