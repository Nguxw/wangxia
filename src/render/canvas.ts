/** 用画布画的小贴图：显示屏、按钮面板、告示、字条。 */
import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter } from 'three';

export const SONG = '"Songti SC","STSong","SimSun","Noto Serif CJK SC",serif';
export const HEI = '"PingFang SC","Heiti SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';

export class Board {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: CanvasTexture;

  constructor(w: number, h: number, crisp = false) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.minFilter = crisp ? LinearFilter : LinearMipmapLinearFilter;
    this.texture.magFilter = crisp ? NearestFilter : LinearFilter;
    this.texture.generateMipmaps = !crisp;
    this.texture.anisotropy = 4;
  }

  draw(fn: (c: CanvasRenderingContext2D, w: number, h: number) => void): this {
    fn(this.ctx, this.canvas.width, this.canvas.height);
    this.texture.needsUpdate = true;
    return this;
  }
}

/** 旧纸：黄边、折痕、渍 */
export function paper(c: CanvasRenderingContext2D, w: number, h: number, base = '#d9cfae', seed = 1): void {
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  let s = seed * 9301 + 49297;
  const r = () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  for (let i = 0; i < 260; i++) {
    c.fillStyle = `rgba(${90 + r() * 40},${70 + r() * 30},30,${r() * 0.05})`;
    const q = 1 + r() * 5;
    c.fillRect(r() * w, r() * h, q, q);
  }
  for (let i = 0; i < 4; i++) {
    const g = c.createRadialGradient(r() * w, r() * h, 2, r() * w, r() * h, w * (0.2 + r() * 0.4));
    g.addColorStop(0, 'rgba(120,85,30,.13)');
    g.addColorStop(1, 'rgba(120,85,30,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  }
  const e = c.createLinearGradient(0, 0, w, 0);
  e.addColorStop(0, 'rgba(90,60,20,.28)');
  e.addColorStop(0.08, 'rgba(90,60,20,0)');
  e.addColorStop(0.92, 'rgba(90,60,20,0)');
  e.addColorStop(1, 'rgba(90,60,20,.28)');
  c.fillStyle = e;
  c.fillRect(0, 0, w, h);
}

/** 5×7 点阵，给电梯显示屏用 */
const DOTS: Record<string, string[]> = {
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['01110', '10001', '00001', '00110', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
};
const ARROW = ['0011100', '0011100', '0011100', '1111111', '0111110', '0011100', '0001000'];

export function drawLed(b: Board, text: string, arrow: boolean, phase: number): void {
  b.draw((c, w, h) => {
    c.fillStyle = '#120605';
    c.fillRect(0, 0, w, h);
    const cols = 24;
    const rows = 11;
    const s = Math.min(w / cols, h / rows);
    const on = new Set<number>();
    const put = (glyph: string[], ox: number, oy: number) =>
      glyph.forEach((row, y) => [...row].forEach((v, x) => v === '1' && y + oy >= 0 && y + oy < rows && on.add((y + oy) * 100 + x + ox)));
    if (arrow) {
      const shift = Math.floor(phase * 6) % 11;
      put(ARROW, 2, 2 + shift - 11);
      put(ARROW, 2, 2 + shift);
    }
    let x = arrow ? 12 : 9;
    if (text.length > 1) x = 11;
    for (const ch of text) {
      put(DOTS[ch] ?? DOTS['-']!, x, 2);
      x += 6;
    }
    for (let y = 0; y < rows; y++)
      for (let k = 0; k < cols; k++) {
        const lit = on.has(y * 100 + k);
        c.fillStyle = lit ? '#ff5a3c' : '#2a0d0a';
        c.beginPath();
        c.arc((k + 0.5) * s, (y + 0.5) * s, s * (lit ? 0.42 : 0.26), 0, 7);
        c.fill();
      }
  });
}

export function drawPanel(b: Board, lit: '' | '1' | 'down', showDown: boolean): void {
  b.draw((c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#8d8a80');
    g.addColorStop(0.5, '#a9a69b');
    g.addColorStop(1, '#86837a');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 0.12;
    for (let i = 0; i < 160; i++) {
      c.fillStyle = i % 2 ? '#fff' : '#333';
      c.fillRect(0, ((i * 97) % h) | 0, w, 1);
    }
    c.globalAlpha = 1;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#3a3831';
    c.font = `${w * 0.075}px ${HEI}`;
    c.fillText('限载 800kg　10人', w / 2, h * 0.055);
    const btn = (x: number, y: number, label: string, on: boolean, hot = false) => {
      const r = w * 0.12;
      c.fillStyle = '#55524a';
      c.beginPath();
      c.arc(x, y, r * 1.16, 0, 7);
      c.fill();
      c.fillStyle = on ? (hot ? '#ffb24d' : '#ffa53a') : '#cfcabb';
      c.beginPath();
      c.arc(x, y, r, 0, 7);
      c.fill();
      if (on) {
        c.fillStyle = 'rgba(255,240,200,.75)';
        c.beginPath();
        c.arc(x, y, r * 0.72, 0, 7);
        c.fill();
      }
      c.fillStyle = on ? '#7a2c00' : '#2c2a26';
      c.font = `bold ${r * 1.05}px ${HEI}`;
      c.fillText(label, x, y + r * 0.06);
    };
    const L = w * 0.3;
    const R = w * 0.7;
    const y0 = h * 0.15;
    const dy = h * 0.118;
    btn(L, y0, '5', false);
    btn(R, y0, '6', false);
    btn(L, y0 + dy, '3', false);
    btn(R, y0 + dy, '4', false);
    btn(L, y0 + dy * 2, '1', lit === '1');
    btn(R, y0 + dy * 2, '2', false);
    btn(L, y0 + dy * 3, '-1', false);
    btn(L, y0 + dy * 4.4, '开', false);
    btn(R, y0 + dy * 4.4, '关', false);
    // 右下角本来是一块盖板
    if (showDown) btn(R, y0 + dy * 3, '▼', lit === 'down', true);
    else {
      c.fillStyle = '#7b786f';
      c.beginPath();
      c.arc(R, y0 + dy * 3, w * 0.13, 0, 7);
      c.fill();
      c.fillStyle = '#4b4943';
      c.fillRect(R - w * 0.035, y0 + dy * 3 - 1.5, w * 0.07, 3);
    }
    c.fillStyle = '#b3261a';
    c.beginPath();
    c.arc(w / 2, y0 + dy * 5.7, w * 0.14, 0, 7);
    c.fill();
    c.fillStyle = '#e9d9c9';
    c.font = `bold ${w * 0.085}px ${HEI}`;
    c.fillText('急停', w / 2, y0 + dy * 5.72);
    // 旁边让人拿圆珠笔划过
    c.strokeStyle = 'rgba(40,50,110,.5)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(w * 0.86, h * 0.3);
    c.bezierCurveTo(w * 0.95, h * 0.34, w * 0.84, h * 0.4, w * 0.95, h * 0.45);
    c.stroke();
  });
}
