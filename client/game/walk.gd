extends Node
## 自动走一遍：真的用玩家的身体走（有碰撞、有脚步声），录像和测帧数都用它。
## 每个路点：走到哪、边走边看哪、走多快（1 = 平常走路）、到了以后停几秒

const PATH := [
	[Vector2(0.05, -4.2), Vector3(-0.1, 1.45, -12.0), 0.62, 0.0],
	[Vector2(0.10, -7.6), Vector3(0.15, 1.75, -13.6), 0.66, 0.0],
	[Vector2(-0.12, -10.6), Vector3(0.7, 1.2, -14.4), 0.66, 0.0],
	[Vector2(0.10, -13.0), Vector3(5.5, 1.25, -13.7), 0.60, 0.0],
	[Vector2(2.6, -13.55), Vector3(8.8, 1.3, -13.7), 0.62, 0.0],
	[Vector2(6.3, -13.35), Vector3(8.6, 1.25, -13.9), 0.62, 0.0],
	[Vector2(8.6, -13.40), Vector3(11.6, 1.25, -13.5), 0.55, 0.0],
	[Vector2(9.95, -13.85), Vector3(11.0, 1.4, -13.45), 0.45, 0.6],
	[Vector2(10.80, -14.30), Vector3(11.2, 1.2, -18.0), 0.42, 0.0],
	[Vector2(11.08, -15.30), Vector3(11.0, 1.0, -18.4), 0.45, 0.0],
	[Vector2(11.85, -15.95), Vector3(10.55, 0.95, -17.7), 0.42, 2.6],
]
signal done
var player: CharacterBody3D
var i := 0
var wait := 0.0
var at := Vector3.ZERO     # 眼睛现在盯着的点，慢慢挪过去
var stuck := 0.0
var time := 0.0

func start() -> void:
	player.position = Vector3(0, 0, 0.9); player.yaw = 0.0; player.pitch = -0.02; player.driven = true; player.torch.on = true
	player.reset_physics_interpolation(); i = 0; wait = 0.0; time = 0.0; at = Vector3(0, 1.5, -9.0)

func _physics_process(dt: float) -> void:
	time += dt
	if i >= PATH.size(): return
	var q: Array = PATH[i]; var p := Vector2(player.position.x, player.position.z)
	at = at.lerp(q[1], 1.0 - exp(-dt * 1.7))
	var e: Vector3 = at - player.position - Vector3.UP * 1.6
	player.yaw = lerp_angle(player.yaw, atan2(-e.x, -e.z), 1.0 - exp(-dt * 3.2))
	player.pitch = lerpf(player.pitch, atan2(e.y, Vector2(e.x, e.z).length()), 1.0 - exp(-dt * 3.2))
	var d: Vector2 = (q[0] as Vector2) - p
	if d.length() < 0.35 or wait > 0.0:
		if wait <= 0.0 and float(q[3]) > 0.0: wait = q[3]
		if wait > 0.0:
			player.auto = Vector2.ZERO; wait -= dt
			if wait > 0.0: return
		i += 1; stuck = 0.0
		if i >= PATH.size(): player.auto = Vector2.ZERO; print("走完一遍，%.1f 秒" % time); done.emit()
		return
	stuck += dt
	if stuck > 12.0: push_error("卡在路点 %d，位置 %s" % [i, player.position]); i = PATH.size(); done.emit(); return
	var w := Vector3(d.x, 0, d.y).normalized() * float(q[2])
	var l := Basis(Vector3.UP, player.yaw).inverse() * w
	player.auto = Vector2(l.x, l.z)
