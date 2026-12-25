/**
 * 画面、声音、界面要看的东西。三种来源：单人模拟、房主的联机模拟、加入的人手里的镜像。
 * 渲染层只认这份约定，不关心背后是谁在算。
 */
import type { ChalkBook, WallHit } from './chalk';
import type { EaterState } from './eater';
import type { Focus, FocusWorld } from './focus';
import type { Lamps } from './lamps';
import type { Player } from './player';
import type { Phase, Progress, SimEvent, SimInput } from './sim';

/** 同伴在画面和声音里的样子 */
export interface Mate {
  slot: number;
  name: string;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 0..1 */
  crouch: number;
  /** 走过的路程，摆腿和脚步声用 */
  stride: number;
  speed: number;
  running: boolean;
  light: boolean;
  /** 正在回头看 */
  back: boolean;
  /** 被抓了，还没在梯口醒来 */
  down: boolean;
  online: boolean;
}

export interface EaterSight {
  readonly present: boolean;
  readonly state: EaterState;
  readonly x: number;
  readonly z: number;
  readonly steps: number;
  readonly relentless: boolean;
}

export interface Stage extends FocusWorld {
  readonly lamps: Lamps;
  readonly eater: EaterSight;
  readonly player: Player;
  readonly progress: Progress;
  readonly chalk: ChalkBook;
  readonly flashlight: boolean;
  readonly focus: Focus | null;
  readonly chalkHit: WallHit | null;
  /** 我这边在演哪一段，和这一段过了多久 */
  readonly scene: Phase;
  readonly sceneT: number;
  /** 录像带上的时间 */
  readonly clock: number;
  readonly time: number;
  /** 它是不是冲着我来的 */
  readonly hunted: boolean;
  readonly slot: number;
  readonly mates: readonly Mate[];
  /** 网络纠正过来的位移，画面上慢慢还回去 */
  readonly nudge: { readonly x: number; readonly z: number };
  readonly playerCell: number;
  aimWall(yaw: number, pitch: number): WallHit | null;
  step(dt: number, input: SimInput): void;
  drain(): SimEvent[];
}
