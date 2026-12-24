/** 存档。主页和游戏同源，所有键都带 wangxia: 前缀，别碰到主页自己的东西。 */
import { ChalkBook } from '../sim/chalk';
import { freshProgress, type Progress } from '../sim/sim';

export const PREFIX = 'wangxia:';
export const SAVE_KEY = `${PREFIX}save`;
export const SETTINGS_KEY = `${PREFIX}settings`;
export const SAVE_VERSION = 1;

export interface SaveData {
  v: number;
  level: number;
  seed: number;
  progress: Progress;
  /** 每层的粉笔记号，键是层号 */
  chalk: Record<string, string>;
  finished: number[];
}

export interface Settings {
  /** 录像带质感 0 关 1 轻 2 标准 */
  tape: 0 | 1 | 2;
  /** 减少闪烁 */
  softFlicker: boolean;
  muted: boolean;
  volume: number;
  sensitivity: number;
  invertY: boolean;
  /** 画面精细度 */
  quality: 'auto' | 'low' | 'high';
}

export const defaultSettings = (): Settings => ({
  tape: 2,
  softFlicker: false,
  muted: false,
  volume: 0.85,
  sensitivity: 1,
  invertY: false,
  quality: 'auto',
});

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** 隐私模式或被禁用时 localStorage 会抛错，退回到内存里 */
function safeStore(): Store {
  try {
    const s = globalThis.localStorage;
    const k = `${PREFIX}probe`;
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  }
}

export class SaveSlot {
  constructor(private readonly store: Store = safeStore()) {}

  newGame(seed: number): SaveData {
    return { v: SAVE_VERSION, level: 1, seed, progress: freshProgress(), chalk: {}, finished: [] };
  }

  load(): SaveData | null {
    try {
      const raw = this.store.getItem(SAVE_KEY);
      if (!raw) return null;
      return validate(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  write(data: SaveData): boolean {
    try {
      this.store.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    try {
      this.store.removeItem(SAVE_KEY);
    } catch {
      /* 存不了就算了 */
    }
  }

  loadSettings(): Settings {
    const d = defaultSettings();
    try {
      const raw = JSON.parse(this.store.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>;
      if (raw.tape === 0 || raw.tape === 1 || raw.tape === 2) d.tape = raw.tape;
      if (typeof raw.softFlicker === 'boolean') d.softFlicker = raw.softFlicker;
      if (typeof raw.muted === 'boolean') d.muted = raw.muted;
      if (typeof raw.invertY === 'boolean') d.invertY = raw.invertY;
      if (isNum(raw.volume)) d.volume = Math.min(1, Math.max(0, raw.volume));
      if (isNum(raw.sensitivity)) d.sensitivity = Math.min(3, Math.max(0.2, raw.sensitivity));
      if (raw.quality === 'auto' || raw.quality === 'low' || raw.quality === 'high') d.quality = raw.quality;
    } catch {
      /* 坏了就用默认值 */
    }
    return d;
  }

  writeSettings(s: Settings): void {
    try {
      this.store.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch {
      /* 同上 */
    }
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 存档可能被改坏或来自旧版本：能救的救，救不了返回 null */
export function validate(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== SAVE_VERSION || !isNum(r.level) || !isNum(r.seed)) return null;
  const base = freshProgress();
  const p = (r.progress && typeof r.progress === 'object' ? r.progress : {}) as Record<string, unknown>;
  for (const k of ['power', 'fuse', 'fuseIn', 'metLift', 'omen', 'introDone'] as const) if (typeof p[k] === 'boolean') base[k] = p[k];
  for (const k of ['battery', 'caught', 'chases', 'clock', 'played'] as const) if (isNum(p[k])) base[k] = p[k];
  for (const k of ['notes', 'items'] as const) if (Array.isArray(p[k])) base[k] = (p[k] as unknown[]).filter((x): x is string => typeof x === 'string');
  base.battery = Math.min(1, Math.max(0, base.battery));
  const chalk: Record<string, string> = {};
  if (r.chalk && typeof r.chalk === 'object') for (const [k, v] of Object.entries(r.chalk)) if (typeof v === 'string') chalk[k] = ChalkBook.parse(v).serialize();
  return {
    v: SAVE_VERSION,
    level: r.level,
    seed: r.seed,
    progress: base,
    chalk,
    finished: Array.isArray(r.finished) ? (r.finished as unknown[]).filter(isNum) : [],
  };
}
