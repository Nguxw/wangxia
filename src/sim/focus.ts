/** 准星对着什么、能不能用。纯计算：单人、房主、加入的人用的是同一份。 */
import type { LevelPlan } from './level';
import type { Lift } from './lift';
import type { Player } from './player';

export type FocusId = 'panel' | 'sheet' | 'call' | 'breaker' | `note:${string}` | `item:${string}`;

export interface Focus {
  id: FocusId;
  label: string;
}

/** 轿厢按钮面板的局部坐标（和模型一致） */
export const CAB_PANEL = { x: 0.86, y: 1.18, z: 0.62 };
/** 来时那部轿厢里，贴在侧壁上的维保单 */
export const CAB_SHEET = { x: 0.86, y: 1.42, z: 1.32 };
/** 梯厅呼梯按钮的局部坐标 */
export const CALL_BUTTON = { x: -0.9, y: 1.15, z: -0.1 };

export interface FocusWorld {
  readonly plan: LevelPlan;
  readonly arrival: Lift;
  readonly exit: Lift;
  readonly progress: { power: boolean; fuse: boolean; fuseIn: boolean; notes: readonly string[]; items: readonly string[] };
  phase: string;
  /** 开场的按钮按过没有 */
  readonly introPressed: boolean;
  /** 电梯已经叫了，正在来 */
  readonly calling: boolean;
}

export function findFocus(w: FocusWorld, p: Player, yaw: number, pitch: number): Focus | null {
  const cp = Math.cos(pitch);
  const dx = -Math.sin(yaw) * cp;
  const dy = Math.sin(pitch);
  const dz = -Math.cos(yaw) * cp;
  let best: Focus | null = null;
  let score = 0;
  const consider = (id: FocusId, label: string, x: number, y: number, z: number, reach: number, minDot: number) => {
    const vx = x - p.x;
    const vy = y - p.eye;
    const vz = z - p.z;
    const flat = Math.hypot(vx, vz);
    if (flat > reach) return;
    const d = Math.hypot(vx, vy, vz) || 1;
    const dot = (vx * dx + vy * dy + vz * dz) / d;
    if (dot < minDot) return;
    const s = dot + (1 - flat / reach) * 0.2;
    if (s > score) {
      score = s;
      best = { id, label };
    }
  };
  const sheet = () => {
    const b = w.arrival.frame.world(CAB_SHEET.x, CAB_SHEET.z);
    consider('sheet', '看维保单', b.x, CAB_SHEET.y, b.z, 1.7, 0.8);
  };
  const pr = w.progress;
  if (w.phase === 'intro') {
    const b = w.arrival.frame.world(CAB_PANEL.x, CAB_PANEL.z);
    consider('panel', w.introPressed ? '按按钮' : '按「1」', b.x, CAB_PANEL.y, b.z, 1.7, 0.72);
    sheet();
    return best;
  }
  if (w.phase !== 'play') return null;
  if (w.arrival.inside(p.x, p.z)) {
    const b = w.arrival.frame.world(CAB_PANEL.x, CAB_PANEL.z);
    consider('panel', '按「▼」', b.x, CAB_PANEL.y, b.z, 1.6, 0.72);
    sheet();
  }
  if (w.exit.inside(p.x, p.z)) {
    const b = w.exit.frame.world(CAB_PANEL.x, CAB_PANEL.z);
    consider('panel', '按「▼」', b.x, CAB_PANEL.y, b.z, 1.9, 0.45);
  } else if (w.exit.doorTarget === 0 && !w.calling) {
    const b = w.exit.frame.world(CALL_BUTTON.x, CALL_BUTTON.z);
    consider('call', '按电梯', b.x, CALL_BUTTON.y, b.z, 1.9, 0.6);
  }
  const box = w.plan.props.find((q) => q.kind === 'breaker')!;
  if (!pr.power) consider('breaker', !pr.fuse ? '打开配电箱' : pr.fuseIn ? '合闸' : '换上保险管', box.x, box.y, box.z, 1.9, 0.6);
  for (const n of w.plan.notes) consider(`note:${n.id}`, pr.notes.includes(n.id) ? '再看一眼' : '看字条', n.x, n.y, n.z, 1.9, pr.notes.includes(n.id) ? 0.86 : 0.7);
  for (const it of w.plan.items)
    if (!pr.items.includes(it.id)) consider(`item:${it.id}`, it.kind === 'fuse' ? '拿保险管' : '捡电池', it.x, it.y, it.z, 1.8, 0.62);
  return best;
}

/** 那样东西在哪儿。房主收到别人的“用一下”时，拿它核对够不够得着 */
export function focusSpot(w: FocusWorld, id: FocusId, p: { x: number; z: number }): { x: number; z: number } | null {
  if (id === 'sheet') return w.arrival.frame.world(CAB_SHEET.x, CAB_SHEET.z);
  if (id === 'panel') return (w.exit.inside(p.x, p.z) ? w.exit : w.arrival).frame.world(CAB_PANEL.x, CAB_PANEL.z);
  if (id === 'call') return w.exit.frame.world(CALL_BUTTON.x, CALL_BUTTON.z);
  if (id === 'breaker') return w.plan.props.find((q) => q.kind === 'breaker') ?? null;
  if (id.startsWith('note:')) return w.plan.notes.find((n) => `note:${n.id}` === id) ?? null;
  return w.plan.items.find((n) => `item:${n.id}` === id) ?? null;
}
