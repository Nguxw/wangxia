// 灯泡和玻璃罩：亮的时候自己发光，边上暗一点；灭的时候是蒙灰的玻璃
shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back;
uniform vec3 light_color : source_color = vec3(1.0, 0.72, 0.42);
uniform float energy = 0.0;
uniform float core = 3.0;
uniform vec3 body : source_color = vec3(0.45, 0.46, 0.42);
uniform float opacity = 0.45;
void fragment() {
	float f = clamp(dot(NORMAL, VIEW), 0.0, 1.0);
	ALBEDO = body;
	ROUGHNESS = 0.22;
	SPECULAR = 0.5;
	EMISSION = light_color * energy * (0.35 + core * pow(f, 3.0));
	ALPHA = clamp(mix(0.92, opacity, f) + min(energy, 1.0), 0.0, 1.0);
}
