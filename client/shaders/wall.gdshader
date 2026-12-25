// 坑道的墙和拱顶：下半截绿墙裙，上半截白灰，起皮脱落，渗水，墙根返碱。
// UV 是米：x 沿坑道走，y 沿墙往上（到拱顶是弧长）。离地高度直接用世界坐标的 y。
shader_type spatial;
render_mode cull_back;

uniform sampler2D white1_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D white1_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D white2_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D white2_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D green1_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D green1_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D green2_a : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D green2_n : repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D noise : repeat_enable, filter_linear_mipmap;

uniform float dado = 1.28;      // 墙裙高
uniform float wear = 0.5;       // 掉皮的程度
uniform float damp = 0.5;       // 潮的程度
uniform vec3 paint_tint : source_color = vec3(0.80, 1.0, 0.92);
uniform vec3 lime_tint : source_color = vec3(0.86, 0.88, 0.87);

varying float high;

void vertex() { high = (MODEL_MATRIX * vec4(VERTEX, 1.0)).y; }

void fragment() {
	vec2 p = UV;
	vec4 n0 = texture(noise, p / vec2(9.7, 8.3));
	vec4 n1 = texture(noise, p / vec2(3.7, 3.1) + 0.37);
	vec4 n2 = texture(noise, p / 1.1 + 0.11);

	// 白灰：两张照片按大块噪声交替，避免看出重复
	vec2 wa = p / 2.05, wb = p / 2.05 * vec2(-0.94, 0.94) + vec2(0.31, 0.47);
	vec4 a1 = texture(white1_a, wa), a2 = texture(white2_a, wb);
	vec4 m1 = texture(white1_n, wa), m2 = texture(white2_n, wb);
	m2.r = 1.0 - m2.r;
	float pick = smoothstep(0.46, 0.54, n0.r + (a2.a - a1.a) * 0.05 + (n2.b - 0.5) * 0.08);
	vec4 al = mix(a1, a2, pick), nl = mix(m1, m2, pick);
	{ // 第三层：同一张照片换个位置再盖一遍，大面积看不出重复
		vec2 wc = p / 1.83 + vec2(0.63, 0.21); vec4 a3 = texture(white1_a, wc), m3 = texture(white1_n, wc);
		float t = smoothstep(0.50, 0.56, texture(noise, p / vec2(6.3, 5.1) + 0.67).g + (a3.a - al.a) * 0.05);
		al = mix(al, a3, t); nl = mix(nl, m3, t);
	}
	al.rgb *= lime_tint;

	// 墙裙：上面漆还在，越靠地越烂
	vec2 ga = p / 1.92 + vec2(0.0, 0.12), gb = p / 1.92 + vec2(0.43, 0.29);
	vec4 g1 = texture(green1_a, ga), g2 = texture(green2_a, gb);
	vec4 k1 = texture(green1_n, ga), k2 = texture(green2_n, gb);
	{
		vec2 gc = p / 2.07 * vec2(-1.0, 1.0) + vec2(0.58, 0.47); vec4 g3 = texture(green1_a, gc), k3 = texture(green1_n, gc); k3.r = 1.0 - k3.r;
		float t = smoothstep(0.48, 0.53, texture(noise, p / vec2(4.9, 6.7) + 0.29).r + (g3.a - g1.a) * 0.05);
		g1 = mix(g1, g3, t); k1 = mix(k1, k3, t);
	}
	float rot = n0.g * 0.9 + n1.r * 0.35 + (0.5 - high) * 0.22 + (wear - 0.5) * 0.6;
	float bad = smoothstep(0.688, 0.712, rot + (g1.a - g2.a) * 0.05 + (n2.r - 0.5) * 0.11 + (n1.b - 0.5) * 0.07);
	vec4 ag = mix(g1, g2, bad), ng = mix(k1, k2, bad);
	ag.rgb *= mix(vec3(1.0), paint_tint * 1.12, smoothstep(0.75, 0.95, ag.a));

	// 墙裙上沿：手刷的边，压一道深线
	float edge = high - dado - (n2.b - 0.5) * 0.012;
	float up = smoothstep(-0.0015, 0.0015, edge);
	float line = smoothstep(0.018, 0.014, abs(edge + 0.010)) * smoothstep(0.3, 0.7, ag.a) * smoothstep(0.38, 0.46, n2.g);
	vec4 A = mix(ag, al, up), N = mix(ng, nl, up);
	A.rgb = mix(A.rgb, vec3(0.022, 0.040, 0.032), line * 0.85 * (1.0 - up));

	// 潮：从拱顶的缝里往下淌，竖着拉长；墙根也往上返潮
	float run = texture(noise, vec2(p.x / 5.0, p.y / 9.0)).a * 0.6 + texture(noise, vec2(p.x / 13.0, 0.4)).r * 0.75;
	float wet = smoothstep(0.80, 0.98, run + (damp - 0.5) * 0.5 + (n2.r - 0.5) * 0.14);
	float foot = smoothstep(0.55, 0.0, high + (n1.g - 0.5) * 0.7) * 0.7;
	float w = max(wet * 0.9, foot);
	A.rgb *= mix(vec3(1.0), vec3(0.50, 0.49, 0.45), w * 0.85);
	float rough = N.b * mix(1.0, 0.70, w);

	// 返碱：湿痕边上一圈白，墙根一条
	float rim = smoothstep(0.10, 0.45, wet) * smoothstep(0.9, 0.5, wet) * smoothstep(0.5, 0.62, n2.b * 0.6 + n1.b * 0.4);
	float top = 0.22 + 0.42 * n1.r;
	float base = smoothstep(top, top - 0.16, high) * smoothstep(0.0, 0.05, high) * smoothstep(0.50, 0.70, n2.b * 0.45 + n2.r * 0.40 + n0.b * 0.15) * smoothstep(0.42, 0.62, texture(noise, vec2(p.x / 7.7, 0.83)).g);
	float salt = clamp(max(rim * 0.6, base) * 0.8, 0.0, 1.0);
	A.rgb = mix(A.rgb, vec3(0.60, 0.59, 0.54), salt * 0.8);
	rough = mix(rough, 0.95, salt);

	// 灰和脏：墙根的泥点，人手够得着那条的油泥，拱顶的霉
	float mud = smoothstep(0.20, 0.0, high + (n2.b - 0.5) * 0.22);
	float hands = exp(-pow((high - 1.05) / 0.22, 2.0)) * smoothstep(0.45, 0.75, n1.g) * 0.32;
	float mould = smoothstep(1.7, 2.6, high) * smoothstep(0.52, 0.70, n1.b * 0.4 + n0.b * 0.25 + n1.r * 0.35) * 0.55;
	A.rgb *= mix(vec3(1.0), vec3(0.30, 0.27, 0.21), mud * 0.75);
	A.rgb *= mix(vec3(1.0), vec3(0.42, 0.40, 0.33), hands);
	A.rgb *= mix(vec3(1.0), vec3(0.26, 0.27, 0.24), mould);
	A.rgb *= 0.86 + 0.28 * n0.b;

	ALBEDO = A.rgb;
	ROUGHNESS = clamp(rough, 0.12, 1.0);
	NORMAL_MAP = vec3(N.rg, 1.0);
	NORMAL_MAP_DEPTH = 1.25;
	AO = N.a;
	AO_LIGHT_AFFECT = 0.45;
	SPECULAR = 0.42;
	if (VIEWPORT_SIZE.x == VIEWPORT_SIZE.y) ROUGHNESS = max(ROUGHNESS, 0.55); // 反射探针在拍（方画面）：不要灯泡的镜面高光，不然一模糊就爆白
}
