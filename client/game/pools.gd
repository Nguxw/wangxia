extends RefCounted
## 哪儿积水。地面着色器、搭场景、脚步声都用这一份。x, z, 半径
const LIST := [Vector3(0.10, -1.5, 1.25), Vector3(-0.35, -4.6, 1.0), Vector3(0.45, -8.9, 0.95), Vector3(-0.1, -11.4, 0.8), Vector3(0.35, -13.6, 1.3), Vector3(4.7, -13.75, 1.25), Vector3(7.3, -12.9, 0.95), Vector3(11.9, -13.3, 0.9), Vector3(11.0, -20.0, 0.8)]
const WATER := 0.46
const GAIN := 0.30

static func bias(x: float, z: float) -> float:
	var b := 0.0
	for p: Vector3 in LIST: b = maxf(b, smoothstep(1.35, 0.25, Vector2(x - p.x, z - p.y).length() / p.z))
	return b
