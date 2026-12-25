extends RefCounted
## 分辨率：窗口多大都按固定的像素量算三维画面，再放大到屏幕。Mac 用系统的 MetalFX，别的机器用 FSR2。
## 画质三档（按 1 2 3 切）：三维画面的像素上限（百万），软影子的采样档

const LEVELS := [0.75, 1.2, 2.6]
const SHADOWS := [2, 2, 3]
const NAMES := ["省", "中", "高"]
static var level := 1

static func fit(w: Window, args := {}) -> void:
	RenderingServer.positional_soft_shadow_filter_set_quality(SHADOWS[level])
	var z := w.size; var k := clampf(sqrt(LEVELS[level] * 1.0e6 / maxf(1.0, float(z.x * z.y))), 0.4, 1.0)
	if args.has("scale"): k = float(args["scale"])
	var mode: String = args.get("mode", "")
	if mode == "" and k > 0.97: k = 1.0; mode = "native"
	if mode == "native":
		w.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR; w.scaling_3d_scale = k; w.use_taa = true
		return
	var metal := RenderingServer.get_current_rendering_driver_name() == "metal"
	w.use_taa = false # 这两种放大自己带时间抗锯齿
	w.scaling_3d_mode = Viewport.SCALING_3D_MODE_METALFX_TEMPORAL if metal and mode != "fsr2" else Viewport.SCALING_3D_MODE_FSR2
	w.scaling_3d_scale = k; w.fsr_sharpness = 0.35
