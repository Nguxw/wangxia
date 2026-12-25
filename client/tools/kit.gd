extends RefCounted
## 搭模型用的小工具：倒角方块、管子、车削件、网格面。单位是米，UV 也是米。
## 每个 Kit 攒一种材质的三角形，最后 commit 成一个 ArrayMesh。

var v := PackedVector3Array()
var n := PackedVector3Array()
var uv := PackedVector2Array()
var col := PackedColorArray()
var idx := PackedInt32Array()

func add(p: Vector3, nn: Vector3, t: Vector2, c := Color(0, 0, 0)) -> int:
	v.append(p); n.append(nn); uv.append(t); col.append(c)
	return v.size() - 1

func tri(a: int, b: int, c: int) -> void:
	idx.append_array(PackedInt32Array([a, b, c]))

## 四个点按“正面看过去顺时针”给，Godot 的正面是顺时针
func quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, ts := 1.0, off := Vector2.ZERO) -> void:
	var nn := (c - a).cross(b - a).normalized()
	var ax := (b - a).normalized()
	var ay := ax.cross(nn).normalized()
	var o := []
	for p in [a, b, c, d]:
		o.append(add(p, nn, Vector2((p - a).dot(ax), (p - a).dot(ay)) * ts + off))
	tri(o[0], o[1], o[2]); tri(o[0], o[2], o[3])

## 倒角方块。x 是中心的变换
func box(x: Transform3D, size: Vector3, bevel := 0.004) -> void:
	var h := size * 0.5
	var b := minf(bevel, minf(h.x, minf(h.y, h.z)) * 0.49)
	var corner := {}
	var off := Vector2(absf(sin(x.origin.x * 12.9 + x.origin.z * 78.2)) * 3.0, absf(sin(x.origin.y * 39.3 + x.origin.x)) * 3.0)
	for ax in 3:
		var u := (ax + 1) % 3
		var w := (ax + 2) % 3
		for s: float in [-1.0, 1.0]:
			var nn := Vector3.ZERO; nn[ax] = s
			var ids := []
			for q: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)]:
				var p := Vector3.ZERO
				p[ax] = s * h[ax]; p[u] = q.x * (h[u] - b); p[w] = q.y * (h[w] - b)
				var t := Vector2(p[u], p[w]) if ax != 0 else Vector2(p[w], -p[u])
				if ax == 1: t = Vector2(p[w], p[u])
				var id := add(x * p, (x.basis * nn).normalized(), t + off)
				ids.append(id)
				var key := Vector3(s if ax == 0 else (q.x if u == 0 else q.y), s if ax == 1 else (q.x if u == 1 else q.y), s if ax == 2 else (q.x if u == 2 else q.y))
				if not corner.has(key): corner[key] = {}
				corner[key][ax] = id
			_face(ids)
	for key: Vector3 in corner:
		_face3(corner[key][0], corner[key][1], corner[key][2])
	for ax in 3:
		var u := (ax + 1) % 3
		var w := (ax + 2) % 3
		for su: float in [-1.0, 1.0]:
			for sw: float in [-1.0, 1.0]:
				var a := Vector3.ZERO; a[ax] = -1; a[u] = su; a[w] = sw
				var c := a; c[ax] = 1
				_face([corner[a][u], corner[c][u], corner[c][w], corner[a][w]])

func _face(ids: Array) -> void:
	_face3(ids[0], ids[1], ids[2]); _face3(ids[0], ids[2], ids[3])

## 自动按法线摆正绕序
func _face3(a: int, b: int, c: int) -> void:
	var g := (v[c] - v[a]).cross(v[b] - v[a])
	if g.dot(n[a] + n[b] + n[c]) >= 0.0: tri(a, b, c)
	else: tri(a, c, b)

## 折线加圆角
static func fillet(pts: PackedVector3Array, r: float, seg := 5) -> PackedVector3Array:
	var o := PackedVector3Array([pts[0]])
	for i in range(1, pts.size() - 1):
		var a := pts[i - 1]; var p := pts[i]; var c := pts[i + 1]
		var d0 := (a - p).normalized(); var d1 := (c - p).normalized()
		var k := minf(r, minf((a - p).length(), (c - p).length()) * 0.49)
		if d0.dot(d1) < -0.999: o.append(p); continue
		for j in seg + 1:
			var t := float(j) / seg
			var q0 := p + d0 * k * (1.0 - t); var q1 := p + d1 * k * t
			o.append(q0.lerp(q1, t))
	o.append(pts[pts.size() - 1])
	return o

## 管子：沿一条折线走
func tube(pts: PackedVector3Array, r: float, sides := 10, caps := true) -> void:
	var up := Vector3.UP
	var d := (pts[1] - pts[0]).normalized()
	if absf(d.y) > 0.95: up = Vector3.RIGHT
	var side := d.cross(up).normalized()
	var run := 0.0
	var prev := -1
	for i in pts.size():
		var dir: Vector3
		if i == 0: dir = pts[1] - pts[0]
		elif i == pts.size() - 1: dir = pts[i] - pts[i - 1]
		else: dir = (pts[i + 1] - pts[i]).normalized() + (pts[i] - pts[i - 1]).normalized()
		dir = dir.normalized()
		side = (side - dir * side.dot(dir)).normalized()
		var o := dir.cross(side)
		if i > 0: run += pts[i].distance_to(pts[i - 1])
		var first := v.size()
		for k in sides + 1:
			var a := TAU * k / sides
			var nn := side * cos(a) + o * sin(a)
			add(pts[i] + nn * r, nn, Vector2(run, a * maxf(r, 0.02)))
		if prev >= 0:
			for k in sides:
				_face3(prev + k, prev + k + 1, first + k + 1); _face3(prev + k, first + k + 1, first + k)
		prev = first
		if caps and (i == 0 or i == pts.size() - 1):
			var nn := -dir if i == 0 else dir
			var c := add(pts[i], nn, Vector2.ZERO)
			var f := v.size()
			for k in sides + 1:
				var a := TAU * k / sides
				add(pts[i] + (side * cos(a) + o * sin(a)) * r, nn, Vector2(cos(a), sin(a)) * r)
			for k in sides: _face3(c, f + k, f + k + 1)

## 车削：轮廓是 (半径, 高)。相邻两段夹角大就断开法线
func lathe(x: Transform3D, prof: PackedVector2Array, sides := 24) -> void:
	var run := 0.0
	for i in prof.size() - 1:
		var a := prof[i]; var b := prof[i + 1]
		var d := (b - a)
		if d.length() < 1e-6: continue
		var nr := Vector2(d.y, -d.x).normalized()
		var na := nr; var nb := nr
		if i > 0:
			var q := (a - prof[i - 1]); var m := Vector2(q.y, -q.x).normalized()
			if m.dot(nr) > 0.7: na = (m + nr).normalized()
		if i < prof.size() - 2:
			var q := (prof[i + 2] - b); var m := Vector2(q.y, -q.x).normalized()
			if m.dot(nr) > 0.7: nb = (m + nr).normalized()
		var f := v.size()
		for k in sides + 1:
			var an := TAU * k / sides
			var c := cos(an); var s := sin(an)
			var rr := maxf(maxf(a.x, b.x), 0.02)
			add(x * Vector3(a.x * c, a.y, a.x * s), (x.basis * Vector3(na.x * c, na.y, na.x * s)).normalized(), Vector2(an * rr, run))
			add(x * Vector3(b.x * c, b.y, b.x * s), (x.basis * Vector3(nb.x * c, nb.y, nb.x * s)).normalized(), Vector2(an * rr, run + d.length()))
		run += d.length()
		for k in sides:
			var o := f + k * 2
			if b.x > 1e-5: _face3(o, o + 1, o + 3)
			if a.x > 1e-5: _face3(o, o + 3, o + 2)

## 圆环
func ring(x: Transform3D, R: float, r: float, seg := 28, sides := 8) -> void:
	var f := v.size()
	for i in seg + 1:
		var a := TAU * i / seg
		var c := Vector3(cos(a), 0, sin(a))
		for k in sides + 1:
			var b := TAU * k / sides
			var nn := c * cos(b) + Vector3.UP * sin(b)
			add(x * (c * R + nn * r), (x.basis * nn).normalized(), Vector2(a * R, b * r))
	for i in seg:
		for k in sides:
			var p := f + i * (sides + 1) + k; var q := p + sides + 1
			_face3(p, p + 1, q + 1); _face3(p, q + 1, q)

func sphere(c: Vector3, r: float, sq := Vector3.ONE) -> void:
	var pr := PackedVector2Array()
	for i in 13:
		var a := -PI / 2 + PI * i / 12
		pr.append(Vector2(maxf(cos(a) * r, 0.0), sin(a) * r))
	lathe(Transform3D(Basis.from_scale(sq), c), pr, 20)

## 网格面：pos(i, j) 给点，法线用相邻点算。i 横 j 纵。skip(i,j) 为真的格子挖掉
func sheet(ni: int, nj: int, pos: Callable, tex: Callable, colr: Callable, skip := Callable(), face := []) -> void:
	var pts := PackedVector3Array(); pts.resize((ni + 1) * (nj + 1))
	for j in nj + 1:
		for i in ni + 1: pts[j * (ni + 1) + i] = pos.call(i, j)
	var f := v.size()
	var flip := false # face = [i, j, 该点大致朝哪]，用来定正反面
	if not face.is_empty():
		var fi: int = face[0]; var fj: int = face[1]
		var a := pts[fj * (ni + 1) + maxi(fi - 1, 0)]; var b := pts[fj * (ni + 1) + mini(fi + 1, ni)]
		var c := pts[maxi(fj - 1, 0) * (ni + 1) + fi]; var d := pts[mini(fj + 1, nj) * (ni + 1) + fi]
		flip = (b - a).cross(d - c).dot(face[2]) < 0.0
	for j in nj + 1:
		for i in ni + 1:
			var a := pts[j * (ni + 1) + maxi(i - 1, 0)]; var b := pts[j * (ni + 1) + mini(i + 1, ni)]
			var c := pts[maxi(j - 1, 0) * (ni + 1) + i]; var d := pts[mini(j + 1, nj) * (ni + 1) + i]
			var nn := (b - a).cross(d - c).normalized()
			if flip: nn = -nn
			add(pts[j * (ni + 1) + i], nn, tex.call(i, j), colr.call(i, j))
	for j in nj:
		for i in ni:
			if skip.is_valid() and skip.call(i, j): continue
			var o := f + j * (ni + 1) + i
			_face3(o, o + 1, o + ni + 2); _face3(o, o + ni + 2, o + ni + 1)

## uv2: 给网格面直接铺光照图坐标时用（整张网格只有一块 sheet）
func commit(texel := 0.0, uv2 := PackedVector2Array(), hint := Vector2i.ZERO) -> ArrayMesh:
	var a := []; a.resize(Mesh.ARRAY_MAX)
	a[Mesh.ARRAY_VERTEX] = v; a[Mesh.ARRAY_NORMAL] = n; a[Mesh.ARRAY_TEX_UV] = uv; a[Mesh.ARRAY_COLOR] = col; a[Mesh.ARRAY_INDEX] = idx
	if uv2.size() == v.size() and uv2.size() > 0: a[Mesh.ARRAY_TEX_UV2] = uv2
	var st := SurfaceTool.new()
	st.create_from_arrays(a)
	st.generate_tangents()
	var m := st.commit()
	if hint != Vector2i.ZERO: m.lightmap_size_hint = hint
	elif texel > 0.0:
		var e := m.lightmap_unwrap(Transform3D(), texel)
		if e != OK: push_warning("光照图展开失败 %d" % e)
	return m
