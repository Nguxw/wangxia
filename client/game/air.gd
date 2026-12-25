extends Node3D
## 活的东西：滴水、涟漪、灰尘、灯闪，还有全部声音。

const Pools := preload("res://game/pools.gd")
const ZB := -13.4
# 滴水点（xz）、几秒一滴
const DRIPS := [[Vector2(0.18, -1.75), 3.1], [Vector2(-0.45, -4.8), 4.3], [Vector2(0.5, -9.0), 5.2], [Vector2(0.45, -13.5), 3.7], [Vector2(4.6, -13.8), 2.9], [Vector2(7.2, -12.95), 6.1]]

var player: Node3D
var tunnel: Node3D
var noise_img: Image
var _drops: Array[MeshInstance3D] = []
var _t: PackedFloat32Array = []
var _since: PackedFloat32Array = []
var _splash: Array[GPUParticles3D] = []
var _floors: Array[ShaderMaterial] = []
var _flick: OmniLight3D
var _flick_e := 1.0
var _glass: ShaderMaterial
var _glass_e := 1.0
var _buzz: AudioStreamPlayer3D
var _next_far := 9.0
var _next_pipe := 5.0
var _lit := 1.0
var _dip := 0.0
var _next_dip := 3.0
var rnd := RandomNumberGenerator.new()

func wav(n: String, loop := false) -> AudioStreamWAV:
	var s: AudioStreamWAV = load("res://assets/sound/%s.wav" % n)
	if loop:
		s = s.duplicate(); s.loop_mode = AudioStreamWAV.LOOP_FORWARD; s.loop_begin = 0; s.loop_end = int(s.get_length() * s.mix_rate)
	return s

func at(p: Vector3, s: AudioStream, db: float, unit := 2.5, cut := 5000.0) -> AudioStreamPlayer3D:
	var a := AudioStreamPlayer3D.new()
	a.stream = s; a.position = p; a.volume_db = db; a.unit_size = unit; a.bus = &"Tunnel"; a.max_distance = 40.0
	a.attenuation_filter_cutoff_hz = cut; a.attenuation_filter_db = -18.0; a.panning_strength = 0.8
	add_child(a); return a

func once(p: Vector3, n: String, db: float, unit := 2.5, pitch := 1.0, cut := 5000.0) -> void:
	var a := at(p, wav(n), db, unit, cut); a.pitch_scale = pitch; a.finished.connect(a.queue_free); a.play()

func click() -> void: once(player.torch.global_position, "click", -14.0, 2.0)

func _ready() -> void:
	rnd.seed = 11
	noise_img = (load("res://assets/tex/noise.png") as Texture2D).get_image()
	if noise_img.is_compressed(): noise_img.decompress()
	for n in ["floor", "floor_room"]: _floors.append(load("res://meshes/m_%s.tres" % n))
	_flick = tunnel.get_node("Lights/Flicker"); _flick_e = _flick.light_energy
	_glass = load("res://meshes/m_glass_cage.tres"); _glass_e = _glass.get_shader_parameter("energy")
	# 水滴
	var dm := SphereMesh.new(); dm.radius = 0.0035; dm.height = 0.022; dm.radial_segments = 8; dm.rings = 4
	var wm := StandardMaterial3D.new(); wm.albedo_color = Color(0.7, 0.75, 0.75); wm.roughness = 0.05; wm.metallic = 0.4
	for i in DRIPS.size():
		var m := MeshInstance3D.new(); m.mesh = dm; m.material_override = wm; m.visible = false; m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(m); _drops.append(m)
		_t.append(rnd.randf() * float(DRIPS[i][1])); _since.append(9.0)
		var g := GPUParticles3D.new(); var pm := ParticleProcessMaterial.new(); var sm := SphereMesh.new(); sm.radius = 0.003; sm.height = 0.006; sm.radial_segments = 6; sm.rings = 3; sm.material = wm
		pm.direction = Vector3.UP; pm.spread = 52.0; pm.initial_velocity_min = 0.5; pm.initial_velocity_max = 1.5; pm.gravity = Vector3(0, -9.8, 0); pm.scale_min = 0.4; pm.scale_max = 1.0
		g.amount = 9; g.lifetime = 0.34; g.one_shot = true; g.explosiveness = 1.0; g.emitting = false; g.process_material = pm; g.draw_pass_1 = sm; g.position = Vector3(DRIPS[i][0].x, 0.01, DRIPS[i][0].y); add_child(g); _splash.append(g)
	# 灰尘：手电一照才看得见
	var d := GPUParticles3D.new(); var dp := ParticleProcessMaterial.new(); var q := QuadMesh.new(); var qm := StandardMaterial3D.new()
	qm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA; qm.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES; qm.albedo_texture = load("res://assets/decals/mote.png"); qm.albedo_color = Color(0.9, 0.88, 0.82, 0.42)
	qm.specular_mode = BaseMaterial3D.SPECULAR_DISABLED; qm.diffuse_mode = BaseMaterial3D.DIFFUSE_LAMBERT_WRAP; qm.roughness = 1.0; qm.proximity_fade_enabled = false; qm.vertex_color_use_as_albedo = true
	q.size = Vector2.ONE * 0.0042; q.material = qm
	dp.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX; dp.emission_box_extents = Vector3(4.5, 1.25, 4.5); dp.gravity = Vector3(0, -0.004, 0); dp.initial_velocity_min = 0.004; dp.initial_velocity_max = 0.03; dp.spread = 180.0
	dp.turbulence_enabled = true; dp.turbulence_noise_strength = 0.05; dp.turbulence_noise_scale = 2.0; dp.turbulence_influence_min = 0.02; dp.turbulence_influence_max = 0.06; dp.scale_min = 0.35; dp.scale_max = 1.3
	var fade := Gradient.new(); fade.set_color(0, Color(1, 1, 1, 0)); fade.add_point(0.2, Color.WHITE); fade.add_point(0.8, Color.WHITE); fade.set_color(fade.get_point_count() - 1, Color(1, 1, 1, 0)); var ft := GradientTexture1D.new(); ft.gradient = fade; dp.color_ramp = ft
	d.amount = 900; d.lifetime = 14.0; d.preprocess = 14.0; d.process_material = dp; d.draw_pass_1 = q; d.name = "Dust"; d.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; d.visibility_aabb = AABB(Vector3(-6, -2, -6), Vector3(12, 5, 12)); d.local_coords = false
	add_child(d)
	# 一直响着的
	var tone := AudioStreamPlayer.new(); tone.stream = wav("tone", true); tone.volume_db = -15.0; add_child(tone); tone.play()
	at(Vector3(10.0, 1.0, -17.25), wav("blower", true), -9.0, 2.2, 1400.0).play()
	_buzz = at(Vector3(2.7, 2.4, ZB), wav("buzz", true), -25.0, 1.2); _buzz.play()
	at(Vector3(0, 2.2, -6.6), wav("buzz", true), -33.0, 1.0).play()
	at(Vector3(2.65, 0.6, ZB + 1.2), wav("trickle", true), -17.0, 1.2).play()
	player.step.connect(func(wet: float, fast: bool) -> void:
		var n := rnd.randi_range(1, 5); once(player.global_position + Vector3.UP * 0.05, ("wet%d" if wet > 0.5 else "step%d") % n, -11.0 + (4.0 if fast else 0.0), 2.0, rnd.randf_range(0.93, 1.07)))
	player.ground = pool

## 和 floor.gdshader 里的 pool() 一样：脚下有没有水
func pool(p: Vector3) -> float:
	var f := func(u: float, v: float) -> Color:
		var s := noise_img.get_size(); return noise_img.get_pixel(posmod(int(floor(u * s.x)), s.x), posmod(int(floor(v * s.y)), s.y))
	var l: float = f.call(p.x / 6.1 + 0.13, p.z / 6.1 + 0.71).r * 0.72 + f.call(p.x / 2.3 + 0.4, p.z / 2.3 + 0.4).g * 0.28
	return 1.0 if l + Pools.bias(p.x, p.z) * 0.85 * Pools.GAIN > 0.60 - Pools.WATER * 0.16 else 0.0

func _process(dt: float) -> void:
	var u := PackedVector4Array()
	for i in DRIPS.size():
		var c: Vector2 = DRIPS[i][0]; _t[i] -= dt; _since[i] += dt
		var fall := 0.72 # 从拱顶掉到地上
		if _t[i] < fall:
			var t := fall - _t[i]; _drops[i].visible = true; _drops[i].position = Vector3(c.x, 2.58 - 4.9 * t * t, c.y)
		if _t[i] <= 0.0:
			_t[i] = float(DRIPS[i][1]) * rnd.randf_range(0.75, 1.3); _drops[i].visible = false; _since[i] = 0.0; _splash[i].restart()
			once(Vector3(c.x, 0.05, c.y), "drip%d" % rnd.randi_range(1, 5), -10.5, 2.0, rnd.randf_range(0.85, 1.2))
		u.append(Vector4(c.x, c.y, _since[i], 1.0))
	for m in _floors: m.set_shader_parameter("drip", u)
	# 拐角那盏灯：接触不良，隔几秒抖一下
	_next_dip -= dt
	if _next_dip < 0.0 and _dip <= 0.0: _dip = rnd.randf_range(0.12, 0.55); _next_dip = rnd.randf_range(2.5, 9.0); once(Vector3(2.7, 2.45, ZB), "spark%d" % rnd.randi_range(1, 2), -16.0, 1.6)
	var want := 1.0
	if _dip > 0.0: _dip -= dt; want = rnd.randf_range(0.08, 0.75)
	_lit = lerpf(_lit, want, 1.0 - exp(-dt * 34.0))
	_flick.light_energy = _flick_e * _lit; _glass.set_shader_parameter("energy", _glass_e * _lit); _buzz.volume_db = -25.0 + linear_to_db(maxf(_lit, 0.05))
	# 远处
	_next_far -= dt
	if _next_far < 0.0:
		_next_far = rnd.randf_range(16.0, 34.0)
		var far: Vector3 = [Vector3(0, 1, 14), Vector3(26, 1, ZB)][rnd.randi() % 2]
		once(far, ["door1", "door2", "door3", "groan"][rnd.randi() % 4], -3.0, 9.0, rnd.randf_range(0.9, 1.05), 2500.0)
	_next_pipe -= dt
	if _next_pipe < 0.0:
		_next_pipe = rnd.randf_range(7.0, 19.0); once(Vector3(-0.9, 2.0, rnd.randf_range(-13, 0)), "pipe%d" % rnd.randi_range(1, 3), -20.0, 3.0, rnd.randf_range(0.85, 1.2))
	get_node("Dust").global_position = Vector3(player.global_position.x, 1.3, player.global_position.z)
