// 面罩玻璃的反光：叠在脸上面，只加高光和环境反射
shader_type spatial;
render_mode blend_add, depth_draw_never, cull_back, shadows_disabled;
uniform sampler2D tex_a : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform vec3 face_at = vec3(0.0, 1.6, 0.05);
uniform mat4 to_rest = mat4(1.0);
varying vec3 rp;
void vertex() { rp = CUSTOM0.xyz; VERTEX += NORMAL * 0.0008; }
void fragment() {
	vec3 b = pow(texture(tex_a, UV).rgb, vec3(0.4545)); float hi = max(b.r, max(b.g, b.b)) + 0.02;
	if ((min(b.g, b.b) - b.r) / hi < 0.42) discard;
	vec3 q = rp - face_at; vec3 n = normalize(q / vec3(0.0066, 0.0078, 0.0066));
	mat3 back = transpose(mat3(to_rest[0].xyz, to_rest[1].xyz, to_rest[2].xyz));
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(back * n), 0.0)).xyz);
	float smear = smoothstep(0.45, 0.8, texture(noise, rp.xy * 5.0).r * 0.6 + texture(noise, rp.xy * vec2(21.0, 13.0)).b * 0.4);
	ALBEDO = vec3(0.012) + vec3(0.03) * smear; METALLIC = 0.0; SPECULAR = 0.75; ROUGHNESS = 0.06 + 0.22 * smear;
	ALPHA = 1.0;
}
