// 防护服：洋红换成识别色，青色是面罩玻璃。玻璃后面能看到一张脸（照片贴在椭球上，换角度会错开）。
// CUSTOM0 是绑骨前的位置，脸和泥点都按它算，不会跟着动作滑。
shader_type spatial;
render_mode cull_disabled;
uniform sampler2D tex_a : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D tex_n : filter_linear_mipmap_anisotropic;
uniform sampler2D tex_orm : filter_linear_mipmap_anisotropic;
uniform sampler2D faces : source_color, filter_linear_mipmap;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform vec3 tint : source_color = vec3(0.54, 0.05, 0.03);
uniform vec3 face_at = vec3(0.0, 1.6, 0.05);
uniform float slot = 0.0;
uniform mat4 to_rest = mat4(1.0);   // 世界 → 头不动时的坐标
varying vec3 rp;
void vertex() { rp = CUSTOM0.xyz; }

float glass_of(vec3 b) { float hi = max(b.r, max(b.g, b.b)) + 0.02; return smoothstep(0.25, 0.6, (min(b.g, b.b) - b.r) / hi) * smoothstep(0.1, 0.25, hi); }

void fragment() {
	vec3 raw = texture(tex_a, UV).rgb; vec3 base = pow(raw, vec3(0.4545)); // 分类时按照片里的颜色算
	float hi = max(base.r, max(base.g, base.b)) + 0.02;
	float band = smoothstep(0.22, 0.5, (min(base.r, base.b) - base.g) / hi) * smoothstep(0.03, 0.09, hi);
	float glass = glass_of(base);
	vec3 orm = texture(tex_orm, UV).rgb;
	vec3 col = mix(raw, tint * clamp(max(base.r, base.b) * 1.7, 0.45, 1.15), band);
	float lum = dot(col, vec3(0.3, 0.55, 0.15));
	float cloth = smoothstep(0.12, 0.3, base.r - base.b) * (1.0 - band);
	col = mix(col, mix(vec3(lum), col, 0.80) * vec3(0.70, 0.66, 0.66), cloth);
	float g = texture(noise, rp.xy * 0.9 + rp.z).r * 0.7 + texture(noise, rp.zy * 2.6).b * 0.3;
	col *= 1.0 - 0.26 * smoothstep(0.62, 0.35, g);
	float mud = smoothstep(0.50, 0.02, rp.y) * (0.15 + 0.6 * smoothstep(0.40, 0.65, g));
	col = mix(col, vec3(0.045, 0.036, 0.024), mud);
	float rough = mix(clamp(orm.g * 0.9, 0.3, 1.0), 0.95, mud);
	vec3 nm = texture(tex_n, UV).rgb;
	NORMAL_MAP = nm; NORMAL_MAP_DEPTH = 1.2;
	ALBEDO = col; ROUGHNESS = rough; METALLIC = orm.b * (1.0 - glass) * 0.8; AO = orm.r; AO_LIGHT_AFFECT = 0.4; SPECULAR = 0.5;
	BACKLIGHT = col * 0.04 * cloth;
	if (glass > 0.4) {
		vec3 eye = (to_rest * vec4(CAMERA_POSITION_WORLD, 1.0)).xyz;
		vec3 rd = normalize(rp - eye), rad = vec3(0.077, 0.112, 0.092);
		vec3 a = (rp - face_at) / rad, b = rd / rad;
		float A = dot(b, b), B = dot(a, b), C = dot(a, a) - 1.0, D = B * B - A * C;
		vec3 skin = vec3(0.004); vec3 n = vec3(0.0, 0.0, 1.0); float hit = 0.0;
		if (D > 0.0) {
			vec3 q = rp + rd * ((-B - sqrt(D)) / A) - face_at; n = normalize(q / (rad * rad));
			vec2 p = vec2(asin(clamp(q.x / rad.x, -1.0, 1.0)) * rad.x * 0.82, q.y);
			vec2 e = vec2(abs(p.x) - 0.0315, p.y);
			float shut = 1.0 - smoothstep(0.0, 0.022, abs(fract(TIME * 0.21 + slot * 0.37) - 0.5));
			p.y += shut * 0.0085 * smoothstep(1.3, 0.6, length(e / vec2(0.017, 0.0085)));
			vec2 u = p / 0.15 + vec2(0.5, 0.58);
			if (n.z > 0.05 && all(greaterThan(u, vec2(0.01))) && all(lessThan(u, vec2(0.99)))) {
				vec2 cell = vec2(mod(slot, 2.0), floor(slot * 0.5));
				skin = textureLod(faces, (vec2(u.x, 1.0 - u.y) + cell) * 0.5, 0.0).rgb * 0.85;
				hit = smoothstep(0.02, 0.22, n.z);
				float sock = exp(-dot(e * vec2(30.0, 42.0), e * vec2(30.0, 42.0))); skin *= 1.0 - 0.45 * sock;
			}
		}
		// 下沿一圈呼出来的雾
		float br = 0.5 + 0.5 * sin(TIME * 1.55 + slot * 3.3);
		float fog = smoothstep(face_at.y - 0.012 + 0.012 * br, face_at.y - 0.062, rp.y) * (0.45 + 0.4 * br);
		ALBEDO = mix(mix(vec3(0.004), skin, hit), vec3(0.42, 0.45, 0.45), fog * 0.5);
		ROUGHNESS = 0.62; METALLIC = 0.0; SPECULAR = 0.25; AO = 1.0; NORMAL_MAP = vec3(0.5, 0.5, 1.0);
		mat3 back = transpose(mat3(to_rest[0].xyz, to_rest[1].xyz, to_rest[2].xyz));
		NORMAL = normalize((VIEW_MATRIX * vec4(normalize(back * mix(vec3(0.0, 0.0, 1.0), n, 0.85)), 0.0)).xyz);
	}
}
