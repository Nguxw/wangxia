extends CharacterBody3D
## 第一人称：WASD 走，鼠标看，F 手电，Shift 快走，Ctrl/C 蹲，Esc 放开鼠标。

signal step(wet: float, fast: bool)

const WALK := 2.3
const RUN := 4.2
const CROUCH := 1.1
const EYE := 1.62

var head := Node3D.new()
var cam := Camera3D.new()
var torch := preload("res://game/torch.gd").new()
var yaw := 0.0
var pitch := 0.0
var auto := Vector2.ZERO      # 自动走动时代替按键
var driven := false
var _walked := 0.0
var _bob := 0.0
var _eye := EYE
var _lag := Quaternion.IDENTITY
var _sway := Vector2.ZERO
var ground: Callable

func _ready() -> void:
	var c := CollisionShape3D.new(); var s := CapsuleShape3D.new(); s.radius = 0.27; s.height = 1.75; c.shape = s; c.position.y = 0.875
	add_child(c)
	add_child(head); head.add_child(cam)
	cam.fov = 64.0; cam.near = 0.04; cam.far = 60.0
	add_child(torch); torch.top_level = true; torch.skip = [get_rid()]
	head.position.y = EYE

func look(dx: float, dy: float) -> void:
	yaw = wrapf(yaw - dx, -PI, PI); pitch = clampf(pitch - dy, -1.45, 1.45)

func _unhandled_input(ev: InputEvent) -> void:
	if ev is InputEventMouseMotion and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED and not driven:
		look(ev.screen_relative.x * 0.0021, ev.screen_relative.y * 0.0021)

func _physics_process(dt: float) -> void:
	var m := auto; var run := false; var low := false
	if not driven:
		m = Vector2(float(Input.is_physical_key_pressed(KEY_D) or Input.is_physical_key_pressed(KEY_RIGHT)) - float(Input.is_physical_key_pressed(KEY_A) or Input.is_physical_key_pressed(KEY_LEFT)),
			float(Input.is_physical_key_pressed(KEY_S) or Input.is_physical_key_pressed(KEY_DOWN)) - float(Input.is_physical_key_pressed(KEY_W) or Input.is_physical_key_pressed(KEY_UP))).limit_length(1.0)
		run = Input.is_physical_key_pressed(KEY_SHIFT); low = Input.is_physical_key_pressed(KEY_CTRL) or Input.is_physical_key_pressed(KEY_C)
	var sp := CROUCH if low else (RUN if run else WALK)
	var want := Basis(Vector3.UP, yaw) * Vector3(m.x, 0, m.y) * sp
	velocity = velocity.lerp(want, 1.0 - exp(-dt * (9.0 if want.length() > 0.1 else 12.0)))
	velocity.y = 0.0
	move_and_slide()
	position.y = 0.0
	_eye = float(get_meta("hold_eye")) if has_meta("hold_eye") else lerpf(_eye, 1.02 if low else EYE, 1.0 - exp(-dt * 9.0))
	var v := Vector2(get_real_velocity().x, get_real_velocity().z).length()
	_walked += v * dt
	var stride := 0.98 if run else (0.52 if low else 0.72)
	_bob += v * dt / stride * PI
	if _walked > stride:
		_walked = 0.0
		step.emit(ground.call(global_position) if ground.is_valid() else 0.0, run)
	if v < 0.1: _walked = minf(_walked, stride * 0.5)

func _process(dt: float) -> void:
	rotation.y = 0.0
	var v := clampf(velocity.length() / RUN, 0.0, 1.0)
	var t := Time.get_ticks_msec() / 1000.0
	head.position = Vector3(cos(yaw) * sin(_bob) * 0.012 * v, _eye - absf(sin(_bob)) * 0.034 * v + sin(t * 1.3) * 0.003, -sin(yaw) * sin(_bob) * 0.012 * v)
	head.rotation = Vector3(pitch + sin(t * 0.9) * 0.0012, yaw + sin(t * 0.63) * 0.0016, sin(_bob) * 0.0035 * v)
	# 手电拿在右手，转身时慢半拍
	var q := Quaternion(head.global_basis.orthonormalized())
	_lag = q if _lag == Quaternion.IDENTITY else _lag.slerp(q, 1.0 - exp(-dt * 13.0))
	var b := Basis(_lag)
	var wob := Vector3(sin(t * 1.1) * 0.006 + sin(_bob) * 0.012 * v, sin(t * 0.77) * 0.005 + absf(cos(_bob)) * 0.014 * v, 0)
	torch.global_transform = Transform3D(b * Basis.from_euler(Vector3(wob.y + 0.015, wob.x + 0.035, 0)), head.get_global_transform_interpolated().origin + b * Vector3(0.20, -0.22, -0.12))
