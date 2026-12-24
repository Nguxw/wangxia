/** 摆件、捡得起来的东西、字条、配电箱。 */
import { Group, Mesh, Vector3, Vector4, type BufferGeometry, type RawShaderMaterial } from 'three';
import type { LevelPlan, Prop } from '../sim/level';
import { Board, HEI, SONG, paper } from './canvas';
import { glowMaterial, propMaterial, type Uniforms } from './materials';
import { PropMesher, type Look } from './mesher';

export class Props3D {
  readonly group = new Group();
  private readonly items = new Map<string, Mesh>();
  private readonly geos: BufferGeometry[] = [];
  private readonly mats: RawShaderMaterial[] = [];
  private lever!: Mesh;
  private boxDoor!: Mesh;
  private fuse!: Mesh;
  private readonly redLamp: RawShaderMaterial;
  private readonly greenLamp: RawShaderMaterial;
  private leverAt = 0;
  private readonly glow: RawShaderMaterial;

  constructor(plan: LevelPlan, shared: Uniforms) {
    const plain = this.mat(propMaterial(shared));
    this.redLamp = this.mat(propMaterial(shared, { uEmit: { value: new Vector3(3.2, 0.5, 0.3) } }));
    this.greenLamp = this.mat(propMaterial(shared, { uEmit: { value: new Vector3(0, 0, 0) } }));

    this.glow = this.mat(glowMaterial());
    const m = new PropMesher();
    for (const p of plan.props) build(m, p);
    this.add(m, plain);
    const breaker = plan.props.find((p) => p.kind === 'breaker')!;
    this.breaker(breaker, plain, shared);

    // 告示
    const notice = plan.props.find((p) => p.kind === 'notice');
    if (notice) {
      const b = new Board(512, 720).draw(drawNotice);
      const nm = this.mat(propMaterial(shared, {}, b.texture));
      const q = new PropMesher();
      q.at(notice.x, notice.y, notice.z, notice.yaw).push(notice.x, notice.y, notice.z, notice.yaw);
      q.at(0, 0, 0.022).plane(0.5, 0.7, { color: '#fff', gloss: 0.35 });
      q.pop();
      this.add(q, nm);
    }

    // 字条：维保单的背面
    const nb = new Board(256, 360).draw(drawNoteBack);
    const noteMat = this.mat(propMaterial(shared, { uEmit: { value: new Vector3(0.012, 0.012, 0.011) } }, nb.texture));
    for (const n of plan.notes) {
      const q = new PropMesher();
      const look: Look = { color: '#fff', gloss: 0.05, emit: 1 };
      if (n.onWall) q.at(n.x, n.y, n.z, n.yaw, 0, 0.05).plane(0.19, 0.265, look);
      else q.at(n.x, n.y + 0.012, n.z, n.yaw, -Math.PI / 2).plane(0.19, 0.265, look);
      this.add(q, noteMat);
    }

    // 能捡的
    const itemMat = this.mat(propMaterial(shared, { uEmit: { value: new Vector3(0.02, 0.02, 0.018) } }));
    for (const it of plan.items) {
      const q = new PropMesher();
      if (it.kind === 'battery') {
        q.push(it.x, it.y, it.z, (it.x * 7.3) % 3);
        for (const s of [-1, 1]) {
          q.at(s * 0.022, 0.017, 0.004 * s, 0.03 * s, Math.PI / 2).cylinder(0.0165, 0.036, { color: '#2f5c3a', gloss: 0.5, emit: 1 }, 12);
          q.at(s * 0.022, 0.017, 0.004 * s + 0.024, 0.03 * s, Math.PI / 2).cylinder(0.0165, 0.012, { color: '#c8b04a', gloss: 0.6, emit: 1 }, 12);
          q.at(s * 0.022, 0.017, 0.004 * s + 0.033, 0.03 * s, Math.PI / 2).cylinder(0.006, 0.006, { color: '#c9c6bb', gloss: 0.8 }, 8);
        }
        q.pop();
      } else {
        q.push(it.x, it.y + 0.024, it.z, 0.6, 0, Math.PI / 2);
        fuseBody(q, 1.7);
        q.pop();
      }
      this.items.set(it.id, this.add(q, itemMat));
    }
  }

  private mat(m: RawShaderMaterial): RawShaderMaterial {
    this.mats.push(m);
    return m;
  }

  private add(m: PropMesher, mat: RawShaderMaterial): Mesh {
    const g = m.build();
    this.geos.push(g);
    const mesh = new Mesh(g, mat);
    this.group.add(mesh);
    return mesh;
  }

  private breaker(p: Prop, plain: RawShaderMaterial, shared: Uniforms): void {
    const box: Look = { color: '#7d8478', gloss: 0.4 };
    const inn: Look = { color: '#4c5048', gloss: 0.2 };
    const m = new PropMesher();
    m.push(p.x, p.y, p.z, p.yaw);
    // 敞口的铁箱
    m.at(0, 0, 0.01).box(0.5, 0.72, 0.012, inn, 'Z');
    for (const s of [-1, 1]) m.at(s * 0.25, 0, 0.09).box(0.012, 0.72, 0.18, box);
    for (const s of [-1, 1]) m.at(0, s * 0.36, 0.09).box(0.512, 0.012, 0.18, box);
    // 三个保险座
    for (let i = 0; i < 3; i++) {
      m.at(-0.13 + i * 0.09, 0.2, 0.035).box(0.05, 0.13, 0.03, { color: '#2a2a26', gloss: 0.4 });
      if (i !== 1) {
        m.push(-0.13 + i * 0.09, 0.2, 0.062);
        fuseBody(m);
        m.pop();
      }
    }
    // 闸刀座
    m.at(-0.03, -0.1, 0.03).box(0.2, 0.26, 0.03, { color: '#1f1e1b', gloss: 0.5 });
    for (const s of [-1, 0, 1]) m.at(-0.03 + s * 0.055, -0.01, 0.06).box(0.014, 0.05, 0.03, { color: '#b77b43', gloss: 0.8 });
    // 线
    for (let i = 0; i < 4; i++) m.at(-0.16 + i * 0.1, 0.31, 0.04).box(0.012, 0.12, 0.012, { color: ['#a5382b', '#c2a13a', '#3f7a4a', '#22282e'][i]!, gloss: 0.3 });
    // 指示灯座
    for (const x of [0.13, 0.19]) m.at(x, 0.27, 0.03, 0, Math.PI / 2).cylinder(0.017, 0.03, { color: '#8a877c', gloss: 0.7 }, 12);
    m.pop();
    this.add(m, plain);

    const lamp = (x: number, col: string, mat: RawShaderMaterial) => {
      const q = new PropMesher();
      q.push(p.x, p.y, p.z, p.yaw);
      q.at(x, 0.27, 0.052, 0, Math.PI / 2).cylinder(0.013, 0.016, { color: col, gloss: 0.6, emit: 1.6 }, 12, 0.009);
      q.pop();
      this.add(q, mat);
    };
    // 指示灯在黑里要远远就能看见：一小团发红的光晕，贴在箱子上
    const halo = new PropMesher();
    halo.push(p.x, p.y, p.z, p.yaw);
    halo.at(0.16, 0.27, 0.066).plane(1.1, 1.1, { color: '#fff' });
    halo.pop();
    this.add(halo, this.glow).renderOrder = 4;
    lamp(0.13, '#ff3a22', this.redLamp);
    lamp(0.19, '#3aff62', this.greenLamp);

    // 闸刀
    const lv = new PropMesher();
    for (const s of [-1, 0, 1]) lv.at(s * 0.055, 0.08, 0.012).box(0.012, 0.16, 0.006, { color: '#b77b43', gloss: 0.8 });
    lv.at(0, 0.165, 0.016).box(0.17, 0.035, 0.035, { color: '#8d1d14', gloss: 0.5 });
    lv.at(0, 0.2, 0.03).box(0.05, 0.06, 0.04, { color: '#8d1d14', gloss: 0.5 });
    this.lever = this.add(lv, plain);
    const holder = new Group();
    holder.position.set(p.x, p.y, p.z);
    holder.rotation.y = p.yaw;
    this.lever.position.set(-0.03, -0.18, 0.055);
    holder.add(this.lever);

    // 箱门：开着，斜靠在一边
    const sign = new Board(256, 256).draw((c, w, h) => {
      c.fillStyle = '#7d8478';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#d6b024';
      c.strokeStyle = '#1c1a15';
      c.lineWidth = 12;
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(w / 2, 26);
      c.lineTo(w - 34, 178);
      c.lineTo(34, 178);
      c.closePath();
      c.fill();
      c.stroke();
      c.fillStyle = '#1c1a15';
      c.beginPath();
      c.moveTo(140, 62);
      c.lineTo(104, 124);
      c.lineTo(126, 124);
      c.lineTo(112, 164);
      c.lineTo(156, 104);
      c.lineTo(132, 104);
      c.closePath();
      c.fill();
      c.font = `bold 40px ${HEI}`;
      c.textAlign = 'center';
      c.fillText('有电危险', w / 2, 232);
    });
    const sm = this.mat(propMaterial(shared, {}, sign.texture));
    const d = new PropMesher();
    d.at(0.25, 0, 0).box(0.5, 0.72, 0.012, box, 'xXyYzZ');
    this.boxDoor = this.add(d, plain);
    const face = new PropMesher();
    face.at(0.25, 0.08, 0.0075).plane(0.24, 0.24, { color: '#fff', gloss: 0.3 });
    const faceMesh = this.add(face, sm);
    this.boxDoor.add(faceMesh);
    this.boxDoor.position.set(-0.25, 0, 0.18);
    this.boxDoor.rotation.y = -2.1;
    holder.add(this.boxDoor);

    const fu = new PropMesher();
    fuseBody(fu);
    this.fuse = this.add(fu, plain);
    this.fuse.position.set(-0.04, 0.2, 0.062);
    holder.add(this.fuse);
    this.group.add(holder);
  }

  update(dt: number, s: { taken: readonly string[]; fuseIn: boolean; power: boolean }): void {
    for (const [id, m] of this.items) m.visible = !s.taken.includes(id);
    this.fuse.visible = s.fuseIn;
    this.leverAt += ((s.power ? 1 : 0) - this.leverAt) * (1 - Math.exp(-16 * dt));
    this.lever.rotation.x = 1.15 * (1 - this.leverAt);
    (this.redLamp.uniforms.uEmit!.value as Vector3).set(s.power ? 0.05 : 3.2, s.power ? 0.01 : 0.5, 0.05);
    (this.greenLamp.uniforms.uEmit!.value as Vector3).set(0.1, s.power ? 3 : 0.03, 0.4);
    (this.glow.uniforms.uColor!.value as Vector3).set(s.power ? 0.02 : 0.5, s.power ? 0.12 : 0.055, 0.03);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

function fuseBody(m: PropMesher, k = 1): void {
  m.at(0, 0, 0).cylinder(0.011 * k, 0.05 * k, { color: '#e6e1d2', gloss: 0.5, emit: 1 }, 12);
  for (const s of [-1, 1]) m.at(0, s * 0.031 * k, 0).cylinder(0.0118 * k, 0.014 * k, { color: '#b9935a', gloss: 0.8, emit: 1 }, 12);
}

function build(m: PropMesher, p: Prop): void {
  m.push(p.x, p.y, p.z, p.yaw);
  switch (p.kind) {
    case 'toolbag': {
      const cv: Look = { color: '#5a5a3c', gloss: 0.08 };
      m.at(0, 0.13, 0).box(0.5, 0.24, 0.26, cv);
      m.at(0, 0.27, 0.05, 0, -0.35).box(0.5, 0.02, 0.24, { color: '#64633f', gloss: 0.08 });
      m.at(0, 0.255, -0.02).box(0.46, 0.02, 0.18, { color: '#1c1b14', gloss: 0 });
      for (const s of [-1, 1]) m.at(s * 0.15, 0.14, 0.133).box(0.035, 0.25, 0.008, { color: '#3d3522', gloss: 0.2 });
      m.at(0.12, 0.29, -0.03, 0.3, 0, 1.2).cylinder(0.012, 0.3, { color: '#8f8d86', gloss: 0.8 }, 8);
      m.at(-0.08, 0.28, -0.04, 1.1, 0, 1.35).cylinder(0.014, 0.2, { color: '#9b2d20', gloss: 0.5 }, 8);
      break;
    }
    case 'stool': {
      const wd: Look = { color: '#7a5a34', gloss: 0.2 };
      for (const s of [-1, 1]) {
        m.at(s * 0.15, 0.16, 0, 0, 0.62).box(0.018, 0.4, 0.025, wd);
        m.at(s * 0.13, 0.16, 0, 0, -0.62).box(0.018, 0.4, 0.025, wd);
      }
      for (const z of [-0.12, 0.12]) m.at(0, 0.322, z).box(0.34, 0.02, 0.028, wd);
      m.at(0, 0.325, 0).box(0.29, 0.008, 0.25, { color: '#6c6a55', gloss: 0.05 });
      break;
    }
    case 'chair': {
      // 折叠椅
      const st: Look = { color: '#6f6d66', gloss: 0.6 };
      const se: Look = { color: p.variant === 1 ? '#4b3a28' : '#5b4a30', gloss: 0.25 };
      m.at(0, 0.45, 0.02).box(0.4, 0.03, 0.38, se);
      m.at(0, 0.72, -0.19, 0, -0.12).box(0.4, 0.2, 0.02, se);
      for (const s of [-1, 1]) {
        m.at(s * 0.2, 0.42, -0.02, 0, -0.33).box(0.02, 0.9, 0.02, st);
        m.at(s * 0.18, 0.23, 0.02, 0, 0.45).box(0.02, 0.5, 0.02, st);
      }
      m.at(0, 0.14, 0.13).box(0.36, 0.015, 0.015, st);
      break;
    }
    case 'shelf': {
      const [w, h, d] = p.size!;
      const st: Look = { color: '#6d7468', gloss: 0.4 };
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.at((sx * w) / 2, h / 2, (sz * d) / 2).box(0.035, h, 0.035, st);
      for (const y of [0.12, 0.92, 1.42, 1.86]) m.at(0, y, 0).box(w, 0.025, d, st);
      const bx = (x: number, y: number, sx: number, sy: number, col: string, r = 0) => m.at(x, y + sy / 2 + 0.013, 0.02, r).box(sx, sy, d * 0.7, { color: col, gloss: 0.1 });
      if (p.variant === 1) {
        bx(-0.35, 0.92, 0.32, 0.22, '#8b6f45', 0.05);
        bx(0.2, 0.92, 0.42, 0.3, '#7d6440', -0.04);
        bx(0, 1.42, 0.5, 0.26, '#8b6f45', 0.03);
        bx(-0.2, 0.12, 0.45, 0.4, '#7d6440');
      } else {
        bx(-0.6, 0.92, 0.3, 0.24, '#8b6f45', 0.06);
        bx(0.55, 1.42, 0.4, 0.28, '#7d6440', 0.05);
        bx(-0.3, 1.42, 0.5, 0.2, '#6d5a3c', -0.03);
        bx(0.3, 0.12, 0.6, 0.35, '#7d6440', 0.02);
        for (let i = 0; i < 4; i++) m.at(-0.55 + i * 0.13, 0.2, 0.05).cylinder(0.05, 0.14, { color: '#77756b', gloss: 0.6 }, 10);
      }
      break;
    }
    case 'carton': {
      const [w, h, d] = p.size!;
      m.at(0, h / 2, 0).box(w, h, d, { color: '#8b6f45', gloss: 0.08 });
      m.at(0, h + 0.001, 0).box(w * 0.98, 0.002, 0.05, { color: '#a48f62', gloss: 0.35 }, 'Y');
      m.at(0, h / 2, d / 2 + 0.001).box(0.05, h, 0.002, { color: '#a48f62', gloss: 0.35 }, 'Z');
      break;
    }
    case 'roll': {
      const [w, h] = p.size!;
      m.at(0, h / 2, 0, 0, 0, Math.PI / 2).cylinder(h / 2, w, { color: '#7a6533', gloss: 0.05 }, 14);
      for (const s of [-1, 1]) m.at((s * (w + 0.002)) / 2, h / 2, 0, 0, 0, Math.PI / 2).cylinder(h * 0.17, 0.004, { color: '#17140c', gloss: 0 }, 10);
      break;
    }
    case 'pipe': {
      const [r, h] = p.size!;
      m.at(0, h / 2, 0).cylinder(r / 2, h, { color: '#8c8a7e', gloss: 0.4 }, 10);
      for (const y of [0.5, 1.6, 2.4]) m.at(0, y, 0).cylinder(r / 2 + 0.012, 0.03, { color: '#5c5a52', gloss: 0.5 }, 10);
      break;
    }
    case 'conduit': {
      const w = p.size![0];
      const st: Look = { color: '#8f8d82', gloss: 0.5 };
      m.at(w / 2, 0, 0, 0, 0, Math.PI / 2).cylinder(0.022, w, st, 8);
      for (let x = 0.4; x < w; x += 1.5) m.at(x, 0, -0.012).box(0.03, 0.07, 0.035, { color: '#6d6b62', gloss: 0.5 });
      m.at(0, 0.15, 0).cylinder(0.022, 0.3, st, 8);
      m.at(0, 0, 0).box(0.06, 0.06, 0.06, { color: '#6d6b62', gloss: 0.5 });
      break;
    }
    case 'cable': {
      const [w, h] = p.size!;
      for (let i = 0; i < 4; i++) m.at(-w / 2 + (i * w) / 3, h / 2 - 0.02, i * 0.006).cylinder(0.012, h, { color: ['#25231f', '#3a2f22', '#25231f', '#4a4a42'][i]!, gloss: 0.3 }, 7);
      break;
    }
    case 'notice':
      m.at(0, 0, 0.01).box(0.56, 0.76, 0.02, { color: '#5b4a30', gloss: 0.3 });
      break;
    default:
      break;
  }
  m.pop();
}

function drawNotice(c: CanvasRenderingContext2D, w: number, h: number): void {
  paper(c, w, h, '#cfc8ae', 7);
  c.fillStyle = '#8a1f16';
  c.textAlign = 'center';
  c.font = `bold 58px ${SONG}`;
  c.fillText('乘 梯 须 知', w / 2, 92);
  c.fillRect(60, 116, w - 120, 4);
  c.fillStyle = '#25231e';
  c.textAlign = 'left';
  c.font = `27px ${SONG}`;
  const rows = ['一、请勿倚靠梯门。', '二、请勿在轿厢内打闹、跳动。', '三、儿童乘梯须有大人陪同。', '四、运行中遇停电，请按警铃，', '　　在轿厢内等候，不要扒门。', '五、火警时请走楼梯。', '六、电梯不停的楼层，', '　　请勿下梯。'];
  rows.forEach((t, i) => c.fillText(t, 58, 178 + i * 52));
  c.textAlign = 'right';
  c.font = `24px ${SONG}`;
  c.fillText('建新电梯维修队', w - 58, h - 66);
  // 右下角受潮
  const g = c.createRadialGradient(w, h, 10, w, h, 330);
  g.addColorStop(0, 'rgba(88,60,18,.55)');
  g.addColorStop(1, 'rgba(88,60,18,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

/** 远看能认出是写了字的纸就够了，内容在界面里看 */
function drawNoteBack(c: CanvasRenderingContext2D, w: number, h: number): void {
  paper(c, w, h, '#e4dec9', 11);
  c.strokeStyle = 'rgba(70,64,50,.16)';
  for (let i = 0; i < 9; i++) c.strokeRect(22, 40 + i * 30, w - 44, 30);
  c.strokeStyle = 'rgba(28,34,70,.8)';
  c.lineWidth = 2.4;
  let s = 5;
  const r = () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  for (let l = 0; l < 8; l++) {
    let x = 26;
    const y = 58 + l * 34;
    const end = w * (0.5 + r() * 0.4);
    while (x < end) {
      c.beginPath();
      c.moveTo(x, y + r() * 8 - 4);
      for (let k = 0; k < 4; k++) c.lineTo(x + r() * 16, y + r() * 18 - 9);
      c.stroke();
      x += 20 + r() * 4;
    }
  }
  c.fillStyle = 'rgba(214,200,150,.75)';
  c.save();
  c.translate(w / 2, 8);
  c.rotate(-0.06);
  c.fillRect(-34, -10, 68, 24);
  c.restore();
}

export const cabVec = () => new Vector4();
