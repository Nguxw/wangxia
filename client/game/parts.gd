extends Node
## 看时间花在哪：站在一个地方，一项一项关掉再测。  -- parts [at=x,z,朝向度数]
var main: Node3D

func _ready() -> void:
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED); Engine.max_fps = 0
	var rid := get_viewport().get_viewport_rid(); RenderingServer.viewport_set_measure_render_time(rid, true)
	var p: CharacterBody3D = main.player; p.driven = true
	var a := (main.args.get("at", "7.2,-13.2,-90") as String).split_floats(","); p.position = Vector3(a[0], 0, a[1]); p.yaw = deg_to_rad(a[2])
	var e: Environment = main.env.environment; var w := get_window()
	var spots := main.find_children("*", "Light3D", true, false)
	var env := func(k: String, off: Variant) -> Array: var v: Variant = e.get(k); return [func() -> void: e.set(k, off), func() -> void: e.set(k, v)]
	var tests := {
		"全开": [func() -> void: pass, func() -> void: pass],
		"关 SSIL": env.call("ssil_enabled", false), "关 SSAO": env.call("ssao_enabled", false), "关 SSR": env.call("ssr_enabled", false), "关 体积雾": env.call("volumetric_fog_enabled", false), "关 辉光": env.call("glow_enabled", false), "关 调色": env.call("adjustment_enabled", false),
		"关 全部影子": [func() -> void: for l: Light3D in spots: if l.name != &"": l.set_meta("s", l.shadow_enabled); l.shadow_enabled = false, func() -> void: for l: Light3D in spots: l.shadow_enabled = l.get_meta("s")],
		"影子变硬": [func() -> void: for l: Light3D in spots: l.set_meta("z", l.light_size); l.light_size = 0.0, func() -> void: for l: Light3D in spots: l.light_size = l.get_meta("z")],
		"软影子 3": [func() -> void: RenderingServer.positional_soft_shadow_filter_set_quality(3), func() -> void: RenderingServer.positional_soft_shadow_filter_set_quality(2)],
		"软影子 4": [func() -> void: RenderingServer.positional_soft_shadow_filter_set_quality(4), func() -> void: RenderingServer.positional_soft_shadow_filter_set_quality(2)],
		"关 手电影子": [func() -> void: main.player.torch.spot.shadow_enabled = false, func() -> void: main.player.torch.spot.shadow_enabled = true],
		"关 队友手电": [func() -> void: for m: Node3D in main.mates: m.spot.visible = false, func() -> void: for m: Node3D in main.mates: m.spot.visible = true],
		"关 顶灯影子": [func() -> void: for l: Light3D in main.tunnel.get_node("Lights").get_children(): l.shadow_enabled = false, func() -> void: for l: Light3D in main.tunnel.get_node("Lights").get_children(): l.shadow_enabled = true],
		"SSR 48 步": env.call("ssr_max_steps", 48),
		"藏队友": [func() -> void: for m: Node3D in main.mates: m.visible = false, func() -> void: for m: Node3D in main.mates: m.visible = true],
		"藏灰尘水滴": [func() -> void: main.air.visible = false, func() -> void: main.air.visible = true],
		"藏贴花": [func() -> void: main.tunnel.get_node("Decals").visible = false, func() -> void: main.tunnel.get_node("Decals").visible = true],
		"藏反射探针": [func() -> void: main.tunnel.get_node("Probes").visible = false, func() -> void: main.tunnel.get_node("Probes").visible = true],
		"雾 96 格": [func() -> void: RenderingServer.environment_set_volumetric_fog_volume_size(96, 96), func() -> void: RenderingServer.environment_set_volumetric_fog_volume_size(128, 128)],
		"SSIL 低": [func() -> void: RenderingServer.environment_set_ssil_quality(RenderingServer.ENV_SSIL_QUALITY_LOW, true, 0.5, 4, 50, 300), func() -> void: RenderingServer.environment_set_ssil_quality(RenderingServer.ENV_SSIL_QUALITY_MEDIUM, true, 0.5, 4, 50, 300)],
		"SSAO 半": [func() -> void: RenderingServer.environment_set_ssao_quality(RenderingServer.ENV_SSAO_QUALITY_MEDIUM, true, 0.5, 2, 50, 300), func() -> void: RenderingServer.environment_set_ssao_quality(RenderingServer.ENV_SSAO_QUALITY_HIGH, false, 0.5, 2, 50, 300)],
		"SSR 半": [func() -> void: RenderingServer.environment_set_ssr_half_size(true), func() -> void: RenderingServer.environment_set_ssr_half_size(false)],
		"不放大": [func() -> void: w.set_meta("m", w.scaling_3d_mode); w.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR, func() -> void: w.scaling_3d_mode = w.get_meta("m")],
		"分辨率减半": [func() -> void: w.scaling_3d_scale *= 0.5, func() -> void: w.scaling_3d_scale *= 2.0],
	}
	for i in 150: await get_tree().process_frame
	for k: String in tests:
		(tests[k][0] as Callable).call()
		for i in 25: await get_tree().process_frame
		var t0 := Time.get_ticks_usec(); var g := 0.0; var c := 0.0; var n := 70
		for i in n:
			await get_tree().process_frame
			g += RenderingServer.viewport_get_measured_render_time_gpu(rid); c += RenderingServer.viewport_get_measured_render_time_cpu(rid) + RenderingServer.get_frame_setup_time_cpu()
		print("%-14s 每帧 %6.2f 毫秒  显卡 %6.2f  提交 %5.2f" % [k, (Time.get_ticks_usec() - t0) / 1000.0 / n, g / n, c / n])
		(tests[k][1] as Callable).call()
	print("绘制调用 %d，三角形 %d，窗口 %s" % [RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME), RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME), w.size])
	get_tree().quit()
