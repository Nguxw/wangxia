extends SceneTree
## 把 Meshy 的带动作 glb 变成 assets/suit/suit.scn：换自己的材质，记下绑骨前的位置，动作单独存成库。
## 运行：godot --headless --path client --script res://tools/suit.gd -- <anims.glb>
func _init() -> void:
	var d := GLTFDocument.new(); var s := GLTFState.new()
	s.handle_binary_image_mode = GLTFState.HANDLE_BINARY_IMAGE_MODE_DISCARD_TEXTURES
	var e := d.append_from_file(OS.get_cmdline_user_args()[0], s)
	print("读入 ", error_string(e))
	var r := d.generate_scene(s, 30.0, false, false); r.name = "Suit"
	var sk: Skeleton3D = r.find_children("*", "Skeleton3D", true, false)[0]
	var mi: MeshInstance3D = r.find_children("*", "MeshInstance3D", true, false)[0]
	var ap: AnimationPlayer = r.find_children("*", "AnimationPlayer", true, false)[0]
	var img := Image.load_from_file(ProjectSettings.globalize_path("res://assets/suit/suit_a.jpg"))
	# 绑骨前的位置写进 CUSTOM0，顺便找面罩的中心
	var a := mi.mesh.surface_get_arrays(0); var v: PackedVector3Array = a[Mesh.ARRAY_VERTEX]; var uv: PackedVector2Array = a[Mesh.ARRAY_TEX_UV]
	var c := PackedFloat32Array(); var lo := Vector3.INF; var hi := -Vector3.INF; var cnt := 0
	for i in v.size():
		c.append_array([v[i].x, v[i].y, v[i].z])
		var k := img.get_pixel(clampi(int(uv[i].x * img.get_width()), 0, img.get_width() - 1), clampi(int(uv[i].y * img.get_height()), 0, img.get_height() - 1))
		if k.g > 0.5 and k.b > 0.6 and k.r < 0.35: lo = lo.min(v[i]); hi = hi.max(v[i]); cnt += 1
	print("面罩 ", cnt, " 点 ", lo, " ", hi, " 顶点 ", v.size(), " 包围盒 ", mi.mesh.get_aabb())
	a[Mesh.ARRAY_CUSTOM0] = c
	var st := SurfaceTool.new(); st.create_from_arrays(a); st.generate_tangents()
	var aa := st.commit_to_arrays(); aa[Mesh.ARRAY_CUSTOM0] = c
	var m := ArrayMesh.new()
	m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, aa, [], {}, (Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT))
	var mask := (lo + hi) * 0.5
	mi.mesh = m
	mi.set_meta("visor", [lo, hi]); mi.name = "Body"
	for n: String in ap.get_animation_list():
		var an := ap.get_animation(n); an.loop_mode = Animation.LOOP_LINEAR
		for t in range(an.get_track_count() - 1, -1, -1):
			if an.track_get_type(t) == Animation.TYPE_SCALE_3D: an.remove_track(t)
		an.optimize(0.002, 0.002)
		print("动作 ", n, " ", an.length, " 秒 ", an.get_track_count())
	for i in sk.get_bone_count():
		if sk.get_bone_name(i).contains("Head") or sk.get_bone_name(i).ends_with("Hand"): print(sk.get_bone_name(i), " ", sk.get_bone_global_rest(i).origin)
	own(r, r)
	var ps := PackedScene.new(); ps.pack(r)
	print("保存 ", error_string(ResourceSaver.save(ps, "res://assets/suit/suit.scn", ResourceSaver.FLAG_COMPRESS)))
	r.free(); quit()
func own(n: Node, r: Node) -> void:
	for c in n.get_children(): c.owner = r; own(c, r)
