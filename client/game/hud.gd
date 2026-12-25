extends CanvasLayer
## 开头几秒的操作提示，和放开鼠标后的那一行。平时屏幕上什么都没有。

const Screen := preload("res://game/screen.gd")
var main: Node3D
var hint := Label.new()
var note := Label.new()
var _left := 11.0
var _note := 0.0

func _ready() -> void:
	var f := SystemFont.new(); f.font_names = PackedStringArray(["PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC"]); f.font_weight = 400
	for l: Label in [hint, note]:
		l.add_theme_font_override("font", f); l.add_theme_color_override("font_color", Color(0.86, 0.85, 0.79)); l.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.85)); l.add_theme_constant_override("shadow_outline_size", 6)
		l.modulate.a = 0.0; l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER; add_child(l)
	hint.text = "W A S D 走动　　鼠标 转头　　F 手电　　Shift 快走　　C 蹲下　　Esc 放开鼠标"
	place(); get_window().size_changed.connect(place)
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED

func place() -> void:
	var z := Vector2(get_window().size); var px := int(maxf(14.0, z.y / 54.0))
	for l: Label in [hint, note]:
		l.add_theme_font_size_override("font_size", px); l.size = Vector2(z.x, px * 2.0); l.position = Vector2(0, z.y * (0.925 if l == hint else 0.86))

func say(s: String, secs := 2.5) -> void: note.text = s; _note = secs

func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT or what == NOTIFICATION_WM_WINDOW_FOCUS_OUT: free_mouse()

func free_mouse() -> void: Input.mouse_mode = Input.MOUSE_MODE_VISIBLE

func _process(dt: float) -> void:
	var loose := Input.mouse_mode != Input.MOUSE_MODE_CAPTURED
	if loose: _left = maxf(_left, 1.0); note.text = "点一下画面继续　　F11 切换全屏　　1 2 3 画质　　Q 退出"; _note = 0.3
	else: _left -= dt
	_note -= dt
	hint.modulate.a = move_toward(hint.modulate.a, 0.85 if _left > 0.0 else 0.0, dt * 1.2)
	note.modulate.a = move_toward(note.modulate.a, 0.95 if _note > 0.0 else 0.0, dt * 4.0)

func _unhandled_input(ev: InputEvent) -> void:
	var loose := Input.mouse_mode != Input.MOUSE_MODE_CAPTURED
	if ev is InputEventMouseButton and ev.pressed and loose: Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	if not (ev is InputEventKey and ev.pressed and not ev.echo): return
	match ev.physical_keycode:
		KEY_F:
			if ev.meta_pressed or ev.ctrl_pressed: full()
			else: main.player.torch.on = not main.player.torch.on; main.air.click()
		KEY_F11: full()
		KEY_ESCAPE: free_mouse()
		KEY_Q:
			if loose or ev.meta_pressed: get_tree().quit()
		KEY_1, KEY_2, KEY_3:
			Screen.level = ev.physical_keycode - KEY_1; Screen.fit(get_window(), main.args)
			say("画质：%s（三维画面 %d×%d）" % [Screen.NAMES[Screen.level], int(get_window().size.x * get_window().scaling_3d_scale), int(get_window().size.y * get_window().scaling_3d_scale)])

func full() -> void:
	var w := get_window(); w.mode = Window.MODE_WINDOWED if w.mode != Window.MODE_WINDOWED else Window.MODE_FULLSCREEN
