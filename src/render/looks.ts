/**
 * 实体和同伴的外观都在这里换。
 *
 * 想用 Meshy 导出的模型：
 *   1. 把 .glb 放到 public/models/ 下，比如 public/models/lamp-eater.glb
 *   2. 把下面的 model 改成 'models/lamp-eater.glb'
 *   3. height 是进游戏后的身高（米），yaw 是模型正脸需要转多少弧度
 * model 为空就用代码画的黑影。读取 GLB 的代码只有用到时才会下载。
 */
export interface EntityModel {
  model: string;
  height: number;
  yaw: number;
}

export const LOOKS: Record<'lampEater' | 'mate', EntityModel> = {
  lampEater: { model: '', height: 2.6, yaw: 0 },
  // 同伴。为空就用自带的防护服；换成别的绑好骨骼的模型，要求见 docs/models.md
  mate: { model: '', height: 1.77, yaw: 0 },
};

/**
 * 联机时四个座位各自的颜色：防护服上的带子、粉笔、名字都用它。
 * 粉笔的颜色要压得住黄灯光，所以比衣服上的更艳。
 */
export const CREW_COLORS: readonly { css: string; suit: string; chalk: [number, number, number] }[] = [
  { css: '#efe9d8', suit: '#e6e2d6', chalk: [0.86, 0.86, 0.82] },
  { css: '#ff7a66', suit: '#c23a2a', chalk: [1.0, 0.3, 0.26] },
  { css: '#7fb4ff', suit: '#2f63b4', chalk: [0.26, 0.56, 1.25] },
  { css: '#8fd67c', suit: '#3f8a3c', chalk: [0.34, 0.92, 0.36] },
];
