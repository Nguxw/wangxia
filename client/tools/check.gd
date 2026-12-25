extends SceneTree
## 自动检查操作：用假的按键事件走路、撞墙、开关手电、蹲下、放开鼠标、切画质。
## 运行：godot --path client --script res://tools/check.gd [-- 截图路径]
var bad := 0

func key(k: Key, down: bool) -> void:
	var e := InputEventKey.new(); e.physical_keycode = k; e.keycode = k; e.pressed = down; Input.parse_input_event(e)

func hold(k: Key, secs: float) -> void:
	key(k, true); await create_timer(secs).timeout; key(k, false); await create_timer(0.25).timeout

func tap(k: Key) -> void:
	key(k, true); await process_frame; key(k, false); await create_timer(0.15).timeout

func ok(what: String, good: bool, more := "") -> void:
	print("通过 " if good else "没过 ", what, "  ", more)
	if not good: bad += 1

func _initialize() -> void:
	var m: Node3D = (load("res://scenes/main.tscn") as PackedScene).instantiate(); root.add_child(m)
	await create_timer(1.5).timeout
	var p: CharacterBody3D = m.player; var steps := [0, 0]
	p.step.connect(func(wet: float, _f: bool) -> void: steps[1 if wet > 0.5 else 0] += 1)
	ok("鼠标锁住", Input.mouse_mode == Input.MOUSE_MODE_CAPTURED)
	if OS.get_cmdline_user_args().size() > 0:
		await create_timer(1.5).timeout; await RenderingServer.frame_post_draw; root.get_texture().get_image().save_png(OS.get_cmdline_user_args()[0])
	var a := p.position; await hold(KEY_W, 2.0)
	ok("往前走", absf((a - p.position).z - 4.4) < 0.7, "2 秒走了 %.2f 米" % (a - p.position).length())
	a = p.position; key(KEY_SHIFT, true); await hold(KEY_W, 1.0); key(KEY_SHIFT, false)
	ok("快走", (a - p.position).length() > 3.2, "1 秒 %.2f 米" % (a - p.position).length())
	ok("脚步声", steps[0] + steps[1] >= 5, "干地 %d 步，水里 %d 步" % steps)
	await hold(KEY_A, 1.5); ok("左墙挡得住", p.position.x > -1.10 and p.position.x < -0.9, "x=%.2f" % p.position.x)
	await hold(KEY_D, 2.0); ok("右墙（或条凳）挡得住", p.position.x < 1.10 and p.position.x > 0.4, "x=%.2f" % p.position.x)
	var on: bool = p.torch.on; await tap(KEY_F); ok("关手电", p.torch.on != on); await tap(KEY_F); ok("开手电", p.torch.on == on)
	key(KEY_C, true); await create_timer(0.9).timeout; ok("蹲下", p._eye < 1.15, "眼睛高 %.2f 米" % p._eye); key(KEY_C, false); await create_timer(0.9).timeout; ok("站起来", p._eye > 1.55)
	var y: float = p.yaw; var mv := InputEventMouseMotion.new(); mv.screen_relative = Vector2(200, 0); mv.relative = mv.screen_relative; Input.parse_input_event(mv); await create_timer(0.1).timeout
	ok("转头", absf(p.yaw - y) > 0.3, "%.2f 弧度" % (p.yaw - y))
	await tap(KEY_3); var s3 := root.scaling_3d_scale; await tap(KEY_1); ok("切画质", root.scaling_3d_scale <= s3, "高 %.2f，省 %.2f" % [s3, root.scaling_3d_scale]); await tap(KEY_2)
	await tap(KEY_ESCAPE); ok("Esc 放开鼠标", Input.mouse_mode == Input.MOUSE_MODE_VISIBLE)
	# 所有碰撞体挡不挡得住：从 B 段冲门扇、从机房冲风机和滤毒罐、从通道冲队友
	for q: Array in [["门扇", Vector3(7.8, 0, -13.7), Vector2(0, -1), func() -> bool: return p.position.z > -14.35], ["风机", Vector3(11.3, 0, -18.4), Vector2(-1, 0), func() -> bool: return p.position.x > 10.7], ["滤毒罐", Vector3(11.7, 0, -18.4), Vector2(1, 0), func() -> bool: return p.position.x < 12.35], ["队友", Vector3(9.6, 0, -13.35), Vector2(1, 0), func() -> bool: return p.position.x < 10.55]]:
		p.driven = true; p.yaw = 0.0; p.position = q[1]; p.auto = q[2]; await create_timer(1.2).timeout; p.auto = Vector2.ZERO
		ok("挡得住：" + q[0], (q[3] as Callable).call(), "停在 %.2f, %.2f" % [p.position.x, p.position.z])
	print("没过的有 %d 项" % bad); quit(bad)
