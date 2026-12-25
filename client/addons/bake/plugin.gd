@tool
extends EditorPlugin
## godot --editor --path client --language en -- bake
## 引擎没有把 LightmapGI 的烘焙开放给脚本，这里替人按工具栏上的那个按钮。

const SCENE := "res://scenes/tunnel.tscn"
const DATA := "res://scenes/tunnel.lmbake"

func _enter_tree() -> void:
	if OS.get_cmdline_user_args().has("bake"): _go.call_deferred()

func _say(s: String) -> void: print("[烘焙] ", s)

func _go() -> void:
	var fs := EditorInterface.get_resource_filesystem()
	await get_tree().create_timer(1.0).timeout
	while fs.is_scanning(): await get_tree().process_frame
	var r: Node = null
	for k in 40:
		if k % 10 == 0: EditorInterface.open_scene_from_path(SCENE)
		for i in 15: await get_tree().process_frame
		r = EditorInterface.get_edited_scene_root()
		if r != null and r.scene_file_path == SCENE: break
	if r == null or r.scene_file_path != SCENE: _say("打不开场景"); get_tree().quit(1); return
	var lm: LightmapGI = r.get_node("LightmapGI")
	EditorInterface.get_selection().clear(); EditorInterface.get_selection().add_node(lm); EditorInterface.edit_node(lm)
	for i in 10: await get_tree().process_frame
	var btn: Button = null
	for b: Button in EditorInterface.get_base_control().find_children("*", "Button", true, false):
		if b.text.contains("Bake Lightmap"): btn = b
	if btn == null: _say("找不到按钮"); get_tree().quit(1); return
	var t := Time.get_ticks_msec()
	var had := lm.light_data != null
	_say("开始（%s）" % ("覆盖旧的" if had else "新的"))
	btn.pressed.emit()
	if not had:
		for i in 5: await get_tree().process_frame
		var done := false
		for d: Node in get_tree().root.find_children("*", "EditorFileDialog", true, false):
			if d.visible and Array(d.filters).any(func(f: String) -> bool: return f.contains("lmbake")):
				d.hide(); d.file_selected.emit(DATA); done = true; break
		if not done: _say("没等到保存对话框"); get_tree().quit(1); return
	for i in 10: await get_tree().process_frame
	if lm.light_data == null: _say("失败"); get_tree().quit(1); return
	var err := EditorInterface.save_scene()
	_say("好了，用时 %.0f 秒，保存 %s，贴图 %s" % [(Time.get_ticks_msec() - t) / 1000.0, error_string(err), lm.light_data.lightmap_textures])
	for i in 10: await get_tree().process_frame
	get_tree().quit(0)
