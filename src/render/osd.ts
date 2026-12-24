/** 摄像机里的字：REC、电量、时间戳。画在小画布上，再跟画面一起过录像带。 */
import { CanvasTexture, LinearFilter } from 'three';

export const PIXEL = '"WxPixel","PingFang SC","Microsoft YaHei",monospace';
/** 逻辑高度 288 线，画布按两倍画，字才清楚 */
const H = 288;
const K = 2;

export class Osd {
  readonly canvas = document.createElement('canvas');
  readonly texture: CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private key = '';
  visible = true;

  constructor() {
    this.canvas.width = 512 * K;
    this.canvas.height = H * K;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.minFilter = this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;
  }

  /** 逻辑高度：横屏固定 288 线，竖屏按宽度算，字才不会占满屏幕 */
  private lines = H;

  resize(aspect: number): void {
    this.lines = Math.max(H, Math.round(320 / aspect));
    const w = Math.round(this.lines * aspect) * K;
    const h = this.lines * K;
    if (w === this.canvas.width && h === this.canvas.height) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.key = '';
    this.texture.dispose();
  }

  draw(clock: number, battery: number, light: boolean, time: number): void {
    const s = Math.floor(clock) % 86400;
    const day = 14 + Math.floor(clock / 86400);
    const blink = Math.floor(time * 1.25) % 2 === 0;
    const bars = Math.ceil(battery * 4 - 0.001);
    const key = `${this.visible}|${s}|${blink}|${bars}|${light}`;
    if (key === this.key) return;
    this.key = key;
    const c = this.ctx;
    const W = this.canvas.width / K;
    const H = this.lines;
    c.setTransform(K, 0, 0, K, 0, 0);
    c.clearRect(0, 0, W, H);
    if (this.visible) {
      c.textBaseline = 'alphabetic';
      c.font = `12px ${PIXEL}`;
      const text = (t: string, x: number, y: number, align: CanvasTextAlign = 'left', col = '#f2efe4') => {
        c.textAlign = align;
        c.fillStyle = 'rgba(0,0,0,.75)';
        c.fillText(t, x + 1, y + 1);
        c.fillStyle = col;
        c.fillText(t, x, y);
      };
      const m = 18;
      if (blink) {
        c.fillStyle = '#e8402c';
        c.beginPath();
        c.arc(m + 4, m + 4, 3.6, 0, 7);
        c.fill();
      }
      text('REC', m + 12, m + 8);
      text('SP', m + 38, m + 8);
      // 电量：就是手电的电量
      const bx = W - m - 24;
      const by = m - 1;
      const low = bars <= 1;
      const col = low && blink ? '#e8402c' : '#f2efe4';
      c.fillStyle = 'rgba(0,0,0,.75)';
      c.fillRect(bx + 1, by + 1, 22, 10);
      c.strokeStyle = col;
      c.lineWidth = 1;
      c.strokeRect(bx + 0.5, by + 0.5, 21, 9);
      c.fillStyle = col;
      c.fillRect(bx + 22, by + 3, 2, 4);
      for (let i = 0; i < bars; i++) c.fillRect(bx + 2 + i * 5, by + 2, 4, 6);
      if (light) text('灯', bx - 16, m + 8);
      const hh = Math.floor(s / 3600);
      const p2 = (n: number) => String(n).padStart(2, '0');
      const h12 = hh % 12 === 0 ? 12 : hh % 12;
      text(`${hh < 12 ? 'AM' : 'PM'} ${String(h12).padStart(2, ' ')}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`, m, H - m - 14);
      text(`2008.11.${p2(day)}`, m, H - m);
    }
    this.texture.needsUpdate = true;
  }
}
