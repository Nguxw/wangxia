/**
 * 实体的外观都在这里换。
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

export const LOOKS: Record<'lampEater', EntityModel> = {
  lampEater: { model: '', height: 2.6, yaw: 0 },
};
