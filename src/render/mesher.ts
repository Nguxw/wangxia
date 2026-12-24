/** 拼几何体的小工具：墙、地、顶，和带顶点色的摆件。 */
import { BufferAttribute, BufferGeometry, Color, Euler, Matrix4, Quaternion, Vector3 } from 'three';

export class Mesher {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  /** 四个角逆时针 */
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], uv: [number, number, number, number, number, number, number, number]): void {
    const i = this.pos.length / 3;
    this.pos.push(...(a as [number]), ...(b as [number]), ...(c as [number]), ...(d as [number]));
    for (let k = 0; k < 4; k++) this.nor.push(n[0]!, n[1]!, n[2]!);
    this.uv.push(...uv);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setIndex(this.pos.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(this.idx), 1) : new BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }
}

export interface Look {
  color: string | number;
  gloss?: number;
  emit?: number;
  cab?: boolean;
}

const v = new Vector3();
const nv = new Vector3();

/** 摆件拼装：方盒、圆柱、倒角盒，全部合成一个网格 */
export class PropMesher extends Mesher {
  readonly col: number[] = [];
  readonly kind: number[] = [];
  private m = new Matrix4();
  private nm = new Matrix4();
  private stack: Matrix4[] = [];

  at(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this {
    this.m = new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'YXZ')), new Vector3(1, 1, 1));
    if (this.stack.length) this.m.premultiply(this.stack[this.stack.length - 1]!);
    this.nm.extractRotation(this.m);
    return this;
  }
  push(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this {
    this.at(x, y, z, ry, rx, rz);
    this.stack.push(this.m.clone());
    return this.at(0, 0, 0);
  }
  pop(): this {
    this.stack.pop();
    return this.at(0, 0, 0);
  }

  private face(corners: Vector3[], n: Vector3, look: Look, uv = [0, 0, 1, 0, 1, 1, 0, 1]): void {
    const c = new Color(look.color);
    const i = this.pos.length / 3;
    nv.copy(n).transformDirection(this.nm);
    for (const [k, p] of corners.entries()) {
      v.copy(p).applyMatrix4(this.m);
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(nv.x, nv.y, nv.z);
      this.uv.push(uv[k * 2] ?? 0, uv[k * 2 + 1] ?? 0);
      // three 的 Color 会转成线性，材质里按 sRGB 近似平方，这里换回来
      this.col.push(Math.sqrt(c.r), Math.sqrt(c.g), Math.sqrt(c.b));
      this.kind.push(look.gloss ?? 0.15, look.emit ?? 0, look.cab ? 1 : 0);
    }
    for (let k = 2; k < corners.length; k++) this.idx.push(i, i + k - 1, i + k);
  }

  /** 中心在原点的方盒；faces 可以只要几面：xXyYzZ */
  box(w: number, h: number, d: number, look: Look, faces = 'xXyYzZ'): this {
    const x = w / 2;
    const y = h / 2;
    const z = d / 2;
    const P = (a: number, b: number, c: number) => new Vector3(a * x, b * y, c * z);
    if (faces.includes('X')) this.face([P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1)], new Vector3(1, 0, 0), look);
    if (faces.includes('x')) this.face([P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)], new Vector3(-1, 0, 0), look);
    if (faces.includes('Y')) this.face([P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1)], new Vector3(0, 1, 0), look);
    if (faces.includes('y')) this.face([P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)], new Vector3(0, -1, 0), look);
    if (faces.includes('Z')) this.face([P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)], new Vector3(0, 0, 1), look);
    if (faces.includes('z')) this.face([P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1)], new Vector3(0, 0, -1), look);
    return this;
  }

  /** 沿 y 的圆柱，中心在原点 */
  cylinder(r: number, h: number, look: Look, sides = 10, r2 = r, caps = true): this {
    const top: Vector3[] = [];
    const bot: Vector3[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      top.push(new Vector3(Math.cos(a) * r2, h / 2, Math.sin(a) * r2));
      bot.push(new Vector3(Math.cos(a) * r, -h / 2, Math.sin(a) * r));
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      this.face([bot[i]!, top[i]!, top[j]!, bot[j]!], new Vector3(Math.cos(a), (r - r2) / h, Math.sin(a)).normalize(), look);
    }
    if (caps) {
      this.face([...top].reverse(), new Vector3(0, 1, 0), look);
      this.face(bot, new Vector3(0, -1, 0), look);
    }
    return this;
  }

  /** 朝 +z 的面片，带贴图坐标 */
  plane(w: number, h: number, look: Look, uv = [0, 0, 1, 0, 1, 1, 0, 1]): this {
    this.face([new Vector3(-w / 2, -h / 2, 0), new Vector3(w / 2, -h / 2, 0), new Vector3(w / 2, h / 2, 0), new Vector3(-w / 2, h / 2, 0)], new Vector3(0, 0, 1), look, uv);
    return this;
  }

  override build(): BufferGeometry {
    const g = super.build();
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aKind', new BufferAttribute(new Float32Array(this.kind), 3));
    return g;
  }
}
