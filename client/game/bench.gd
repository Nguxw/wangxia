extends Node
## 测帧数：关掉垂直同步，照 walk 的路线走，记下每一帧。  godot --path client -- bench，全屏：前面加 --fullscreen；窗口： size=宽x高； [scale=0.67] [mode=metalfx|fsr2|native]
var main: Node3D
var walk: Node
var t: PackedFloat32Array = []
var where: PackedInt32Array = []
var last := 0
var gpu := 0.0
var blind := 0     # 窗口被挡住时引擎不画，只空转，这样的帧不能算
var warm := 90

func _ready() -> void:
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED); Engine.max_fps = 0
	RenderingServer.viewport_set_measure_render_time(get_viewport().get_viewport_rid(), true)
	walk.set_physics_process(false); walk.start(); walk.done.connect(report)

func _process(_dt: float) -> void:
	var now := Time.get_ticks_usec()
	if warm > 0:
		warm -= 1
		if warm == 0: walk.set_physics_process(true)
	elif last > 0 and not DisplayServer.window_can_draw(): blind += 1
	elif last > 0: t.append((now - last) / 1000.0); where.append(walk.i); gpu += RenderingServer.viewport_get_measured_render_time_gpu(get_viewport().get_viewport_rid())
	last = now

func report() -> void:
	if blind > 0: print("注意：窗口有 %d 帧被挡住没画，已剔除" % blind)
	if t.size() < 100: print("有效帧太少，这次不算"); get_tree().quit(1); return
	var s := t.duplicate(); s.sort(); var sum := 0.0
	for x in t: sum += x
	var w := get_viewport(); var z := (w as Window).size
	print("窗口 %d×%d，三维画面 %d×%d（%s ×%.2f）" % [z.x, z.y, int(z.x * w.scaling_3d_scale), int(z.y * w.scaling_3d_scale), ["bilinear", "fsr1", "fsr2", "metalfx 空间", "metalfx 时间"][w.scaling_3d_mode], w.scaling_3d_scale])
	print("%d 帧，平均 %.1f 帧/秒，中位 %.2f 毫秒，95%% %.2f，99%% %.2f，最慢 %.2f；显存 %.0f MB；%s" % [t.size(), 1000.0 * t.size() / sum, s[s.size() / 2], s[int(s.size() * 0.95)], s[int(s.size() * 0.99)], s[s.size() - 1], RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_VIDEO_MEM_USED) / 1048576.0, RenderingServer.get_video_adapter_name()])
	var by := {}
	for k in t.size(): by[where[k]] = (by.get(where[k], Vector2.ZERO) as Vector2) + Vector2(t[k], 1)
	var o := ""
	for k: int in by: o += "%d:%.0f " % [k, 1000.0 * by[k].y / by[k].x]
	print("各段帧数 ", o)
	print("显卡每帧 %.2f 毫秒；窗口在第 %d 块屏（%.0f 赫兹），有焦点 %s" % [gpu / t.size(), DisplayServer.window_get_current_screen(), DisplayServer.screen_get_refresh_rate(DisplayServer.window_get_current_screen()), w.has_focus()])
	get_tree().quit()
