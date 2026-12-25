extends RefCounted
## 画面：体积雾、环境光遮蔽、间接光、反射、辉光、调色。全在这一处调。

static func environment() -> Environment:
	var e := Environment.new()
	e.background_mode = Environment.BG_COLOR
	e.background_color = Color.BLACK
	e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.ambient_light_color = Color(0.55, 0.66, 0.72)
	e.ambient_light_energy = 0.0
	e.reflected_light_source = Environment.REFLECTION_SOURCE_DISABLED
	# 色调：AgX 压高光，不会一亮就死白
	e.tonemap_mode = Environment.TONE_MAPPER_AGX
	e.tonemap_exposure = 1.55
	e.tonemap_agx_contrast = 1.4
	# 屏幕空间：缝里压暗、近处颜色互相染、水面反射
	e.ssao_enabled = true; e.ssao_radius = 0.7; e.ssao_intensity = 2.6; e.ssao_power = 1.5; e.ssao_detail = 0.6; e.ssao_horizon = 0.05; e.ssao_light_affect = 0.12; e.ssao_ao_channel_affect = 0.5
	e.ssil_enabled = true; e.ssil_radius = 3.0; e.ssil_intensity = 0.9
	e.ssr_enabled = true; e.ssr_max_steps = 64; e.ssr_fade_in = 0.08; e.ssr_fade_out = 1.6; e.ssr_depth_tolerance = 0.35
	# 雾：手电照进去能看到光柱
	e.volumetric_fog_enabled = true
	e.volumetric_fog_density = 0.017
	e.volumetric_fog_albedo = Color(0.90, 0.90, 0.88)
	e.volumetric_fog_emission_energy = 0.0
	e.volumetric_fog_anisotropy = 0.32
	e.volumetric_fog_length = 22.0
	e.volumetric_fog_detail_spread = 1.6
	e.volumetric_fog_gi_inject = 0.0
	e.volumetric_fog_ambient_inject = 0.0
	e.volumetric_fog_temporal_reprojection_enabled = true
	e.volumetric_fog_temporal_reprojection_amount = 0.88
	# 辉光：只给灯泡和水面高光一点溢出
	e.glow_enabled = true
	e.glow_intensity = 0.42; e.glow_strength = 0.95; e.glow_bloom = 0.0; e.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	e.glow_hdr_threshold = 1.1; e.glow_hdr_scale = 1.6; e.glow_hdr_luminance_cap = 10.0
	for i in 7: e.set_glow_level(i, [0.0, 0.5, 0.8, 0.9, 0.6, 0.35, 0.0][i])
	# 调色：暗部偏冷绿，亮部偏暖，稍微抽一点饱和
	e.adjustment_enabled = true
	e.adjustment_brightness = 1.0; e.adjustment_contrast = 1.0; e.adjustment_saturation = 1.0
	e.adjustment_color_correction = grade()
	return e

## 电影感调色表：33 格的三维查色表，现算
static func grade() -> ImageTexture3D:
	var n := 33; var slices: Array[Image] = []
	for b in n:
		var im := Image.create(n, n, false, Image.FORMAT_RGB8)
		for g in n:
			for r in n:
				var c := Vector3(r, g, b) / float(n - 1)
				var l := c.dot(Vector3(0.299, 0.587, 0.114))
				var s := smoothstep(0.0, 0.42, l); var h := smoothstep(0.42, 0.95, l)
				# 分离色调
				c += Vector3(-0.014, 0.004, 0.012) * (1.0 - s) * smoothstep(0.0, 0.06, l) + Vector3(0.008, 0.002, -0.008) * h
				c = c.lerp(Vector3.ONE * l, 0.10 + 0.10 * (1.0 - s))
				# 轻微的 S 曲线，黑位压实
				for k in 3:
					var x := clampf(c[k], 0.0, 1.0)
					c[k] = lerpf(x, x * x * (3.0 - 2.0 * x), 0.22)
				im.set_pixel(r, g, Color(clampf(c.x, 0, 1), clampf(c.y, 0, 1), clampf(c.z, 0, 1)))
		slices.append(im)
	var t := ImageTexture3D.new(); t.create(Image.FORMAT_RGB8, n, n, n, false, slices)
	return t
