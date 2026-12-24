import type { Dir, Grid, Occlusion, Solid } from './grid';

export type LampStatus =
  /** 通着电 */
  | 'on'
  /** 灯管坏了，永远不亮 */
  | 'dead'
  /** 灯是好的，但这一片没送电 */
  | 'unpowered';

export interface LampSpec {
  cell: number;
  x: number;
  z: number;
  /** 长边沿 z（默认）还是沿 x */
  alongX: boolean;
  /** 亮度，1 为标准 */
  power: number;
  status: LampStatus;
  /** 灯管老化，会自己乱闪 */
  faulty: boolean;
}

export type MarkKind = 'arrow' | 'boxArrow' | 'cross' | 'box';

/** 老周留下的粉笔记号，贴在墙面上 */
export interface MasterMark {
  kind: MarkKind;
  x: number;
  y: number;
  z: number;
  /** 墙面法线方向（记号朝哪边） */
  normal: Dir;
  /** 从墙面正前方看，箭头朝左 -1 朝右 1 */
  toward: -1 | 1;
}

export interface LiftSpec {
  /** 轿厢所在的格子 */
  cell: number;
  /** 门开向哪边 */
  dir: Dir;
}

export interface NoteSpot {
  id: string;
  x: number;
  y: number;
  z: number;
  /** 字条朝向（弧度，绕 y 轴） */
  yaw: number;
  /** 贴在墙上还是摊在平面上 */
  onWall: boolean;
}

export interface ItemSpot {
  id: string;
  kind: 'battery' | 'fuse';
  x: number;
  y: number;
  z: number;
}

/** 摆件：渲染层按 kind 找对应的模型；solid 参与碰撞 */
export interface Prop {
  kind: 'toolbag' | 'stool' | 'shelf' | 'carton' | 'breaker' | 'conduit' | 'notice' | 'chair' | 'cable' | 'pipe' | 'roll' | 'callbox';
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 各类摆件自己的尺寸或变体参数 */
  size?: [number, number, number];
  variant?: number;
}

export interface LevelPlan {
  id: number;
  seed: number;
  grid: Grid;
  /** 每格属于哪个区：0 普通，1 没送电的黑区，2 关键房间，3 轿厢 */
  zone: Uint8Array;
  lamps: LampSpec[];
  /** 格子 → 灯的下标，没有灯是 -1 */
  lampAt: Int16Array;
  solids: Solid[];
  occ: Occlusion;
  arrival: LiftSpec;
  exit: LiftSpec;
  marks: MasterMark[];
  notes: NoteSpot[];
  items: ItemSpot[];
  props: Prop[];
  /** 关键格子 */
  key: { lobby: number; fuse: number; breaker: number; breakerDoor: number; arrivalLobby: number };
}
