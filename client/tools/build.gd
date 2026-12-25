extends SceneTree
## 用代码搭出整段人防工程，写成 scenes/tunnel.tscn 和 meshes/*.res。
## 运行：godot --headless --path client --script res://tools/build.gd
## 尺寸单位是米，Y 朝上。A 段沿 -Z 走，到 (0, ZB) 右拐成 B 段沿 +X 走，过防护密闭门是 C 段（密闭通道），C 段左手是通风机房。

const Kit := preload("res://tools/kit.gd")
const Pools := preload("res://game/pools.gd")

const HW := 1.35      # 坑道半宽
const SPR := 1.6      # 直墙高
const RISE := 1.0     # 拱高
const ZS := 1.6       # A 段起点（身后的门）
const ZB := -13.4     # B 段中线
const XD := 8.6       # 门墙
const XC := 9.05      # 门墙另一面
const XE := 13.7      # C 段尽头
const DW := 0.575     # 门洞半宽
const DH := 1.95      # 门洞高
const RX := 11.4      # 机房中线
const RW := 2.1       # 机房半宽
const RS := 1.75      # 机房直墙高
const RR := 1.05      # 机房拱高
const RZ0 := -15.15
const RZ1 := -21.35
const PX0 := 10.5     # 机房门洞
const PX1 := 11.5
const TX := 0.025     # 光照图一个像素多大

var top: Node3D
var mats := {}
var fast := FastNoiseLite.new()
var rnd := RandomNumberGenerator.new()

func _init() -> void:
	var t0 := Time.get_ticks_msec()
	fast.seed = 7; fast.frequency = 0.55; fast.fractal_octaves = 4
	rnd.seed = 20
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://meshes"))
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://scenes"))
	top = Node3D.new(); top.name = "Tunnel"
	materials()
	shells()
	doors()
	lines()
	lamps()
	furniture()
	room()
	stains()
	probes()
	solids()
	var ps := PackedScene.new()
	own(top)
	var e := ps.pack(top)
	if e == OK: e = ResourceSaver.save(ps, "res://scenes/tunnel.tscn")
	print("搭好了 ", error_string(e), "，用时 %.1f 秒" % ((Time.get_ticks_msec() - t0) / 1000.0))
	top.free()
	quit(0 if e == OK else 1)

func own(nd: Node) -> void:
	for c in nd.get_children():
		if c.owner == null: c.owner = top
		if c.scene_file_path == "": own(c)

func group(nm: String) -> Node3D:
	var g := top.get_node_or_null(nm)
	if g == null:
		g = Node3D.new(); g.name = nm; top.add_child(g)
	return g

# ———————————————————————————— 材质 ————————————————————————————

func tex(p: String) -> Texture2D: return load("res://assets/" + p)

func shader_mat(nm: String, sh: String, par: Dictionary) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load("res://shaders/%s.gdshader" % sh)
	m.set_shader_parameter("noise", tex("tex/noise.png"))
	for k: String in par: m.set_shader_parameter(k, par[k])
	var path := "res://meshes/m_%s.tres" % nm
	ResourceSaver.save(m, path)
	m.take_over_path(path)
	mats[nm] = m
	return m

func materials() -> void:
	var w := {}
	for k in ["white1", "white2", "green1", "green2"]:
		w[k + "_a"] = tex("tex/%s_a.png" % k); w[k + "_n"] = tex("tex/%s_n.png" % k)
	shader_mat("wall", "wall", w)
	var w2 := w.duplicate(); w2["wear"] = 0.36; w2["damp"] = 0.3
	shader_mat("wall_room", "wall", w2)
	var w3 := w.duplicate(); w3["wear"] = 0.62; w3["damp"] = 0.62
	shader_mat("wall_wet", "wall", w3)
	shader_mat("floor", "floor", {"floor_a": tex("tex/floor_a.png"), "floor_n": tex("tex/floor_n.png"), "water": Pools.WATER})
	shader_mat("floor_room", "floor", {"floor_a": tex("tex/floor_a.png"), "floor_n": tex("tex/floor_n.png"), "water": Pools.WATER - 0.05})
	shader_mat("rib", "concrete", {"tex_a": tex("tex/board_a.png"), "tex_n": tex("tex/board_n.png"), "metres": 1.7, "damp": 0.5})
	shader_mat("plinth", "concrete", {"tex_a": tex("tex/smooth_a.png"), "tex_n": tex("tex/smooth_n.png"), "metres": 1.9, "damp": 0.35})
	shader_mat("water", "water", {})
	var s1 := {"tex_a": tex("tex/paint1_a.png"), "tex_n": tex("tex/paint1_n.png")}
	var s2 := {"tex_a": tex("tex/paint2_a.png"), "tex_n": tex("tex/paint2_n.png")}
	shader_mat("duct", "steel", merged(s2, {"metres": 1.1, "rust": 0.42, "tint": Color(0.63, 0.64, 0.58), "recolor": 0.92}))
	shader_mat("frame", "steel", merged(s1, {"metres": 0.8, "rust": 0.5, "tint": Color(0.80, 0.90, 0.84)}))
	shader_mat("conduit", "steel", merged(s2, {"metres": 0.5, "rust": 0.62, "tint": Color(0.50, 0.52, 0.49), "recolor": 0.8}))
	shader_mat("tray", "steel", merged(s2, {"metres": 0.7, "rust": 0.55, "tint": Color(0.56, 0.58, 0.55), "recolor": 0.7, "metal": 0.3}))
	shader_mat("grate", "steel", merged(s1, {"metres": 0.5, "rust": 0.9, "tint": Color(0.30, 0.30, 0.28), "recolor": 0.8, "metal": 0.4}))
	shader_mat("pipe_red", "steel", merged(s1, {"metres": 0.7, "rust": 0.34, "tint": Color(0.40, 0.10, 0.07), "recolor": 1.0}))
	shader_mat("pipe_green", "steel", merged(s1, {"metres": 0.7, "rust": 0.36, "tint": Color(0.17, 0.28, 0.21), "recolor": 1.0}))
	shader_mat("iron", "steel", merged(s1, {"metres": 0.4, "rust": 0.6, "tint": Color(0.16, 0.17, 0.16), "recolor": 1.0, "metal": 0.5}))
	shader_mat("cable", "plain", {"tint": Color(0.035, 0.035, 0.034), "rough": 0.62, "grime": 0.0})
	shader_mat("rag", "plain", {"tint": Color(0.20, 0.19, 0.15), "rough": 0.97})
	shader_mat("wood", "plain", {"tex_a": tex("tex/wood_a.png"), "tex_n": tex("tex/wood_n.png"), "from_tex": 1.0, "metres": 0.6, "tint": Color(0.72, 0.66, 0.58)})
	shader_mat("enamel_white", "plain", {"tint": Color(0.80, 0.79, 0.73), "rough": 0.20, "grime": 0.45})
	shader_mat("enamel_in", "plain", {"tint": Color(0.17, 0.165, 0.15), "rough": 0.45, "grime": 0.5}) # 灯罩内壁：灯泡就在跟前，颜色压低才不会糊成一团白
	shader_mat("enamel_green", "plain", {"tint": Color(0.045, 0.10, 0.075), "rough": 0.22, "grime": 0.5})
	shader_mat("glass_warm", "glass", {"light_color": Color(1.0, 0.82, 0.60), "energy": 5.0})
	shader_mat("glass_cage", "glass", {"light_color": Color(1.0, 0.80, 0.56), "energy": 5.0})
	shader_mat("glass_red", "glass", {"light_color": Color(1.0, 0.08, 0.04), "energy": 3.2, "body": Color(0.35, 0.03, 0.02)})
	shader_mat("glass_off", "glass", {"energy": 0.0})
	for k in ["drum", "valve", "phone", "board", "door", "mask", "blower"]:
		shader_mat("p_" + k, "prop", {"tex_a": tex("props/%s_a.jpg" % k), "tex_n": tex("props/%s_n.png" % k), "dust": 0.12 if k == "door" else 0.35})

func merged(a: Dictionary, b: Dictionary) -> Dictionary:
	var c := a.duplicate(); c.merge(b, true); return c

# ———————————————————————————— 往场景里放 ————————————————————————————

## layers：1 = 墙和地（贴花只贴在这一层），2 = 其他东西，4 = 灯具（反射探针不拍）
func put(nm: String, k, mat: String, parent: String, opt := {}) -> MeshInstance3D:
	var mesh: ArrayMesh = k if k is ArrayMesh else k.commit(opt.get("texel", 0.0), opt.get("uv2", PackedVector2Array()), opt.get("hint", Vector2i.ZERO))
	var path := "res://meshes/%s.res" % nm
	if not k is ArrayMesh:
		ResourceSaver.save(mesh, path, ResourceSaver.FLAG_COMPRESS)
		mesh.take_over_path(path)
	var mi := MeshInstance3D.new()
	mi.name = nm; mi.mesh = mesh; mi.material_override = mats[mat]
	mi.layers = opt.get("layers", 4 if parent == "Lamps" else 2)
	mi.gi_mode = GeometryInstance3D.GI_MODE_STATIC if opt.get("texel", 0.0) > 0.0 or opt.has("hint") or opt.get("static", false) else GeometryInstance3D.GI_MODE_DYNAMIC
	if opt.has("at"): mi.transform = opt["at"]
	if opt.get("noshadow", false): mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	group(parent).add_child(mi)
	return mi

## 一整张网格面当一个物件：UV2 就是网格本身的 (i, j)，留一圈边
func put_sheet(nm: String, k, mat: String, parent: String, ni: int, nj: int, us: PackedFloat32Array, vs: PackedFloat32Array) -> void:
	var W := us[ni]; var H := vs[nj]
	var px := Vector2i(int(ceil(W / TX)) + 4, int(ceil(H / TX)) + 4)
	var t := PackedVector2Array(); t.resize((ni + 1) * (nj + 1))
	for j in nj + 1:
		for i in ni + 1: t[j * (ni + 1) + i] = Vector2((2.0 + us[i] / W * (px.x - 4)) / px.x, (2.0 + vs[j] / H * (px.y - 4)) / px.y)
	put(nm, k, mat, parent, {"uv2": t, "hint": px, "layers": 1})

func rough(p: Vector3, nn: Vector3, amp: float) -> Vector3:
	return p + nn * (fast.get_noise_3dv(p * 1.6) * amp + fast.get_noise_3dv(p * 7.0) * amp * 0.22)

# ———————————————————————————— 墙、拱、地 ————————————————————————————

## 断面：[s, y, 弧长, 法线s, 法线y]，从左墙根到右墙根
func arch(hw: float, spr: float, rise: float, extra := []) -> Array:
	var o := []
	var ys := [0.0, 0.03, 0.12, 0.3, 0.5, 0.7, 0.9, 1.1, 1.28, 1.45]
	ys = ys.filter(func(y: float) -> bool: return y < spr - 0.05)
	for y: float in ys: o.append([-hw, y, 1.0, 0.0])
	var th := []
	for i in 29: th.append(PI * i / 28.0)
	for e: float in extra: th.append(asin((e - spr) / rise))
	th.sort()
	for a: float in th:
		var nn := Vector2(cos(a) / hw, -sin(a) / rise).normalized()
		o.append([-hw * cos(a), spr + rise * sin(a), nn.x, nn.y])
	for i in ys.size(): o.append([hw, ys[ys.size() - 1 - i], -1.0, 0.0])
	var run := 0.0
	var r := []
	for i in o.size():
		if i > 0: run += Vector2(o[i][0] - o[i - 1][0], o[i][1] - o[i - 1][1]).length()
		r.append([o[i][0], o[i][1], run, o[i][2], o[i][3]])
	return r

func arch_y(s: float, hw := HW, spr := SPR, rise := RISE) -> float:
	return spr + rise * sqrt(maxf(0.0, 1.0 - s * s / (hw * hw)))

func fade(x: float, a: float, b: float) -> float: return smoothstep(0.0, 0.35, x - a) * smoothstep(0.0, 0.35, b - x)

## 一段拱：place(s, y, f) 给世界坐标，f 是 0..1；len 是中线长
func vault(nm: String, mat: String, prof: Array, cuts: PackedFloat32Array, dir: Vector3, right: Vector3, along: Callable, ubase: float, skip := Callable()) -> void:
	var ni := cuts.size() - 1; var nj := prof.size() - 1
	var T: float = prof[nj][2]
	var k := Kit.new()
	var pos := func(i: int, j: int) -> Vector3:
		var q: Array = prof[j]
		var p: Vector3 = along.call(q[0], q[1], cuts[i])
		var nn := right * float(q[3]) + Vector3.UP * float(q[4])
		var edge := smoothstep(0.0, 0.12, q[1]) * minf(1.0, fade(float(cuts[i]), cuts[0], cuts[ni]) * 1.0)
		if skip.is_valid():
			for di in [-1, 0]:
				for dj in [-1, 0]:
					if i + di >= 0 and i + di < ni and j + dj >= 0 and j + dj < nj and skip.call(i + di, j + dj): edge = 0.0
		return rough(p, nn, 0.022 * edge)
	var mid := nj / 2
	# 左右两半分开做，拱顶处的贴图坐标才不会被拉花
	for half in 2:
		var j0 := 0 if half == 0 else mid; var j1 := mid if half == 0 else nj
		var kk := Kit.new()
		var tx2 := func(i: int, j: int) -> Vector2:
			var q: Array = prof[j + j0]
			var p: Vector3 = along.call(q[0], q[1], cuts[i])
			var u := ubase + p.dot(dir)
			return Vector2(u, -float(q[2])) if half == 0 else Vector2(-u + 17.3, float(q[2]) - T)
		var us := PackedFloat32Array(); for i in ni + 1: us.append(cuts[i] - cuts[0])
		var vs := PackedFloat32Array(); for j in range(j0, j1 + 1): vs.append(float(prof[j][2]) - float(prof[j0][2]))
		kk.sheet(ni, j1 - j0, func(i: int, j: int) -> Vector3: return pos.call(i, j + j0), tx2, func(_i: int, _j: int) -> Color: return Color.BLACK,
			(func(i: int, j: int) -> bool: return skip.call(i, j + j0)) if skip.is_valid() else Callable(), [2, 1 if half == 0 else j1 - j0 - 1, right if half == 0 else -right])
		put_sheet(nm + ("_l" if half == 0 else "_r"), kk, mat, "Shell", ni, j1 - j0, us, vs)

func cuts(a: float, b: float, step: float, extra := []) -> PackedFloat32Array:
	var n := int(ceil((b - a) / step)); var o := []
	for i in n + 1: o.append(a + (b - a) * i / n)
	for e: float in extra:
		o = o.filter(func(x: float) -> bool: return absf(x - e) > step * 0.4 or x == a or x == b)
		o.append(e)
	o.sort()
	return PackedFloat32Array(o)

## 地面断面：[s, y]。左边是排水沟，重复点做硬边
func floor_prof(gutter: bool) -> Array:
	if not gutter: return [[-HW - 0.02, 0.0], [-0.9, 0.0], [-0.45, 0.0], [0.0, 0.0], [0.45, 0.0], [0.9, 0.0], [HW + 0.02, 0.0]]
	var g0 := -1.30; var g1 := -1.07
	return [[-HW - 0.02, 0.0], [g0, 0.0], [g0, 0.0], [g0, -0.15], [g0, -0.15], [g1, -0.15], [g1, -0.15], [g1, -0.012], [g1, -0.012], [-0.7, -0.009], [-0.35, -0.005], [0.0, 0.0], [0.45, 0.0], [0.9, 0.0], [HW + 0.02, 0.0]]

func ground(nm: String, mat: String, prof: Array, cs: PackedFloat32Array, right: Vector3, along: Callable, wetl: float) -> void:
	var nj := prof.size() - 1; var ni := cs.size() - 1
	var arc := PackedFloat32Array([0.0])
	for j in nj: arc.append(arc[j] + Vector2(prof[j + 1][0] - prof[j][0], prof[j + 1][1] - prof[j][1]).length())
	var us := PackedFloat32Array(); for i in ni + 1: us.append(cs[i] - cs[0])
	var k := Kit.new()
	k.sheet(ni, nj, func(i: int, j: int) -> Vector3:
			var p: Vector3 = along.call(prof[j][0], prof[j][1], cs[i])
			if j == 0 or j == nj: return p
			return p + Vector3.UP * fast.get_noise_2d(p.x * 1.3, p.z * 1.3) * 0.006 if absf(prof[j][1]) < 0.02 and (nj < 8 or j > 8) else p,
		func(i: int, j: int) -> Vector2: return Vector2(cs[i], arc[j]),
		func(i: int, j: int) -> Color:
			var s: float = prof[j][0]; var p: Vector3 = along.call(s, 0.0, cs[i])
			return Color(0.0, clampf(smoothstep(-0.5, -1.1, s) * wetl * 0.35 + smoothstep(1.0, 1.35, absf(s)) * 0.1 + Pools.bias(p.x, p.z) * 0.85, 0.0, 1.0), 0.0),
		Callable(), [2, nj - 1, Vector3.UP])
	put_sheet(nm, k, mat, "Shell", ni, nj, us, arc)

## 平的墙：拱形轮廓，可挖门洞。right 是墙面上“右”的方向，nn 是朝外的法线
func bulkhead(nm: String, mat: String, o: Vector3, right: Vector3, nn: Vector3, hw: float, spr: float, rise: float, hole: Array) -> void:
	var parts := []
	if hole.is_empty(): parts = [[-hw, hw, 0.0]]
	else: parts = [[-hw, hole[0], 0.0], [hole[0], hole[1], hole[2]], [hole[1], hw, 0.0]]
	var n := 0
	for q: Array in parts:
		var a: float = q[0]; var b: float = q[1]; var y0: float = q[2]
		if b - a < 0.02: continue
		var ni := maxi(2, int(ceil((b - a) / 0.12))); var nj := 20
		var k := Kit.new()
		var px := func(i: int) -> float: return a + (b - a) * i / ni
		k.sheet(ni, nj, func(i: int, j: int) -> Vector3:
				var s: float = px.call(i); var top := arch_y(s, hw, spr, rise) + 0.02
				var y := y0 + (top - y0) * j / nj
				var f := smoothstep(0.0, 0.2, y) * (1.0 if hole.is_empty() else smoothstep(0.0, 0.25, maxf(maxf(hole[0] - s, s - hole[1]), y - hole[2])))
				return rough(o + right * s + Vector3.UP * y, nn, 0.012 * f),
			func(i: int, j: int) -> Vector2:
				var s: float = px.call(i); var top := arch_y(s, hw, spr, rise) + 0.02
				return Vector2(s + o.x * 1.7 + o.z * 0.9, -(y0 + (top - y0) * j / nj)),
			func(_i: int, _j: int) -> Color: return Color.BLACK, Callable(), [1, 1, nn])
		var us := PackedFloat32Array(); for i in ni + 1: us.append((b - a) * i / ni)
		var vs := PackedFloat32Array(); for j in nj + 1: vs.append((spr + rise - y0) * j / nj)
		put_sheet(nm + "_%d" % n, k, mat, "Shell", ni, nj, us, vs)
		n += 1

## 拱圈：贴着墙凸出来的一道混凝土
func rib(k, along: Callable, at: float, w := 0.26, t := 0.05) -> void:
	var pr := arch(HW, SPR, RISE)
	var sec := [[-w / 2, -0.02], [-w / 2, t - 0.012], [-w / 2, t - 0.012], [-w / 2 + 0.012, t], [-w / 2 + 0.012, t], [w / 2 - 0.012, t], [w / 2 - 0.012, t], [w / 2, t - 0.012], [w / 2, t - 0.012], [w / 2, -0.02]]
	var arc := [0.0]
	for i in sec.size() - 1: arc.append(arc[i] + Vector2(sec[i + 1][0] - sec[i][0], sec[i + 1][1] - sec[i][1]).length())
	var right: Vector3 = (along.call(1.0, 0.0, at) - along.call(0.0, 0.0, at))
	k.sheet(sec.size() - 1, pr.size() - 1, func(i: int, j: int) -> Vector3:
			var q: Array = pr[j]; var d: float = sec[i][1]
			return along.call(q[0] + q[3] * d, q[1] + q[4] * d, at + float(sec[i][0])),
		func(i: int, j: int) -> Vector2: return Vector2(pr[j][2], arc[i] + at * 0.7),
		func(_i: int, _j: int) -> Color: return Color.BLACK, Callable(), [4, 2, right])

# 三段坑道各自的“沿路”坐标：f 就是世界坐标里的 -z 或 x
func along_a(s: float, y: float, f: float) -> Vector3: # f: -ZS .. -ZB；拐角处按 45° 斜切
	var end := -(ZB + s); var t := (f + ZS) / (-ZB + ZS)
	return Vector3(s, y, -lerpf(-ZS, end, t))
func along_b(s: float, y: float, f: float) -> Vector3: # f: 0 .. XD
	return Vector3(lerpf(s, XD, f / XD), y, ZB + s)
func along_c(s: float, y: float, f: float) -> Vector3: return Vector3(f, y, ZB + s)
func along_r(s: float, y: float, f: float) -> Vector3: return Vector3(RX + s, y, -f)

func shells() -> void:
	var pr := arch(HW, SPR, RISE)
	vault("vault_a", "wall", pr, cuts(-ZS, -ZB, 0.12), Vector3(0, 0, -1), Vector3.RIGHT, along_a, 0.0)
	vault("vault_b", "wall_wet", pr, cuts(0.0, XD, 0.12), Vector3.RIGHT, Vector3.BACK, along_b, 21.0)
	var pc := arch(HW, SPR, RISE, [DH])
	var cc := cuts(XC, XE, 0.12, [PX0, PX1])
	var hole := func(i: int, j: int) -> bool:
		return float(pc[j + 1][1]) <= DH + 0.001 and float(pc[j][0]) < 0.0 and float(pc[j + 1][0]) < 0.0 and cc[i] >= PX0 - 0.001 and cc[i + 1] <= PX1 + 0.001
	vault("vault_c", "wall_room", pc, cc, Vector3.RIGHT, Vector3.BACK, along_c, 37.0, hole)
	vault("vault_r", "wall_room", arch(RW, RS, RR), cuts(-RZ0, -RZ1, 0.14), Vector3(0, 0, -1), Vector3.RIGHT, along_r, 9.0)
	ground("floor_a", "floor", floor_prof(true), cuts(-ZS, -ZB, 0.2), Vector3.RIGHT, along_a, 0.8)
	ground("floor_b", "floor", floor_prof(true), cuts(0.0, XD, 0.2), Vector3.BACK, along_b, 0.9)
	ground("floor_c", "floor_room", floor_prof(false), cuts(XD - 0.02, XE, 0.2), Vector3.BACK, along_c, 0.2)
	var rp := floor_prof(false).map(func(q: Array) -> Array: return [float(q[0]) * (RW + 0.02) / (HW + 0.02), q[1]])
	ground("floor_r", "floor_room", rp, cuts(-RZ0 - 0.42, -RZ1, 0.2), Vector3.RIGHT, along_r, 0.2)
	bulkhead("end_a", "wall", Vector3(0, 0, ZS), Vector3.LEFT, Vector3(0, 0, -1), HW + 0.02, SPR, RISE, [])
	bulkhead("gate_out", "wall_wet", Vector3(XD, 0, ZB), Vector3.BACK, Vector3.LEFT, HW + 0.02, SPR, RISE, [-DW, DW, DH])
	bulkhead("gate_in", "wall_room", Vector3(XC, 0, ZB), Vector3.FORWARD, Vector3.RIGHT, HW + 0.02, SPR, RISE, [-DW, DW, DH])
	bulkhead("end_c", "wall_room", Vector3(XE, 0, ZB), Vector3.BACK, Vector3.LEFT, HW + 0.02, SPR, RISE, [])
	bulkhead("room_front", "wall_room", Vector3(RX, 0, RZ0), Vector3.LEFT, Vector3.FORWARD, RW + 0.02, RS, RR, [RX - PX1, RX - PX0, DH])
	bulkhead("room_back", "wall_room", Vector3(RX, 0, RZ1), Vector3.RIGHT, Vector3.BACK, RW + 0.02, RS, RR, [])
	# 门洞的侧壁和顶
	var j := Kit.new()
	for s: float in [-DW, DW]:
		var a := Vector3(XD, 0, ZB + s); var b := Vector3(XC, 0, ZB + s); var up := Vector3.UP * DH
		if s < 0: j.quad(a + up, b + up, b, a)
		else: j.quad(b + up, a + up, a, b)
	j.quad(Vector3(XC, DH, ZB - DW), Vector3(XD, DH, ZB - DW), Vector3(XD, DH, ZB + DW), Vector3(XC, DH, ZB + DW))
	# 机房门洞：一头是弯的拱面，一头是平墙
	var prev := Vector3.ZERO; var first := true
	for q: Array in pc:
		if float(q[0]) > 0.0 or float(q[1]) > DH + 0.001: break
		var p := Vector3(0, q[1], ZB + float(q[0]))
		if not first:
			for x: float in [PX0, PX1]:
				var a := Vector3(x, prev.y, prev.z); var b := Vector3(x, p.y, p.z); var c := Vector3(x, p.y, RZ0); var d := Vector3(x, prev.y, RZ0)
				if x == PX0: j.quad(b, c, d, a) # 朝 +x
				else: j.quad(c, b, a, d)
		prev = p; first = false
	j.quad(Vector3(PX0, DH, prev.z), Vector3(PX1, DH, prev.z), Vector3(PX1, DH, RZ0), Vector3(PX0, DH, RZ0))
	put("jambs", j, "plinth", "Shell", {"texel": TX, "layers": 1})
	# 拱圈，和拱顶一条抹缝
	var r := Kit.new()
	for f: float in [1.7, 5.4, 9.1]: rib(r, along_a, f)
	for f: float in [3.9 - 1.9, 5.7]: rib(r, along_b, f)
	put("ribs", r, "rib", "Shell", {"texel": TX * 1.4, "layers": 1})
	var m := Kit.new()
	seam(m, along_a, -ZS, -ZB, 0.2); seam(m, along_b, 0.0, XD, 0.2); seam(m, along_c, XC, XE, 0.2)
	put("seams", m, "plinth", "Shell", {"texel": TX * 1.6, "layers": 1})
	var m2 := Kit.new()
	var sec := [[-0.07, -0.006], [-0.05, 0.006], [0.0, 0.010], [0.05, 0.006], [0.07, -0.006]]
	m2.sheet(30, 4, func(i: int, jj: int) -> Vector3: return Vector3(RX + float(sec[jj][0]), RS + RR - float(sec[jj][1]), RZ0 + (RZ1 - RZ0) * i / 30.0), func(i: int, jj: int) -> Vector2: return Vector2(i * 0.2, jj * 0.05), func(_i: int, _j: int) -> Color: return Color.BLACK, Callable(), [3, 2, Vector3.DOWN])
	put("seam_r", m2, "plinth", "Shell", {"texel": TX * 1.6, "layers": 1})
	# 水沟里的水
	var g := Kit.new()
	var ga := Vector2(-1.30, -1.07)
	g.quad(Vector3(ga.x, -0.105, ZB + ga.x), Vector3(ga.y, -0.105, ZB + ga.y), Vector3(ga.y, -0.105, ZS), Vector3(ga.x, -0.105, ZS))
	g.quad(Vector3(ga.x, -0.105, ZB + ga.x), Vector3(XD, -0.105, ZB + ga.x), Vector3(XD, -0.105, ZB + ga.y), Vector3(ga.y, -0.105, ZB + ga.y))
	put("gutter_water", g, "water", "Shell", {"layers": 2, "noshadow": true})

func seam(k, along: Callable, a: float, b: float, step: float) -> void:
	var n := int((b - a) / step)
	var sec := [[-0.075, -0.006], [-0.055, 0.007], [0.0, 0.012], [0.055, 0.007], [0.075, -0.006]]
	k.sheet(n, 4, func(i: int, j: int) -> Vector3:
			var f := a + (b - a) * i / n; var w := 1.0 + 0.35 * fast.get_noise_1d(f * 9.0 + j * 40.0)
			return along.call(float(sec[j][0]) * w, SPR + RISE - float(sec[j][1]) - 0.002, f),
		func(i: int, j: int) -> Vector2: return Vector2(a + (b - a) * i / n, j * 0.04),
		func(_i: int, _j: int) -> Color: return Color.BLACK, Callable(), [3, 2, Vector3.DOWN])

# ———————————————————————————— 门 ————————————————————————————

func turn(yaw: float, at: Vector3, sc := Vector3.ONE) -> Transform3D:
	return Transform3D(Basis(Vector3.UP, deg_to_rad(yaw)) * Basis.from_scale(sc), at)

var _props := {}
func prop(nm: String, kind: String, parent: String, at: Transform3D, stat := true) -> MeshInstance3D:
	if not _props.has(kind):
		var path := "res://assets/props/%s.res" % kind
		if not ResourceLoader.exists(path): push_error("缺道具 " + kind)
		_props[kind] = load(path)
	return put(nm, _props[kind], "p_" + kind, parent, {"at": at, "static": stat})

## 门框：四根角钢加螺栓。o 是门洞底边中点，right 是洞口右边，nn 朝外
func door_frame(k, o: Vector3, right: Vector3, nn: Vector3, hw: float, h: float, sill := 0.10) -> void:
	var b := Basis(right, Vector3.UP, right.cross(Vector3.UP))
	var w := 0.11; var t := 0.036
	for s: float in [-1.0, 1.0]:
		k.box(Transform3D(b, o + right * s * (hw + w * 0.5 - 0.015) + Vector3.UP * (h * 0.5) + nn * t * 0.5), Vector3(w, h + 0.2, t), 0.006)
		k.box(Transform3D(b, o + right * s * (hw - 0.008) + Vector3.UP * (h * 0.5) + nn * 0.02), Vector3(0.016, h, 0.09), 0.004)
	k.box(Transform3D(b, o + Vector3.UP * (h + w * 0.5 - 0.015) + nn * (t * 0.5 + 0.001)), Vector3(hw * 2.0 + 0.2, w, t), 0.006)
	k.box(Transform3D(b, o + Vector3.UP * (sill * 0.5) + nn * 0.0), Vector3(hw * 2.0 + 0.2, sill, 0.10), 0.008)
	var pts := []
	for i in 7: for s: float in [-1.0, 1.0]: pts.append(right * s * (hw + 0.045) + Vector3.UP * (0.16 + i * 0.31))
	for i in 4: pts.append(right * (-hw * 0.75 + i * hw * 0.5) + Vector3.UP * (h + 0.045))
	for p: Vector3 in pts:
		var bx := Basis(right, nn, right.cross(nn))
		k.lathe(Transform3D(bx * Basis(Vector3.UP, rnd.randf() * TAU), o + p + nn * t), PackedVector2Array([Vector2(0.017, 0.0), Vector2(0.017, 0.010), Vector2(0.0, 0.012)]), 6)

func doors() -> void:
	var k := Kit.new()
	door_frame(k, Vector3(XD, 0, ZB), Vector3.BACK, Vector3.LEFT, DW, DH)
	door_frame(k, Vector3(XC, 0, ZB), Vector3.FORWARD, Vector3.RIGHT, DW, DH)
	door_frame(k, Vector3(11.0, 0, RZ0), Vector3.LEFT, Vector3.FORWARD, 0.5, DH, 0.03)
	# 洞口四边包钢
	put("door_frames", k, "frame", "Doors", {"texel": TX, "layers": 2})
	var sc := Vector3(1.96, 2.14, 1.15)
	# 身后的门（关着）：带手轮的一面朝里
	prop("door_start", "door", "Doors", turn(180, Vector3(0, 1.075, ZS - 0.13), sc))
	# 防护密闭门：开着，靠在左边墙上。铰链在门洞左边，门扇开了 97 度
	var hinge := Vector3(XD - 0.10, 0, ZB - DW - 0.12)
	var leaf := Transform3D(Basis(Vector3.UP, deg_to_rad(7)), hinge) * Transform3D(Basis.from_scale(sc), Vector3(-0.69, 1.075, 0.0))
	prop("door_blast", "door", "Doors", leaf)
	# 铰链座
	var h := Kit.new()
	for y: float in [0.45, 1.70]:
		h.box(Transform3D(Basis(), Vector3(XD - 0.05, y, ZB - DW - 0.14)), Vector3(0.12, 0.20, 0.12), 0.01)
		h.lathe(Transform3D(Basis(), hinge + Vector3(0, y - 0.16, 0)), PackedVector2Array([Vector2(0.0, 0.0), Vector2(0.034, 0.0), Vector2(0.034, 0.32), Vector2(0.0, 0.32)]), 14)
	put("hinges", h, "iron", "Doors", {"texel": TX})
	# C 段尽头：密闭门（关着）
	prop("door_end", "door", "Doors", turn(-90, Vector3(XE - 0.13, 1.075, ZB), sc))

# ———————————————————————————— 管线 ————————————————————————————

## 沿 A→B 走的折线：断面位置 (s, y)，从 z0 到 x1
func path(s: float, y: float, z0: float, x1: float) -> PackedVector3Array:
	return PackedVector3Array([Vector3(s, y, z0), Vector3(s, y, ZB + s), Vector3(x1, y, ZB + s)])

func lines() -> void:
	# 右墙三根线管，一路跟着拐弯
	var c := Kit.new(); var cl := Kit.new()
	var ys := [1.535, 1.485, 1.44]; var rs := [0.016, 0.0125, 0.0125]
	for i in 3:
		var pts := path(HW - 0.032, ys[i], ZS, XD)
		c.tube(Kit.fillet(pts, 0.09, 6), rs[i], 10)
	for f in 24:
		var z := ZS - 0.4 - f * 0.62
		if z > ZB + HW + 0.2: cl.box(Transform3D(Basis(), Vector3(HW - 0.012, 1.487, z)), Vector3(0.026, 0.15, 0.022), 0.003)
	for f in 12:
		var x := HW + 0.35 + f * 0.62
		if x < XD - 0.1: cl.box(Transform3D(Basis(), Vector3(x, 1.487, ZB + HW - 0.012)), Vector3(0.022, 0.15, 0.026), 0.003)
	# 接线盒，和往上去灯的支管
	for z: float in [-1.6, -6.6, -10.9]:
		cl.box(Transform3D(Basis(), Vector3(HW - 0.045, 1.488, z)), Vector3(0.085, 0.19, 0.17), 0.012)
		c.tube(up_the_vault(func(s: float, y: float) -> Vector3: return Vector3(s, y, z), 1.58), 0.0105, 8)
	for x: float in [2.7, 7.1]:
		cl.box(Transform3D(Basis(), Vector3(x, 1.488, ZB + HW - 0.045)), Vector3(0.17, 0.19, 0.085), 0.012)
		c.tube(up_the_vault(func(s: float, y: float) -> Vector3: return Vector3(x, y, ZB + s), 1.58), 0.0105, 8)
	# C 段和机房的线
	c.tube(Kit.fillet(PackedVector3Array([Vector3(XC, 1.52, ZB + HW - 0.03), Vector3(XE, 1.52, ZB + HW - 0.03)]), 0.05), 0.014, 8)
	c.tube(up_the_vault(func(s: float, y: float) -> Vector3: return Vector3(12.6, y, ZB + s), 1.52), 0.0105, 8)
	put("conduits", c, "conduit", "Lines")
	put("clamps", cl, "tray", "Lines")
	# 电缆桥架：右边拱脚上，两根边梁加横档，里面四根电缆
	var t := Kit.new(); var cb := Kit.new()
	var sy := 1.90; var s0 := 1.03; var s1 := 1.21
	for s: float in [s0, s1]:
		var p := path(s, sy, ZS, XD)
		for q: Array in [[p[0], p[1]], [p[1], p[2]]]:
			var a: Vector3 = q[0]; var b: Vector3 = q[1]; var d := b - a
			t.box(Transform3D(Basis.looking_at(d.normalized()), (a + b) * 0.5), Vector3(0.012, 0.055, d.length() + 0.012), 0.003)
	var i := 0.0
	while i < 14.6:
		var z := ZS - 0.15 - i
		if z > ZB + s1: t.box(Transform3D(Basis(), Vector3((s0 + s1) * 0.5, sy - 0.018, z)), Vector3(s1 - s0, 0.012, 0.028), 0.002)
		i += 0.28
	i = 0.0
	while i < XD - 1.4:
		t.box(Transform3D(Basis(), Vector3(s1 + 0.16 + i, sy - 0.018, ZB + (s0 + s1) * 0.5)), Vector3(0.028, 0.012, s1 - s0), 0.002)
		i += 0.28
	# 托架
	for f in 11:
		var z := ZS - 0.6 - f * 1.23
		if z > ZB + s1 + 0.2: t.box(Transform3D(Basis(), Vector3(1.14, sy - 0.045, z)), Vector3(0.28, 0.03, 0.035), 0.003)
	for f in 6:
		var x := s1 + 0.5 + f * 1.23
		if x < XD: t.box(Transform3D(Basis(), Vector3(x, sy - 0.045, ZB + 1.14)), Vector3(0.035, 0.03, 0.28), 0.003)
	put("tray", t, "tray", "Lines")
	for q: Array in [[1.065, 0.017], [1.10, 0.012], [1.135, 0.020], [1.175, 0.014]]:
		var pts := PackedVector3Array(); var raw := Kit.fillet(path(q[0], sy + float(q[1]) - 0.008, ZS, XD), 0.12, 6)
		for a in raw.size() - 1:
			var n := maxi(1, int(raw[a].distance_to(raw[a + 1]) / 0.3))
			for b in n:
				var p := raw[a].lerp(raw[a + 1], float(b) / n)
				pts.append(p + Vector3(fast.get_noise_2d(p.z * 14.0 + float(q[0]) * 900.0, p.x * 14.0) * 0.012, absf(fast.get_noise_2d(p.z * 9.0 + 77.0, p.x * 9.0 + float(q[0]) * 500.0)) * 0.012, 0.0))
		pts.append(raw[raw.size() - 1])
		cb.tube(pts, q[1], 8)
	# 掉下来的一截电缆，挂在拐角前
	cb.tube(sag(Vector3(1.05, sy - 0.02, -10.2), Vector3(1.05, sy - 0.02, -11.5), 0.42), 0.012, 8)
	cb.tube(sag(Vector3(4.6, sy - 0.02, ZB + 1.05), Vector3(6.2, sy - 0.02, ZB + 1.05), 0.30), 0.014, 8)
	put("cables", cb, "cable", "Lines")
	# 风管：左边拱脚，一节一节法兰接，穿过门墙进 C 段，再拐进机房
	var d := Kit.new(); var fl := Kit.new(); var hang := Kit.new()
	var ds := -0.90; var dy := 2.03; var dr := 0.165
	var run := Kit.fillet(PackedVector3Array([Vector3(ds, dy, ZS), Vector3(ds, dy, ZB + ds), Vector3(XE - 0.9, dy, ZB + ds)]), 0.34, 4)
	d.tube(run, dr, 26, false)
	var z := ZS - 0.5
	while z > ZB + ds + 0.5:
		flange(fl, Vector3(ds, dy, z), Vector3.FORWARD, dr); z -= 1.18
	var x := ds + 0.6
	while x < XE - 1.0:
		if x < XD - 0.1 or x > XC + 0.1: flange(fl, Vector3(x, dy, ZB + ds), Vector3.RIGHT, dr)
		x += 1.18
	for e: float in [-0.2, -2.9, -5.9, -8.9, -11.4]: hanger(hang, Vector3(ds, dy, e), Vector3.FORWARD, dr)
	for e: float in [1.2, 4.0, 6.9, 10.0, 12.2]: hanger(hang, Vector3(e, dy, ZB + ds), Vector3.RIGHT, dr)
	put("duct", d, "duct", "Lines", {"texel": TX * 1.6})
	put("flanges", fl, "duct", "Lines")
	put("hangers", hang, "iron", "Lines")
	# 水沟盖板：角钢框加扁铁，缺几块，翘一块
	var g := Kit.new()
	z = ZS - 0.35
	while z > ZB - 0.6:
		if rnd.randf() > 0.24: grate(g, Transform3D(Basis(Vector3.UP, rnd.randf_range(-0.015, 0.015)), Vector3(-1.185, -0.008, z)))
		z -= 0.505
	x = -0.6
	while x < XD - 0.3:
		if rnd.randf() > 0.30: grate(g, Transform3D(Basis(Vector3.UP, PI / 2 + rnd.randf_range(-0.015, 0.015)), Vector3(x, -0.008, ZB - 1.185)))
		x += 0.505
	grate(g, Transform3D(Basis(Vector3.UP, 0.32) * Basis(Vector3.FORWARD, 0.13), Vector3(-1.03, 0.028, -8.62)))
	put("grates", g, "grate", "Lines")

func up_the_vault(at: Callable, y0: float) -> PackedVector3Array:
	var o := PackedVector3Array([at.call(HW - 0.03, y0)])
	for i in 15:
		var a := PI / 2 * (0.04 + 0.96 * i / 14.0)
		o.append(at.call((HW - 0.018) * cos(a), SPR + (RISE - 0.018) * sin(a)))
	return o

func sag(a: Vector3, b: Vector3, d: float) -> PackedVector3Array:
	var o := PackedVector3Array()
	for i in 17:
		var t := i / 16.0
		o.append(a.lerp(b, t) + Vector3.DOWN * d * 4.0 * t * (1.0 - t))
	return o

func axis_basis(d: Vector3) -> Basis: # 让 Y 轴指向 d
	var s := d.cross(Vector3.UP).normalized() if absf(d.y) < 0.9 else Vector3.RIGHT
	return Basis(s, d, s.cross(d))

func flange(k, p: Vector3, d: Vector3, r: float) -> void:
	k.lathe(Transform3D(axis_basis(d), p - d * 0.014), PackedVector2Array([Vector2(r, 0.0), Vector2(r + 0.028, 0.0), Vector2(r + 0.028, 0.013), Vector2(r + 0.024, 0.013), Vector2(r + 0.024, 0.016), Vector2(r + 0.028, 0.016), Vector2(r + 0.028, 0.028), Vector2(r, 0.028)]), 26)
	for i in 8:
		var a := TAU * i / 8.0 + 0.2
		var b := axis_basis(d)
		k.lathe(Transform3D(b, p + b * (Vector3(cos(a), 0, sin(a)) * (r + 0.015)) - d * 0.022), PackedVector2Array([Vector2(0.0, 0.0), Vector2(0.007, 0.0), Vector2(0.007, 0.044), Vector2(0.0, 0.044)]), 6)

func hanger(k, p: Vector3, d: Vector3, r: float) -> void:
	k.lathe(Transform3D(axis_basis(d), p - d * 0.016), PackedVector2Array([Vector2(r + 0.003, 0.0), Vector2(r + 0.007, 0.0), Vector2(r + 0.007, 0.032), Vector2(r + 0.003, 0.032)]), 24)
	var side := d.cross(Vector3.UP)
	var s := p.dot(side)
	k.tube(PackedVector3Array([p + Vector3.UP * r, Vector3(p.x, arch_y(0.86) + 0.05, p.z)]), 0.006, 6)

func grate(k, x: Transform3D) -> void:
	for s: float in [-0.103, 0.103]: k.box(x * Transform3D(Basis(), Vector3(s, 0.0, 0.0)), Vector3(0.010, 0.026, 0.49), 0.002)
	for i in 14: k.box(x * Transform3D(Basis(), Vector3(0, 0.002, -0.24 + i * 0.0369)), Vector3(0.20, 0.022, 0.006), 0.0015)

# ———————————————————————————— 灯 ————————————————————————————

## 搪瓷罩吊灯
func pendant(nm: String, hook: Vector3, drop: float, lit: bool) -> void:
	var iron := Kit.new(); var ou := Kit.new(); var inn := Kit.new(); var gl := Kit.new()
	var b := hook + Vector3.DOWN * drop
	iron.lathe(Transform3D(Basis(), hook + Vector3.DOWN * 0.03), PackedVector2Array([Vector2(0.0, 0.0), Vector2(0.05, 0.0), Vector2(0.055, 0.01), Vector2(0.055, 0.04)]), 18)
	iron.tube(PackedVector3Array([hook, b + Vector3.UP * 0.09]), 0.008, 8)
	iron.lathe(Transform3D(Basis(), b + Vector3.UP * 0.03), PackedVector2Array([Vector2(0.021, 0.0), Vector2(0.024, 0.02), Vector2(0.024, 0.06), Vector2(0.012, 0.075), Vector2(0.0, 0.075)]), 16)
	# 罩子：外面绿，里面白
	var sh := PackedVector2Array([Vector2(0.026, 0.075), Vector2(0.034, 0.068), Vector2(0.055, 0.056), Vector2(0.100, 0.032), Vector2(0.150, 0.000), Vector2(0.172, -0.022), Vector2(0.176, -0.026)])
	var up := PackedVector2Array(sh); up.reverse()
	ou.lathe(Transform3D(Basis(), b), up, 36)
	var lo := PackedVector2Array(); for p in sh: lo.append(Vector2(p.x - 0.002, p.y - 0.004))
	inn.lathe(Transform3D(Basis(), b), lo, 36)
	inn.ring(Transform3D(Basis(), b + Vector3.DOWN * 0.027), 0.175, 0.0028, 36, 6)
	gl.lathe(Transform3D(Basis(), b), PackedVector2Array([Vector2(0.0, -0.078), Vector2(0.014, -0.075), Vector2(0.025, -0.064), Vector2(0.030, -0.048), Vector2(0.027, -0.028), Vector2(0.017, -0.006), Vector2(0.013, 0.012), Vector2(0.013, 0.03)]), 18)
	put(nm + "_iron", iron, "iron", "Lamps"); put(nm + "_out", ou, "enamel_green", "Lamps"); put(nm + "_in", inn, "enamel_in", "Lamps", {"layers": 4})
	put(nm + "_bulb", gl, "glass_warm" if lit else "glass_off", "Lamps", {"noshadow": true, "layers": 4})

## 防爆灯：铸铁座、玻璃罩、铁丝笼。at 的 -Y 是朝下的方向
func caged(nm: String, at: Transform3D, glass: String) -> void:
	var k := Kit.new(); var gl := Kit.new(); var w := Kit.new()
	k.lathe(at, PackedVector2Array([Vector2(0.050, -0.052), Vector2(0.062, -0.050), Vector2(0.074, -0.040), Vector2(0.080, -0.022), Vector2(0.080, 0.0), Vector2(0.0, 0.004)]), 24)
	k.lathe(at, PackedVector2Array([Vector2(0.060, -0.066), Vector2(0.070, -0.066), Vector2(0.070, -0.050), Vector2(0.060, -0.050)]), 24)
	gl.lathe(at, PackedVector2Array([Vector2(0.0, -0.176), Vector2(0.018, -0.173), Vector2(0.034, -0.163), Vector2(0.045, -0.146), Vector2(0.050, -0.12), Vector2(0.050, -0.055)]), 22)
	for y: float in [-0.085, -0.125]: w.ring(at * Transform3D(Basis(), Vector3(0, y, 0)), 0.064 if y > -0.1 else 0.062, 0.0020, 28, 6)
	w.ring(at * Transform3D(Basis(), Vector3(0, -0.178, 0)), 0.026, 0.0020, 20, 6)
	for i in 8:
		var a := TAU * i / 8.0
		var p := PackedVector3Array()
		for q: Vector2 in [Vector2(0.066, -0.055), Vector2(0.065, -0.10), Vector2(0.060, -0.135), Vector2(0.048, -0.162), Vector2(0.026, -0.178)]: p.append(at * Vector3(cos(a) * q.x, q.y, sin(a) * q.x))
		w.tube(p, 0.0020, 6)
	put(nm + "_base", k, "iron", "Lamps", {"noshadow": true}); put(nm + "_cage", w, "iron", "Lamps", {"layers": 4}); put(nm + "_glass", gl, glass, "Lamps", {"noshadow": true, "layers": 4})

func omni(nm: String, p: Vector3, c: Color, e: float, r: float, size: float, fog: float, bake := true) -> OmniLight3D:
	var l := OmniLight3D.new()
	l.name = nm; l.position = p; l.light_color = c; l.light_energy = e; l.omni_range = r; l.omni_attenuation = 1.35
	l.light_size = size; l.shadow_enabled = true; l.shadow_bias = 0.04; l.shadow_normal_bias = 2.2; l.shadow_blur = 1.2
	l.light_volumetric_fog_energy = fog; l.light_bake_mode = Light3D.BAKE_DYNAMIC if bake else Light3D.BAKE_DISABLED
	l.light_specular = 0.8
	group("Lights").add_child(l)
	return l

func lamps() -> void:
	var crown := SPR + RISE - 0.01
	pendant("pend_a", Vector3(0, crown, -6.6), 0.36, true)
	omni("Pendant", Vector3(0, crown - 0.36 - 0.055, -6.6), Color(1.0, 0.885, 0.745), 2.5, 8.0, 0.03, 1.0)
	caged("cage_a1", Transform3D(Basis(), Vector3(0, crown, -1.6)), "glass_off")
	caged("cage_a2", Transform3D(Basis(), Vector3(0, crown, -10.9)), "glass_off")
	caged("cage_b", Transform3D(Basis(), Vector3(2.7, crown, ZB)), "glass_cage")
	omni("Flicker", Vector3(2.7, crown - 0.115, ZB), Color(1.0, 0.89, 0.76), 2.85, 7.2, 0.02, 1.0)
	caged("cage_b2", Transform3D(Basis(), Vector3(7.1, crown, ZB)), "glass_off")
	# C 段：门头上的红色应急灯，横着装在尽头墙上
	caged("cage_red", Transform3D(Basis(Vector3.BACK, deg_to_rad(-90)), Vector3(XE - 0.005, 2.34, ZB)), "glass_red")
	omni("Emergency", Vector3(XE - 0.13, 2.34, ZB), Color(1.0, 0.10, 0.055), 0.85, 6.6, 0.0, 1.2)
	pendant("pend_r", Vector3(RX, RS + RR - 0.01, -18.0), 0.55, true)
	omni("RoomLamp", Vector3(RX, RS + RR - 0.01 - 0.55 - 0.055, -18.0), Color(1.0, 0.875, 0.73), 2.6, 5.8, 0.03, 0.9)

# ———————————————————————————— 家什 ————————————————————————————

func mug(k, k2, p: Vector3, yaw := 0.0) -> void: # 搪瓷缸：白身子蓝口沿
	k.lathe(Transform3D(Basis(), p), PackedVector2Array([Vector2(0.0, 0.001), Vector2(0.038, 0.001), Vector2(0.041, 0.006), Vector2(0.041, 0.083), Vector2(0.039, 0.083), Vector2(0.038, 0.006), Vector2(0.0, 0.005)]), 26)
	k2.ring(Transform3D(Basis(), p + Vector3.UP * 0.084), 0.0405, 0.0022, 26, 6)
	var b := Basis(Vector3.UP, yaw); var h := PackedVector3Array()
	for q: Vector2 in [Vector2(0.040, 0.068), Vector2(0.058, 0.066), Vector2(0.066, 0.050), Vector2(0.060, 0.030), Vector2(0.040, 0.020)]: h.append(p + b * Vector3(q.x, q.y, 0))
	k.tube(Kit.fillet(h, 0.012, 3), 0.0042, 6)

func flashlight() -> void:
	var k := Kit.new(); var g := Kit.new(); var x := Transform3D(Basis(Vector3.RIGHT, -PI / 2), Vector3.ZERO)
	k.lathe(x, PackedVector2Array([Vector2(0.0, -0.105), Vector2(0.015, -0.105), Vector2(0.0175, -0.100), Vector2(0.0175, -0.092), Vector2(0.0160, -0.090), Vector2(0.0160, 0.050), Vector2(0.0175, 0.054), Vector2(0.0255, 0.084), Vector2(0.0270, 0.088), Vector2(0.0270, 0.112), Vector2(0.0240, 0.114), Vector2(0.0225, 0.106)]), 24)
	for i in 5: k.ring(x * Transform3D(Basis(), Vector3(0, -0.07 + i * 0.024, 0)), 0.0162, 0.0010, 20, 5)
	g.lathe(x, PackedVector2Array([Vector2(0.0225, 0.106), Vector2(0.012, 0.1085), Vector2(0.0, 0.109)]), 24)
	ResourceSaver.save(k.commit(), "res://meshes/flashlight.res", ResourceSaver.FLAG_COMPRESS); ResourceSaver.save(g.commit(), "res://meshes/flashlight_lens.res", ResourceSaver.FLAG_COMPRESS)
	shader_mat("torch_body", "plain", {"tint": Color(0.030, 0.031, 0.030), "rough": 0.42, "grime": 0.2})
	var m := StandardMaterial3D.new(); m.albedo_color = Color(0.9, 0.9, 0.85); m.emission_enabled = true; m.emission = Color(1.0, 0.95, 0.86); m.emission_energy_multiplier = 7.0
	ResourceSaver.save(m, "res://meshes/m_torch_lens.tres")

func furniture() -> void:
	flashlight()
	# 木条凳：右墙边，灯下面
	var w := Kit.new(); var legs := Kit.new(); var y := 0.43
	for i in 4: w.box(Transform3D(Basis(Vector3.UP, rnd.randf_range(-0.004, 0.004)), Vector3(1.00 + i * 0.075, y, -7.0)), Vector3(0.062, 0.030, 1.55), 0.005)
	for z: float in [-6.42, -7.58]:
		legs.tube(PackedVector3Array([Vector3(0.985, 0, z), Vector3(0.995, y - 0.02, z)]), 0.013, 8)
		legs.tube(PackedVector3Array([Vector3(1.24, 0, z), Vector3(1.23, y - 0.02, z)]), 0.013, 8)
		legs.box(Transform3D(Basis(), Vector3(1.112, y - 0.024, z)), Vector3(0.30, 0.018, 0.035), 0.003)
		legs.box(Transform3D(Basis(), Vector3(1.112, 0.14, z)), Vector3(0.25, 0.012, 0.025), 0.003)
	put("bench", w, "wood", "Things", {"texel": TX}); put("bench_legs", legs, "iron", "Things")
	var m := Kit.new(); var rim := Kit.new()
	mug(m, rim, Vector3(1.13, y + 0.0155, -6.62), 0.7)
	mug(m, rim, Vector3(12.93, 0.7815, -20.62), 2.4)
	put("mugs", m, "enamel_white", "Things"); put("mug_rims", rim, "pipe_green", "Things")
	prop("bench_mask", "mask", "Things", Transform3D(Basis(Vector3.UP, 1.1) * Basis(Vector3.RIGHT, -1.45) * Basis.from_scale(Vector3.ONE * 0.36), Vector3(1.10, y + 0.075, -7.25)), false)
	# 蓄水池：B 段右边，水泥砌，漏水的龙头
	var t := Kit.new(); var x0 := 1.95; var x1 := 3.35; var z1 := ZB + HW + 0.02; var z0 := z1 - 0.52; var h := 0.72; var q := 0.07
	t.box(Transform3D(Basis(), Vector3((x0 + x1) * 0.5, h * 0.5, z0 + q * 0.5)), Vector3(x1 - x0, h, q), 0.012)
	t.box(Transform3D(Basis(), Vector3(x0 + q * 0.5, h * 0.5, (z0 + z1) * 0.5 + q * 0.5)), Vector3(q, h - 0.002, z1 - z0 - q), 0.012)
	t.box(Transform3D(Basis(), Vector3(x1 - q * 0.5, h * 0.5, (z0 + z1) * 0.5 + q * 0.5)), Vector3(q, h - 0.002, z1 - z0 - q), 0.012)
	put("tank", t, "plinth", "Things", {"texel": TX, "layers": 1})
	var tw := Kit.new()
	tw.quad(Vector3(x0 + q, h - 0.13, z0 + q), Vector3(x1 - q, h - 0.13, z0 + q), Vector3(x1 - q, h - 0.13, z1), Vector3(x0 + q, h - 0.13, z1))
	put("tank_water", tw, "water", "Things", {"noshadow": true})
	var pi := Kit.new()
	pi.tube(Kit.fillet(PackedVector3Array([Vector3(2.65, 1.30, ZB + HW - 0.03), Vector3(2.65, 1.02, ZB + HW - 0.03), Vector3(2.65, 1.02, ZB + HW - 0.19), Vector3(2.65, 0.94, ZB + HW - 0.19)]), 0.03, 4), 0.0135, 10)
	pi.tube(PackedVector3Array([Vector3(1.6, 1.30, ZB + HW - 0.03), Vector3(5.6, 1.30, ZB + HW - 0.03)]), 0.0165, 10)
	pi.tube(Kit.fillet(PackedVector3Array([Vector3(5.6, 1.30, ZB + HW - 0.03), Vector3(5.75, 1.30, ZB + HW - 0.03), Vector3(5.75, -0.02, ZB + HW - 0.03)]), 0.04, 4), 0.0165, 10)
	pi.lathe(Transform3D(Basis(), Vector3(2.65, 1.02, ZB + HW - 0.15)), PackedVector2Array([Vector2(0.0, 0.0), Vector2(0.018, 0.0), Vector2(0.018, 0.05), Vector2(0.008, 0.055), Vector2(0.008, 0.075), Vector2(0.0, 0.075)]), 12)
	pi.box(Transform3D(Basis(Vector3.UP, 0.5), Vector3(2.65, 1.10, ZB + HW - 0.15)), Vector3(0.075, 0.010, 0.014), 0.003)
	put("tap", pi, "pipe_green", "Things")
	# 沙箱和铁锹旁边那种消防桶不放了，留白；拐角靠墙立两块旧木板
	var pl := Kit.new()
	pl.box(Transform3D(Basis(Vector3.BACK, deg_to_rad(-9)) , Vector3(-1.13, 0.78, -12.3)), Vector3(0.03, 1.56, 0.20), 0.004)
	pl.box(Transform3D(Basis(Vector3.BACK, deg_to_rad(-12)) * Basis(Vector3.UP, 0.06), Vector3(-1.08, 0.66, -12.55)), Vector3(0.028, 1.32, 0.17), 0.004)
	put("planks", pl, "wood", "Things", {"texel": TX})

func room() -> void:
	var pl := Kit.new()
	for z: float in [-17.25, -19.55]: pl.box(Transform3D(Basis(), Vector3(10.02, 0.09, z)), Vector3(1.02, 0.18, 1.35), 0.02)
	pl.box(Transform3D(Basis(), Vector3(12.98, 0.05, -18.0)), Vector3(0.92, 0.10, 3.95), 0.015)
	put("plinths", pl, "plinth", "Room", {"texel": TX, "layers": 1})
	for i in 2:
		var z: float = [-17.25, -19.55][i]
		prop("blower%d" % (i + 1), "blower", "Room", turn(90, Vector3(10.02, 0.18 + 0.481 * 1.2, z), Vector3.ONE * 1.2))
	var red := Kit.new(); var gr := Kit.new(); var fl := Kit.new(); var ir := Kit.new()
	for i in 4:
		var z := -16.42 - i * 1.02
		prop("drum%d" % (i + 1), "drum", "Room", turn(-90 + rnd.randf_range(-6, 6), Vector3(12.98, 0.10 + 0.5 * 0.92, z), Vector3.ONE * 0.92))
		gr.tube(Kit.fillet(PackedVector3Array([Vector3(12.98, 1.00, z), Vector3(12.98, 1.62, z)]), 0.1), 0.045, 14)
		flange(fl, Vector3(12.98, 1.05, z), Vector3.UP, 0.045)
	# 滤毒罐顶上的总管，拐上去接风管
	gr.tube(Kit.fillet(PackedVector3Array([Vector3(12.98, 1.66, -15.75), Vector3(12.98, 1.66, -20.35), Vector3(12.98, 2.12, -20.35), Vector3(12.35, 2.38, -20.35), Vector3(10.50, 2.38, -20.35)]), 0.16, 6), 0.075, 20)
	flange(fl, Vector3(10.585, 2.38, -20.35), Vector3.RIGHT, 0.075); flange(fl, Vector3(11.75, 2.38, -20.35), Vector3.RIGHT, 0.075)
	for z: float in [-15.95, -16.93, -17.95, -18.97, -20.0]: flange(fl, Vector3(12.98, 1.66, z), Vector3.FORWARD, 0.075)
	# 风机出口往上，汇到顶上的风管
	var d := Kit.new()
	for z: float in [-17.25, -19.55]:
		d.tube(Kit.fillet(PackedVector3Array([Vector3(9.86, 1.28, z + 0.02), Vector3(9.86, 1.95, z + 0.02), Vector3(10.35, 2.33, z + 0.02)]), 0.2, 6), 0.105, 20)
		flange(fl, Vector3(9.86, 1.33, z + 0.02), Vector3.UP, 0.105)
	d.tube(PackedVector3Array([Vector3(10.42, 2.36, RZ0), Vector3(10.42, 2.36, RZ1)]), 0.15, 24, false)
	var z := RZ0 - 0.4
	while z > RZ1: flange(fl, Vector3(10.42, 2.36, z), Vector3.FORWARD, 0.15); z -= 1.18
	put("room_pipes", gr, "pipe_green", "Room", {"texel": TX}); put("room_ducts", d, "duct", "Room", {"texel": TX * 1.4}); put("room_flanges", fl, "iron", "Room")
	# 阀门：总管上两个，风管上一个
	prop("valve1", "valve", "Room", turn(90, Vector3(12.98, 1.66, -16.02), Vector3(0.62, 0.42, 0.42)))
	prop("valve2", "valve", "Room", turn(90, Vector3(12.98, 1.66, -19.90), Vector3(0.62, 0.42, 0.42)))
	prop("valve3", "valve", "Room", Transform3D(Basis(Vector3.BACK, PI / 2) * Basis.from_scale(Vector3(0.55, 0.5, 0.5)), Vector3(9.86, 1.62, -17.23)))
	# 桌子：角钢架木板面，靠最里头右边
	var w := Kit.new()
	for i in 4: w.box(Transform3D(Basis(), Vector3(12.70 + i * 0.145, 0.765, -20.78)), Vector3(0.140, 0.030, 0.98), 0.004)
	for p: Vector3 in [Vector3(12.66, 0, -20.34), Vector3(13.2, 0, -20.34), Vector3(12.66, 0, -21.22), Vector3(13.2, 0, -21.22)]: ir.box(Transform3D(Basis(), p + Vector3.UP * 0.375), Vector3(0.035, 0.75, 0.035), 0.004)
	ir.box(Transform3D(Basis(), Vector3(12.66, 0.73, -20.78)), Vector3(0.03, 0.04, 0.9), 0.003)
	# 面具架：最里头的墙上，一根横木四个钩
	w.box(Transform3D(Basis(), Vector3(11.0, 1.72, RZ1 + 0.03)), Vector3(1.9, 0.12, 0.035), 0.006)
	for i in 4:
		var x := 10.31 + i * 0.46
		ir.tube(Kit.fillet(PackedVector3Array([Vector3(x, 1.73, RZ1 + 0.045), Vector3(x, 1.73, RZ1 + 0.13), Vector3(x, 1.77, RZ1 + 0.14)]), 0.02, 3), 0.005, 6)
		if i != 2: prop("rack_mask%d" % i, "mask", "Room", turn(rnd.randf_range(-12, 12), Vector3(x, 1.50, RZ1 + 0.13), Vector3.ONE * 0.44), false)
	put("room_wood", w, "wood", "Room", {"texel": TX}); put("room_iron", ir, "iron", "Room")
	# 配电箱和电话：进门左手边那面墙
	prop("switchboard", "board", "Room", turn(180, Vector3(12.35, 1.42, RZ0 - 0.16), Vector3.ONE * 0.78))
	prop("phone", "phone", "Things", turn(90, Vector3(-HW + 0.115, 1.42, -5.0), Vector3.ONE * 0.36), false)
	var c := Kit.new()
	c.tube(Kit.fillet(PackedVector3Array([Vector3(12.35, 1.82, RZ0 - 0.03), Vector3(12.35, 2.35, RZ0 - 0.03), Vector3(11.4, 2.70, RZ0 - 0.06), Vector3(11.4, 2.78, RZ0 - 0.3), Vector3(11.4, 2.785, -18.0)]), 0.06, 4), 0.0105, 8)
	for q: float in [-1.0, 1.0]: c.tube(up_the_vault(func(s: float, y: float) -> Vector3: return Vector3(s * q, y, -5.0), 1.59 if q < 0.0 else 1.54), 0.0075, 8)
	put("room_conduit", c, "conduit", "Room")

# ———————————————————————————— 贴花 ————————————————————————————

## 贴在墙上的一张：p 是中心，nn 是墙面朝外的法线，w×h 是尺寸
func decal(nm: String, t: String, p: Vector3, nn: Vector3, w: float, h: float, opt := {}) -> void:
	var d := Decal.new()
	d.name = nm; d.texture_albedo = tex("decals/%s.png" % t)
	var y := nn.normalized(); var z := Vector3.DOWN if absf(y.y) < 0.9 else Vector3.BACK
	z = (z - y * z.dot(y)).normalized()
	var x := y.cross(z)
	d.transform = Transform3D(Basis(x, y, z) * Basis(Vector3.UP, opt.get("spin", 0.0)), p)
	d.size = Vector3(w, opt.get("deep", 0.24), h)
	d.albedo_mix = opt.get("mix", 1.0); d.modulate = opt.get("tint", Color.WHITE)
	d.normal_fade = 0.35; d.upper_fade = 0.02; d.lower_fade = 0.02
	if opt.get("wet", false): d.texture_orm = tex("decals/wet_orm.png")
	d.cull_mask = opt.get("mask", 1)
	group("Decals").add_child(d)

## 搪瓷牌：薄铁片，边卷一点
func plate(nm: String, t: String, x: Transform3D, w: float, h: float) -> void:
	var k := Kit.new()
	k.quad(Vector3(-w / 2, h / 2, 0.006), Vector3(w / 2, h / 2, 0.006), Vector3(w / 2, -h / 2, 0.006), Vector3(-w / 2, -h / 2, 0.006))
	for i in 4: k.uv[i] = [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)][i]
	var m := StandardMaterial3D.new()
	m.albedo_texture = tex("decals/%s.png" % t); m.roughness_texture = m.albedo_texture; m.roughness_texture_channel = BaseMaterial3D.TEXTURE_CHANNEL_ALPHA; m.roughness = 1.0
	m.albedo_color = Color(0.86, 0.85, 0.80)
	mats["_" + nm] = m
	put(nm, k, "_" + nm, "Signs", {"at": x, "noshadow": true})
	var e := Kit.new(); e.box(Transform3D(), Vector3(w, h, 0.010), 0.002)
	put(nm + "_back", e, "iron", "Signs", {"at": x})

func stains() -> void:
	var L := Vector3.RIGHT; var R := Vector3.LEFT; var N := Vector3.BACK; var S := Vector3.FORWARD
	# 刷在墙上的字
	decal("字_3号口", "s_exit", Vector3(-HW, 1.62, -0.6), L, 0.95, 0.475)
	decal("字_箭头", "s_arrow", Vector3(-HW, 1.40, -2.0), L, 0.62, 0.194)
	decal("字_战时通风", "s_war", Vector3(-HW, 1.50, -8.0), L, 0.80, 0.20)
	decal("字_禁止烟火", "s_nofire", Vector3(12.2, 1.50, ZB + HW), S, 0.92, 0.23)
	decal("字_蓄水池", "s_water", Vector3(2.65, 0.42, ZB + HW + 0.02 - 0.52), S, 0.62, 0.155)
	decal("字_门号", "s_door", Vector3(XD, 2.23, ZB), R, 0.62, 0.2325)
	decal("字_门号2", "s_door2", Vector3(XE, 2.36, ZB + 0.62), R, 0.0 + 0.40, 0.15)
	decal("字_07", "s_num", Vector3(HW, 0.92, -9.9), R, 0.30, 0.30)
	decal("字_箭头2", "s_arrow", Vector3(5.0, 1.45, ZB - HW), N, 0.62, 0.194)
	# 牌子
	plate("牌_机房", "p_fan", turn(0, Vector3(11.0, 2.12, ZB - 1.10)) * Transform3D(Basis(Vector3.RIGHT, 0.0), Vector3.ZERO), 0.56, 0.175)
	plate("牌_通道", "p_way", turn(0, Vector3(1.35, 1.70, ZB - HW + 0.022)), 0.62, 0.254)
	plate("牌_有电", "p_volt", turn(180, Vector3(12.92, 1.60, RZ0 - 0.022)), 0.20, 0.20)
	plate("牌_面具", "p_mask", turn(0, Vector3(11.0, 1.90, RZ1 + 0.022)), 0.62, 0.155)
	plate("牌_滤毒", "t_filter", turn(-90, Vector3(12.925, 1.40, -17.44)), 0.17, 0.113)
	plate("牌_战时", "t_war", turn(90, Vector3(9.972, 1.50, -17.23)), 0.17, 0.113)
	plate("牌_平时", "t_peace", turn(90, Vector3(9.972, 1.50, -19.53)), 0.17, 0.113)
	plate("牌_密闭", "p_lock", turn(-90, Vector3(XD - 0.03, 1.55, ZB + 0.98)), 0.44, 0.1375)
	# 渗水和返碱：先湿痕，再结晶
	var wet := [
		["a", Vector3(-HW, 1.25, -3.6), L, 1.5, 2.2, 1], ["b", Vector3(HW, 1.15, -4.3), R, 1.3, 2.1, 2], ["c", Vector3(-HW, 1.2, -10.4), L, 1.7, 2.3, 2],
		["d", Vector3(HW, 1.05, -11.2), R, 1.1, 2.0, 1], ["e", Vector3(0.4, 1.2, ZB - HW), N, 1.9, 2.3, 1], ["f", Vector3(4.6, 1.15, ZB + HW), S, 1.6, 2.1, 2],
		["g", Vector3(6.0, 1.2, ZB - HW), N, 1.4, 2.2, 2], ["h", Vector3(9.6, 1.15, ZB + HW), S, 1.0, 1.9, 1], ["i", Vector3(RX - RW, 1.3, -20.6), L, 1.2, 2.2, 1], ["j", Vector3(9.95, 1.4, RZ1), N, 0.9, 2.4, 2]]
	for q: Array in wet:
		decal("湿_" + q[0], "damp%d" % q[5], q[1], q[2], q[3], q[4], {"deep": 0.7, "mix": 0.42})
		decal("碱_" + q[0], "crust%d" % q[5], q[1], q[2], q[3], q[4], {"deep": 0.7, "mix": 0.62, "tint": Color(0.90, 0.91, 0.89)})
	var i := 0
	for q: Array in [[Vector3(-HW, 0.24, -1.6), L, 1.9], [Vector3(HW, 0.24, -2.6), R, 2.1], [Vector3(-HW, 0.24, -6.4), L, 2.3], [Vector3(HW, 0.24, -9.0), R, 2.4], [Vector3(2.6, 0.24, ZB - HW), N, 2.4], [Vector3(6.9, 0.24, ZB + HW), S, 2.2], [Vector3(12.4, 0.24, ZB + HW), S, 2.0], [Vector3(RX - RW, 0.24, -16.4), L, 1.8]]:
		decal("墙根碱_%d" % i, "salt", q[0], q[1], q[2], 0.55, {"mix": 0.75}); i += 1
	# 锈水：从托架、管卡、门铰链、拱圈里的钢筋往下淌
	i = 0
	for q: Array in [
		[Vector3(HW, 1.02, -1.65), R, 0.24, 0.95, 1], [Vector3(HW, 1.0, -6.62), R, 0.22, 0.85, 2], [Vector3(HW, 0.95, -10.95), R, 0.26, 1.0, 1], [Vector3(-HW, 0.98, -5.0), L, 0.24, 0.8, 2],
		[Vector3(-HW, 1.35, -8.95), L, 0.20, 1.5, 3], [Vector3(-HW, 1.3, -5.9), L, 0.22, 1.5, 1], [Vector3(HW, 1.3, -5.35), R, 0.16, 1.4, 3], [Vector3(2.72, 1.0, ZB + HW), S, 0.24, 0.9, 1], [Vector3(7.12, 1.0, ZB + HW), S, 0.24, 0.9, 2],
		[Vector3(XD, 1.25, ZB - 0.86), R, 0.22, 1.0, 1], [Vector3(XD, 0.22, ZB - 0.80), R, 0.26, 0.42, 2], [Vector3(XD, 1.1, ZB + 0.72), R, 0.20, 1.5, 3], [Vector3(XC, 1.1, ZB - 0.70), L, 0.24, 1.6, 2],
		[Vector3(XE, 1.3, ZB + 0.92), R, 0.26, 1.7, 1], [Vector3(XE, 1.2, ZB - 0.94), R, 0.22, 1.7, 2], [Vector3(-0.95, 1.2, ZS), S, 0.26, 1.7, 1], [Vector3(0.95, 1.1, ZS), S, 0.24, 1.6, 2],
		[Vector3(RX + RW, 1.0, -17.2), R, 0.3, 1.2, 2], [Vector3(RX + RW, 1.0, -19.3), R, 0.3, 1.3, 1], [Vector3(10.3, 1.2, RZ1), N, 0.2, 0.9, 3], [Vector3(11.3, 1.2, RZ1), N, 0.2, 0.9, 1], [Vector3(2.65, 0.36, ZB + HW - 0.50), S, 0.10, 0.6, 3]]:
		decal("锈_%d" % i, "rust%d" % q[4], q[0], q[1], q[2], q[3], {"mix": 0.92, "deep": 0.3 if (q[0] as Vector3).y < 1.2 else 0.6}); i += 1
	# 地上滴水的圈，灯座旁边熏黑的
	i = 0
	for q: Vector3 in [Vector3(10.4, 0, -20.4), Vector3(12.2, 0, -16.1), Vector3(12.9, 0, ZB - 0.5)]:
		decal("滴圈_%d" % i, "ring", q, Vector3.UP, 0.7, 0.7, {"spin": i * 1.3, "mix": 0.7}); i += 1
	i = 0
	for q: Vector3 in [Vector3(0, 2.6, -1.6), Vector3(0, 2.6, -6.6), Vector3(0, 2.6, -10.9), Vector3(2.7, 2.6, ZB), Vector3(7.1, 2.6, ZB), Vector3(RX, 2.8, -18.0)]:
		decal("熏_%d" % i, "grime", q, Vector3.DOWN, 0.9, 0.9, {"spin": i * 0.9, "mix": 0.8, "deep": 0.3}); i += 1

# ———————————————————————————— 反射探针、体积雾、光照图 ————————————————————————————

func probes() -> void:
	for q: Array in [["Refl_A", Vector3(0, 1.3, -5.9), Vector3(2.8, 2.7, 15.2), Vector3(0, 0.1, 1.2)], ["Refl_B", Vector3(4.0, 1.3, ZB), Vector3(9.3, 2.7, 2.8), Vector3(1.0, 0.1, 0)], ["Refl_C", Vector3(11.3, 1.3, ZB), Vector3(4.9, 2.7, 2.8), Vector3.ZERO], ["Refl_R", Vector3(RX, 1.4, -18.2), Vector3(4.3, 2.9, 6.5), Vector3(0, 0.2, 0)]]:
		var r := ReflectionProbe.new()
		r.name = q[0]; r.position = q[1]; r.size = q[2]; r.origin_offset = q[3]; r.box_projection = true; r.interior = true
		r.update_mode = ReflectionProbe.UPDATE_ONCE; r.enable_shadows = true; r.cull_mask = 0xFFFFF & ~4; # 第 3 层是灯具，离灯泡太近、太亮，拍进探针会把旁边的东西照花
		r.max_distance = 30.0; r.blend_distance = 0.6
		r.ambient_mode = ReflectionProbe.AMBIENT_DISABLED; r.intensity = 0.9
		group("Probes").add_child(r)
	# 贴地的一层潮气，机房和 B 段厚一点
	for q: Array in [["Mist_A", Vector3(0, 0.25, -7.0), Vector3(2.7, 0.9, 13.0), 0.03], ["Mist_B", Vector3(4.2, 0.3, ZB), Vector3(8.8, 1.1, 2.7), 0.035], ["Mist_C", Vector3(11.4, 0.35, ZB), Vector3(4.6, 1.2, 2.7), 0.035]]:
		var f := FogVolume.new(); var m := FogMaterial.new()
		m.density = q[3]; m.albedo = Color(0.80, 0.86, 0.86); m.height_falloff = 1.6; m.edge_fade = 0.35
		f.name = q[0]; f.position = q[1]; f.size = q[2]; f.shape = RenderingServer.FOG_VOLUME_SHAPE_BOX; f.material = m
		group("Probes").add_child(f)
	var lm := LightmapGI.new()
	lm.name = "LightmapGI"
	lm.quality = LightmapGI.BAKE_QUALITY_HIGH; lm.bounces = 5; lm.bounce_indirect_energy = 1.35; lm.directional = true; lm.interior = true
	lm.use_denoiser = true; lm.denoiser_strength = 0.12; lm.environment_mode = LightmapGI.ENVIRONMENT_MODE_DISABLED; lm.generate_probes_subdiv = LightmapGI.GENERATE_PROBES_SUBDIV_16
	lm.max_texture_size = 4096
	if ResourceLoader.exists("res://scenes/tunnel.lmbake"): lm.light_data = load("res://scenes/tunnel.lmbake")
	top.add_child(lm)

# ———————————————————————————— 碰撞 ————————————————————————————

func solids() -> void:
	var b := StaticBody3D.new(); b.name = "Solid"; top.add_child(b)
	var add := func(nm: String, c: Vector3, s: Vector3, yaw := 0.0) -> void:
		var cs := CollisionShape3D.new(); var bx := BoxShape3D.new(); bx.size = s
		cs.name = nm; cs.shape = bx; cs.transform = Transform3D(Basis(Vector3.UP, yaw), c); b.add_child(cs)
	add.call("ground", Vector3(5, -0.5, -10), Vector3(40, 1, 40))
	add.call("a_left", Vector3(-HW - 0.5, 1.3, -6.6), Vector3(1, 3, 18))
	add.call("a_right", Vector3(HW + 0.5, 1.3, (ZS + ZB + HW) * 0.5), Vector3(1, 3, ZS - ZB - HW))
	add.call("a_end", Vector3(0, 1.3, ZS + 0.32), Vector3(4, 3, 1))
	add.call("b_left", Vector3(4.0, 1.3, ZB - HW - 0.5), Vector3(11, 3, 1))
	add.call("b_right", Vector3((HW + XD) * 0.5, 1.3, ZB + HW + 0.5), Vector3(XD - HW, 3, 1))
	for s: float in [-1.0, 1.0]: add.call("gate%d" % int(s), Vector3((XD + XC) * 0.5, 1.3, ZB + s * (DW + 0.6)), Vector3(XC - XD + 0.08, 3, 1.2))
	add.call("leaf", Vector3(XD - 0.78, 1.1, ZB - DW - 0.03), Vector3(1.42, 2.2, 0.32), deg_to_rad(7))
	add.call("c_right", Vector3(11.5, 1.3, ZB + HW + 0.5), Vector3(5, 3, 1))
	add.call("c_end", Vector3(XE + 0.32, 1.3, ZB), Vector3(1, 3, 4))
	add.call("c_left1", Vector3((XC + PX0) * 0.5 - 0.1, 1.3, (ZB - HW + RZ0) * 0.5), Vector3(PX0 - XC + 0.2, 3, 0.4))
	add.call("c_left2", Vector3((XE + PX1) * 0.5 + 0.1, 1.3, (ZB - HW + RZ0) * 0.5), Vector3(XE - PX1 + 0.2, 3, 0.4))
	add.call("r_left", Vector3(RX - RW - 0.5, 1.3, -18.2), Vector3(1, 3, 7)); add.call("r_right", Vector3(RX + RW + 0.5, 1.3, -18.2), Vector3(1, 3, 7)); add.call("r_back", Vector3(RX, 1.3, RZ1 - 0.5), Vector3(6, 3, 1))
	add.call("tank", Vector3(2.65, 0.4, ZB + HW - 0.24), Vector3(1.4, 0.8, 0.52)); add.call("bench", Vector3(1.12, 0.25, -7.0), Vector3(0.34, 0.5, 1.6))
	add.call("blowers", Vector3(10.0, 0.7, -18.4), Vector3(1.05, 1.4, 3.8)); add.call("drums", Vector3(12.98, 0.6, -18.0), Vector3(0.95, 1.2, 3.95)); add.call("table", Vector3(12.95, 0.4, -20.78), Vector3(0.62, 0.8, 1.0))
	add.call("planks", Vector3(-1.12, 0.7, -12.42), Vector3(0.3, 1.4, 0.5))
