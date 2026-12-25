extends SceneTree
## 把 Meshy 导出的 fbx 变成 assets/props/*.res：补切线、展开光照图坐标。
## 运行：godot --headless --path client --script res://tools/meshes.gd -- <props 目录>
func _init() -> void:
	var a := OS.get_cmdline_user_args(); var src: String = a[0]
	for k in ["drum", "valve", "phone", "board", "door", "mask", "blower"]:
		var d := FBXDocument.new(); var s := FBXState.new()
		if d.append_from_file("%s/%s/%s.fbx" % [src, k, k], s) != OK: push_error(k); continue
		var r := d.generate_scene(s); var q := [[r, Transform3D()]]
		while not q.is_empty():
			var it: Array = q.pop_back(); var nd: Node = it[0]
			var x: Transform3D = it[1] * nd.transform if nd is Node3D else it[1]
			for c in nd.get_children(): q.append([c, x])
			if not nd is MeshInstance3D: continue
			var st := SurfaceTool.new()
			st.create_from_arrays(smooth(nd.mesh.surface_get_arrays(0), x)); st.index(); st.generate_tangents()
			var m := st.commit()
			m.surface_set_material(0, null)
			var e := m.lightmap_unwrap(Transform3D(), 0.03)
			print(k, " ", m.get_aabb(), " ", m.surface_get_arrays(0)[Mesh.ARRAY_VERTEX].size(), " 展开 ", error_string(e), " ", m.lightmap_size_hint)
			ResourceSaver.save(m, "res://assets/props/%s.res" % k, ResourceSaver.FLAG_COMPRESS)
		r.free()
	quit()

## 生成的模型每个面自己一套法线，看着是一片片的。夹角小于 50 度的邻面磨平，其余保留硬边
func smooth(a: Array, x: Transform3D) -> Array:
	var v: PackedVector3Array = x * (a[Mesh.ARRAY_VERTEX] as PackedVector3Array); var uv: PackedVector2Array = a[Mesh.ARRAY_TEX_UV]
	var ix: PackedInt32Array = a[Mesh.ARRAY_INDEX] if a[Mesh.ARRAY_INDEX] != null else PackedInt32Array(range(v.size()))
	var at := {}; var fn := PackedVector3Array(); var area := PackedFloat32Array()
	for t in ix.size() / 3:
		var p := v[ix[t * 3]]; var q := v[ix[t * 3 + 1]]; var r := v[ix[t * 3 + 2]]
		var c := (r - p).cross(q - p); area.append(c.length()); fn.append(c.normalized())
		for k in 3:
			var key := (v[ix[t * 3 + k]] * 20000.0).round()
			if not at.has(key): at[key] = []
			at[key].append(t)
	var ov := PackedVector3Array(); var on := PackedVector3Array(); var ou := PackedVector2Array()
	var lim := cos(deg_to_rad(50.0))
	for t in ix.size() / 3:
		if area[t] < 1e-12: continue
		for k in 3:
			var i := ix[t * 3 + k]; var n := Vector3.ZERO
			for f: int in at[(v[i] * 20000.0).round()]:
				if fn[f].dot(fn[t]) > lim: n += fn[f] * area[f]
			ov.append(v[i]); on.append(n.normalized()); ou.append(uv[i])
	var o := []; o.resize(Mesh.ARRAY_MAX); o[Mesh.ARRAY_VERTEX] = ov; o[Mesh.ARRAY_NORMAL] = on; o[Mesh.ARRAY_TEX_UV] = ou
	return o
