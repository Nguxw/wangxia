/** 拿粉笔的那只手：对着墙按住就画，轻点一下是箭头。 */
import { CHALK, raycastWalls, type ChalkBook, type Stroke, type WallHit } from './chalk';
import type { LevelPlan } from './level';
import type { Player } from './player';

export type ChalkMove = 'tap' | 'line' | null;

export class ChalkHand {
  /** 粉笔落点，画的时候才有 */
  hit: WallHit | null = null;
  private stroke: Stroke | null = null;
  private held = 0;

  constructor(
    private readonly plan: LevelPlan,
    private readonly wobble: () => number,
    /** 联机时是几号的粉笔；单人不标 */
    private readonly by?: number,
  ) {}

  /** 走一步。返回这一步出了哪种声音 */
  step(dt: number, book: ChalkBook, p: Player, yaw: number, pitch: number, down: boolean): ChalkMove {
    if (!down) {
      let move: ChalkMove = null;
      // 轻点一下：画个箭头
      if (this.stroke && this.held < 0.2 && this.stroke.pts.length <= 6 && this.hit) {
        book.undo(this.stroke);
        book.arrow(this.hit, this.side(p, this.hit, yaw), this.wobble, this.by);
        move = 'tap';
      }
      this.drop();
      return move;
    }
    this.held += dt;
    const hit = this.aim(p, yaw, pitch);
    if (!hit) {
      this.stroke = null;
      this.hit = null;
      return null;
    }
    this.hit = hit;
    if (!this.stroke) {
      this.stroke = book.begin(hit, this.by);
      return null;
    }
    const before = book.version;
    if (!book.extend(this.stroke, hit)) this.stroke = book.begin(hit, this.by);
    return book.version !== before ? 'line' : null;
  }

  drop(): void {
    this.stroke = null;
    this.held = 0;
    this.hit = null;
  }

  aim(p: Player, yaw: number, pitch: number): WallHit | null {
    const cp = Math.cos(pitch);
    return raycastWalls(this.plan.solids, p.x, p.eye, p.z, -Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp, CHALK.reach);
  }

  /** 箭头朝人正在走的那一侧；正对着墙时朝右 */
  private side(p: Player, hit: WallHit, yaw: number): -1 | 1 {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    // 面朝墙时右手边的方向
    const rx = hit.normal === 0 ? -1 : hit.normal === 2 ? 1 : 0;
    const rz = hit.normal === 1 ? -1 : hit.normal === 3 ? 1 : 0;
    const d = fx * rx + fz * rz + (p.vx * rx + p.vz * rz) * 0.15;
    return d >= -0.08 ? 1 : -1;
  }
}
