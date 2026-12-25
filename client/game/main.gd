extends Node3D
## 小样的主场景：把坑道、玩家、灯光变化接起来。
## 命令行（-- 之后）：shots=目录 固定机位截图；bench 测帧数；walk 自动走一遍（配合 --write-movie 录像）。从源码跑是窗口，导出的应用直接全屏

const Look := preload("res://game/look.gd")
const Player := preload("res://game/player.gd")

const Mate := preload("res://game/mate.gd")
const Screen := preload("res://game/screen.gd")

var tunnel: Node3D
var mates: Array[Node3D] = []
var player: CharacterBody3D
var env := WorldEnvironment.new()
var args := {}
var air: Node3D
var hud: CanvasLayer

func _ready() -> void:
	for a in OS.get_cmdline_user_args():
		var q := a.split("=", true, 1); args[q[0]] = q[1] if q.size() > 1 else "1"
	tunnel = load("res://scenes/tunnel.tscn").instantiate(); add_child(tunnel)
	env.environment = Look.environment(); add_child(env)
	# 两个队友：一个在密闭通道里举着手电四处照，一个蹲在风机前面，手电搁在地上
	var a := Mate.new(); a.slot = 0; a.position = Vector3(10.95, 0, -13.35); a.rotation.y = deg_to_rad(-60); a.start = 1.5; add_child(a); mates.append(a)
	var b := Mate.new(); b.slot = 1; b.position = Vector3(11.02, 0, -17.05); b.rotation.y = deg_to_rad(-90); b.clip = "CrouchLookAroundBow"; b.held = false; add_child(b); mates.append(b)
	b.floor_torch = b.transform.affine_inverse() * Transform3D(Basis.looking_at(Vector3(-0.52, 0.16, -0.60).normalized()), Vector3(10.47, 0.209, -16.66)) # 搁在风机的水泥台角上
	player = Player.new(); player.position = Vector3(0, 0, 0.6); add_child(player)
	air = preload("res://game/air.gd").new(); air.player = player; air.tunnel = tunnel; add_child(air)
	# 调试用：-- set=ssr_enabled:0,glow_enabled:0
	for kv in (args.get("set", "") as String).split(",", false): env.environment.set(kv.get_slice(":", 0), str_to_var(kv.get_slice(":", 1)))
	if args.has("debug"): get_viewport().debug_draw = int(args["debug"]) as Viewport.DebugDraw # 2 = 只看光照
	for h in (args.get("hide", "") as String).split(",", false): (tunnel.get_node(h) if tunnel.has_node(h) else mates[int(h)]).visible = false # 查问题用：藏掉某个节点
	if args.has("mirror"): (load("res://meshes/m_floor.tres") as ShaderMaterial).set_shader_parameter("water", 3.0)
	if args.has("size"):
		var z := (args["size"] as String).split("x"); get_window().size = Vector2i(int(z[0]), int(z[1]))
	get_window().size_changed.connect(func() -> void: Screen.fit(get_window(), args))
	Screen.fit(get_window(), args)
	if args.has("shots"):
		var s := preload("res://game/shots.gd").new(); s.main = self; add_child(s)
	elif args.has("parts"): var p := preload("res://game/parts.gd").new(); p.main = self; add_child(p)
	elif args.has("walk") or args.has("bench"):
		var w := preload("res://game/walk.gd").new(); w.player = player; add_child(w)
		if args.has("bench"): var b2 := preload("res://game/bench.gd").new(); b2.main = self; b2.walk = w; add_child(b2)
		else: w.start(); w.done.connect(get_tree().quit)
	else:
		hud = preload("res://game/hud.gd").new(); hud.main = self; add_child(hud)
