// 水泥地：开裂、修补、积水。水洼是真的平面反射条件：粗糙度降到接近零、法线拉平，水滴落点有涟漪。
shader_type spatial;

uniform sampler2D floor_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D floor_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;
uniform float water = 0.5;      // 积水多少
uniform vec4 drip[6];           // xy=落点(xz) z=落下后过了几秒 w=强度

varying vec3 wp;

void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }

// 和 game/ground.gd 里同一条公式，脚步声要知道踩没踩到水
float pool(vec2 q) {
	float a = texture(noise, q / 6.1 + vec2(0.13, 0.71)).r, b = texture(noise, q / 2.3 + 0.4).g;
	return a * 0.72 + b * 0.28;
}

void fragment() {
	vec2 q = wp.xz;
	vec4 n0 = texture(noise, q / 8.0 + 0.2), n2 = texture(noise, q / 0.9);
	vec2 ua = q / 2.6, ub = vec2(q.y, -q.x) / 2.6 * 0.9 + 0.37;
	vec4 a1 = texture(floor_a, ua), a2 = texture(floor_a, ub), m1 = texture(floor_n, ua), m2 = texture(floor_n, ub);
	m2.rg = vec2(1.0 - m2.g, m2.r);
	float pick = smoothstep(0.44, 0.56, n0.g + (a2.a - a1.a) * 0.3);
	vec4 A = mix(a1, a2, pick), N = mix(m1, m2, pick);
	A.rgb *= vec3(0.62, 0.61, 0.57) * (0.75 + 0.5 * n0.r);

	float lev = pool(q) + COLOR.g * 0.30 - (A.a - 0.6) * 0.12;   // COLOR.g：靠排水沟、滴水点的地方更容易积水
	float line = 0.60 - water * 0.16;
	float damp = smoothstep(line - 0.17, line - 0.01, lev + (n2.b - 0.5) * 0.05);
	float pud = smoothstep(line, line + 0.022, lev);
	A.rgb *= mix(vec3(1.0), vec3(0.52, 0.51, 0.48), damp);
	A.rgb = mix(A.rgb, A.rgb * vec3(0.62, 0.66, 0.60) + vec3(0.004, 0.005, 0.004), pud);
	float rough = mix(N.b, 0.36, damp);
	rough = mix(rough, 0.02, pud);

	vec2 nm = (N.rg * 2.0 - 1.0) * mix(1.15, 0.0, pud);
	nm += (texture(noise, q * 0.8 + TIME * 0.006).rg - 0.5) * 0.012 * pud;
	NORMAL = normalize(mix(NORMAL, (VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz, pud));
	// 水滴的涟漪
	for (int i = 0; i < 6; i++) {
		vec2 d = q - drip[i].xy; float r = length(d);
		if (drip[i].w > 0.0 && r < 1.1) {
			float t = drip[i].z;
			float wv = sin((r - t * 0.42) * 62.0) * exp(-pow((r - t * 0.42) / 0.055, 2.0)) * exp(-t * 1.5);
			nm += normalize(d + 1e-4) * vec2(1.0, -1.0) * wv * 0.35 * drip[i].w * pud;
		}
	}
	float dirt = smoothstep(0.55, 0.8, n0.b * 0.5 + n2.r * 0.5) * (1.0 - pud);
	A.rgb *= mix(1.0, 0.72, dirt);

	ALBEDO = A.rgb;
	ROUGHNESS = rough;
	NORMAL_MAP = vec3(nm * 0.5 + 0.5, 1.0);
	AO = mix(N.a, 1.0, pud);
	AO_LIGHT_AFFECT = 0.4;
	SPECULAR = mix(0.45, 0.62, pud);
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
