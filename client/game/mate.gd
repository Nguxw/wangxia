extends Node3D
## 一个穿防护服的队友：放动作、拿手电、面罩后面有脸。

const TINTS := [Color(0.55, 0.045, 0.025), Color(0.045, 0.14, 0.52), Color(0.72, 0.69, 0.60), Color(0.06, 0.30, 0.055)]
const FACE := Vector3(-0.003, 1.612, 0.094)

var slot := 0
var clip := "Torch_Look_Around"
var start := 0.0
var hand := "mixamorig_LeftHand"
var held := true               # 手电拿在手上；假就是搁在地上
var floor_torch := Transform3D()
var aim := Vector3.ZERO        # 不为零就固定照这个方向（自己的坐标）

var ap: AnimationPlayer
var skel: Skeleton3D
var spot := SpotLight3D.new()
var kit := Node3D.new()
var _mats: Array[ShaderMaterial] = []
var _bind := Transform3D()
var _head := -1
var _hand := -1

func _ready() -> void:
	var s: Node3D = load("res://assets/suit/suit.scn").instantiate(); add_child(s)
	skel = s.find_children("*", "Skeleton3D", true, false)[0]
	var body: MeshInstance3D = s.find_children("Body", "MeshInstance3D", true, false)[0]
	ap = s.find_children("*", "AnimationPlayer", true, false)[0]
	ap.play(clip); ap.seek(start, true)
	var par := {"tex_a": "suit_a.jpg", "tex_n": "suit_n.png", "tex_orm": "suit_orm.jpg", "faces": "faces.png"}
	for q in ["suit", "visor"]:
		var m := ShaderMaterial.new(); m.shader = load("res://shaders/%s.gdshader" % q)
		for k: String in par: m.set_shader_parameter(k, load("res://assets/suit/" + par[k]))
		m.set_shader_parameter("noise", load("res://assets/tex/noise.png")); m.set_shader_parameter("face_at", FACE)
		m.set_shader_parameter("tint", TINTS[slot]); m.set_shader_parameter("slot", float(slot)); _mats.append(m)
	_mats[0].next_pass = _mats[1]; body.material_override = _mats[0]
	body.gi_mode = GeometryInstance3D.GI_MODE_DYNAMIC; body.layers = 2; body.extra_cull_margin = 0.6
	_head = skel.find_bone("mixamorig_Head"); _hand = skel.find_bone(hand)
	for i in body.skin.get_bind_count():
		if body.skin.get_bind_name(i) == "mixamorig_Head" or body.skin.get_bind_bone(i) == _head: _bind = body.skin.get_bind_pose(i)
	var sb := StaticBody3D.new(); var cs := CollisionShape3D.new(); var cap := CapsuleShape3D.new()
	cap.radius = 0.26 if held else 0.34; cap.height = 1.75 if held else 1.15; cs.shape = cap; cs.position.y = cap.height * 0.5; sb.add_child(cs); sb.add_to_group("mate"); add_child(sb)
	_torch()

func _torch() -> void:
	add_child(kit); kit.top_level = true
	var mi := MeshInstance3D.new(); mi.mesh = load("res://meshes/flashlight.res"); mi.material_override = load("res://meshes/m_torch_body.tres"); mi.layers = 2; kit.add_child(mi)
	var ln := MeshInstance3D.new(); ln.mesh = load("res://meshes/flashlight_lens.res"); ln.material_override = load("res://meshes/m_torch_lens.tres"); ln.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; kit.add_child(ln)
	spot.position = Vector3(0, 0, -0.125)
	spot.spot_range = 13.0; spot.spot_angle = 27.0; spot.spot_angle_attenuation = 0.5; spot.light_energy = 26.0; spot.light_color = Color(1.0, 0.94, 0.84)
	spot.light_projector = load("res://assets/decals/cookie.png"); spot.shadow_enabled = true; spot.light_size = 0.02; spot.shadow_bias = 0.03; spot.shadow_normal_bias = 0.8
	spot.light_volumetric_fog_energy = 1.0; spot.light_bake_mode = Light3D.BAKE_DISABLED
	kit.add_child(spot)

func _process(_dt: float) -> void:
	var now := skel.global_transform * skel.get_bone_global_pose(_head) * _bind
	var inv := now.affine_inverse()
	for m in _mats: m.set_shader_parameter("to_rest", inv)
	if not held:
		kit.global_transform = global_transform * floor_torch
		return
	var h := skel.global_transform * skel.get_bone_global_pose(_hand)
	var grip := h.origin + h.basis.y.normalized() * 0.085
	var d := global_basis * aim if aim != Vector3.ZERO else (now.basis * Vector3(0, -0.16, 1.0))
	kit.global_transform = Transform3D(Basis.looking_at(d.normalized(), Vector3.UP), grip + d.normalized() * 0.03)
