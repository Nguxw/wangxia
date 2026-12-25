extends Node
## 固定机位截图。shots=目录 [only=名字,名字] [size=1920x1080] [warm=帧数]

var main: Node3D
# 位置（脚下）、看向、手电开关、视角
const LIST := [
	["1-坑道纵深", Vector3(0.05, 0, 0.9), Vector3(-0.05, 1.42, -8), true, 60.0, 1.55],
	["2-拐弯处", Vector3(-0.72, 0, -11.15), Vector3(1.75, 1.42, -14.1), true, 70.0, 1.58],
	["3-防护密闭门", Vector3(5.7, 0, -12.95), Vector3(8.9, 1.22, -13.75), true, 60.0, 1.55],
	["3b-身后的门", Vector3(0.25, 0, -1.7), Vector3(-0.02, 1.2, 1.6), true, 58.0, 1.5],
	["4-通风机房", Vector3(12.0, 0, -15.6), Vector3(10.9, 1.1, -20.2), false, 68.0, 1.6],
	["5-只有手电", Vector3(0.55, 0, -3.5), Vector3(-0.35, 1.05, 1.6), true, 62.0, 1.5],
	["5b-队友的光柱", Vector3(6.6, 0, -12.85), Vector3(10.6, 1.25, -13.75), false, 46.0, 1.5, 0.0],
	["5c-走向防护门", Vector3(1.9, 0, -13.2), Vector3(8.0, 1.2, -13.6), true, 62.0, 1.5],
	["6-湿地面反射", Vector3(0.30, 0, 1.1), Vector3(-0.05, 0.42, -6.6), false, 50.0, 0.72],
	["7-两个队友", Vector3(11.75, 0, -20.7), Vector3(10.95, 1.02, -15.2), false, 50.0, 1.5],
	["7b-蹲着的队友", Vector3(12.0, 0, -15.9), Vector3(10.9, 0.75, -17.1), false, 48.0, 1.45],
	["7c-举手电的队友", Vector3(9.45, 0, -12.95), Vector3(10.95, 1.34, -13.45), true, 40.0, 1.55],
	["8-全景俯看", Vector3(0.0, 0, -4.6), Vector3(0.9, 0.6, -7.4), true, 60.0, 1.6],
	["9-墙面近看", Vector3(-0.4, 0, -3.4), Vector3(-1.35, 1.25, -4.1), true, 50.0, 1.45],
]

func _ready() -> void:
	var dir: String = main.args["shots"]; DirAccess.make_dir_recursive_absolute(dir)
	var only: PackedStringArray = (main.args.get("only", "") as String).split(",", false)
	var w := get_window(); var s := (main.args.get("size", "1920x1080") as String).split("x")
	w.size = Vector2i(int(s[0]), int(s[1]))
	if DisplayServer.window_get_vsync_mode() != 0: DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	var warm := int(main.args.get("warm", "70"))
	var p: CharacterBody3D = main.player
	p.driven = true; main.air._next_dip = 1.0e6 # 拍照时灯别闪
	for q: Array in LIST:
		if only.size() > 0 and not Array(only).any(func(o: String) -> bool: return (q[0] as String).begins_with(o)): continue
		p.position = q[1]; p.reset_physics_interpolation(); p._eye = q[5]
		var d: Vector3 = (q[2] as Vector3) - (q[1] as Vector3) - Vector3.UP * float(q[5])
		p.yaw = atan2(-d.x, -d.z); p.pitch = atan2(d.y, Vector2(d.x, d.z).length()); p.cam.fov = q[4]; p.torch.on = q[3]; p._lag = Quaternion.IDENTITY
		p.set_meta("hold_eye", q[5])
		# 第七项：举手电的队友动作停在第几秒
		if q.size() > 6: main.mates[0].ap.speed_scale = 0.0; main.mates[0].ap.seek(float(main.args.get("at", q[6])), true)
		else: main.mates[0].ap.speed_scale = 1.0
		for i in warm: await get_tree().process_frame
		await RenderingServer.frame_post_draw
		var im := get_viewport().get_texture().get_image()
		im.save_png("%s/%s.png" % [dir, q[0]])
		print("拍好 ", q[0], " ", im.get_size())
	get_tree().quit()
