/** 手电：开关、耗电、快没电时说一声。房主和加入的人各算各的，用同一份。 */
import type { SimEvent } from './sim';

export const LIGHT_SECONDS = 170;

export interface Torch {
  flashlight: boolean;
  lowWarned: boolean;
  readonly kit: { battery: number };
}

export function stepLight(m: Torch, dt: number, toggle: boolean, emit: (e: SimEvent) => void): void {
  const { kit } = m;
  if (toggle) {
    if (!m.flashlight && kit.battery <= 0) emit({ type: 'say', id: 'battery.dead' });
    else {
      m.flashlight = !m.flashlight;
      emit({ type: 'light', on: m.flashlight });
    }
  }
  if (!m.flashlight) return;
  kit.battery = Math.max(0, kit.battery - dt / LIGHT_SECONDS);
  if (kit.battery < 0.18 && !m.lowWarned) {
    m.lowWarned = true;
    emit({ type: 'say', id: 'battery.low' });
  }
  if (kit.battery === 0) {
    m.flashlight = false;
    emit({ type: 'light', on: false });
    emit({ type: 'say', id: 'battery.dead' });
  }
}
