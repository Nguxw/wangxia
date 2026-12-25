extends Node3D
## 手电：一盏带投影光斑的聚光灯，加两盏没有影子的补光灯，模拟照亮墙面后反弹出来的光。

var on := true
var spot := SpotLight3D.new()
var fills: Array[OmniLight3D] = []
var _hit: Array[Vector3] = []
var _pow: Array[float] = []
var _col: Array[Color] = []
var strength := 1.0
var _near := 8.0      # 光打到多远；离墙近了就收一点，等于眼睛适应
var skip: Array[RID] = []

func _ready() -> void:
	spot.spot_range = 24.0; spot.spot_angle = 34.0; spot.spot_attenuation = 1.0; spot.spot_angle_attenuation = 0.35
	spot.light_energy = 11.0; spot.light_color = Color(1.0, 0.95, 0.86)
	spot.light_projector = load("res://assets/decals/cookie.png")
	spot.shadow_enabled = true; spot.light_size = 0.012; spot.shadow_bias = 0.02; spot.shadow_normal_bias = 0.6; spot.shadow_blur = 0.9
	spot.light_volumetric_fog_energy = 0.5; spot.light_bake_mode = Light3D.BAKE_DISABLED; spot.light_specular = 0.7
	add_child(spot)
	for i in 3:
		var o := OmniLight3D.new()
		o.top_level = true; o.omni_range = 6.0; o.omni_attenuation = 1.1; o.light_specular = 0.0; o.shadow_enabled = false
		o.light_volumetric_fog_energy = 0.25; o.light_bake_mode = Light3D.BAKE_DISABLED; o.light_size = 0.6
		add_child(o); fills.append(o); _hit.append(Vector3.ZERO); _pow.append(0.0); _col.append(Color.WHITE)

func _physics_process(dt: float) -> void:
	var sp := get_world_3d().direct_space_state
	var o := global_position; var b := global_basis
	# 三束探测线：正中、偏左下、偏右上；落点就是反弹光的位置
	var dirs := [Vector3(0, 0, -1), Vector3(-0.30, -0.16, -1), Vector3(0.30, 0.10, -1)]
	var gain := [1.0, 0.55, 0.55]
	for i in 3:
		var d: Vector3 = (b * dirs[i]).normalized()
		var q := PhysicsRayQueryParameters3D.create(o, o + d * 16.0); q.exclude = skip
		var r := sp.intersect_ray(q)
		var p := o + d * 16.0; var n := -d; var e := 0.0
		if not r.is_empty():
			p = r.position; n = r.normal
			var dist := o.distance_to(p)
			e = maxf(0.0, -d.dot(n)) * 1.0 / (1.0 + dist * dist * 0.055)
		if i == 0: _near = lerpf(_near, o.distance_to(p), 1.0 - exp(-dt * 4.0))
		var k := 1.0 - exp(-dt * 16.0)
		var at := p + n * minf(0.55, 0.12 + o.distance_to(p) * 0.2)
		_hit[i] = at if _pow[i] < 0.001 else _hit[i].lerp(at, k)
		_pow[i] = lerpf(_pow[i], e * gain[i] if on else 0.0, k)
		var c := Color(0.42, 0.40, 0.36) if n.y > 0.7 else (Color(0.37, 0.45, 0.40) if p.y < 1.28 else Color(0.95, 0.92, 0.84))
		if not r.is_empty() and (r.collider as Node).is_in_group("mate"): c = Color(0.46, 0.44, 0.38) # 照在人身上：反光弱一点，也别把墙染黄
		_col[i] = _col[i].lerp(c, k)

func _process(_dt: float) -> void:
	spot.visible = on
	spot.light_energy = clampf(3.1 * _near, 4.6, 34.0) * strength
	spot.light_volumetric_fog_energy = clampf(15.0 / spot.light_energy, 0.45, 2.2) # 光柱亮度不跟着收光变
	for i in 3:
		fills[i].global_position = _hit[i]; fills[i].light_energy = _pow[i] * 0.85 * strength; fills[i].light_color = _col[i]
		fills[i].visible = _pow[i] > 0.002
