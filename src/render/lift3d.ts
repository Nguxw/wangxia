/** 电梯轿厢和梯门的模型。局部坐标和 sim/lift.ts 一致：原点在门洞中央，+z 朝轿厢里。 */
import { Group, Mesh, RawShaderMaterial, Vector3, Vector4, GLSL3, type BufferGeometry } from 'three';
import { CAB, type Lift } from '../sim/lift';
import { CAB_PANEL } from '../sim/focus';
import { Board, HEI, SONG, drawLed, drawPanel, paper } from './canvas';
import { keepMask, propMaterial, type Uniforms } from './materials';
import { PropMesher, type Look } from './mesher';
import { HEAD } from './pass';

const DOOR_Z = 0.12;

export class Lift3D {
  readonly group = new Group();
  private readonly cabU = new Vector4(1, 0, 0, 0);
  private readonly mats: RawShaderMaterial[] = [];
  private readonly geos: BufferGeometry[] = [];
  private readonly left: Mesh;
  private readonly right: Mesh;
  private readonly led = new Board(192, 88, true);
  private readonly panel = new Board(256, 512);
  private readonly gap: RawShaderMaterial;
  private readonly callMat: RawShaderMaterial;
  private ledKey = '';
  private panelKey = '';

  constructor(
    private readonly lift: Lift,
    shared: Uniforms,
    opts: { sheet: boolean },
  ) {
    const f = lift.frame;
    this.group.position.set(f.x, 0, f.z);
    this.group.rotation.y = f.theta;
    const din = f.world(0, 1);
    const own: Uniforms = {
      uCab: { value: this.cabU },
      uDoorPos: { value: new Vector3(f.x, 0, f.z) },
      uDoorIn: { value: new Vector3(din.x - f.x, 0, din.z - f.z) },
    };
    const plain = propMaterial(shared, own);
    this.mats.push(plain);

    const cream: Look = { color: '#b9b196', gloss: 0.35, cab: true };
    const cream2: Look = { color: '#aba386', gloss: 0.35, cab: true };
    const steel: Look = { color: '#8f8d86', gloss: 0.75, cab: true };
    const dark: Look = { color: '#3b3832', gloss: 0.25, cab: true };
    const W = CAB.halfW;
    const m = new PropMesher();

    // 地面：黑胶皮，磨出了底色
    m.at(0, 0.012, (0.2 + CAB.back) / 2).box(W * 2, 0.001, CAB.back - 0.2, { color: '#4a453c', gloss: 0.3, cab: true }, 'Y');
    for (let i = -4; i <= 4; i++) m.at(i * 0.19, 0.015, (0.2 + CAB.back) / 2).box(0.03, 0.006, CAB.back - 0.24, { color: '#5b554a', gloss: 0.4, cab: true }, 'xXY');
    // 三面厢壁：竖向的板，板缝露一条暗线
    const panels = (n: number, len: number, place: (u: number) => [number, number, number], w: number) => {
      for (let i = 0; i < n; i++) {
        const u = -len / 2 + (len * (i + 0.5)) / n;
        const [x, z, ry] = place(u);
        m.at(x, 1.24, z, ry).box(w - 0.012, 2.0, 0.02, i % 2 ? cream : cream2, 'xXYyZ');
        m.at(x, 0.12, z, ry).box(w, 0.23, 0.03, steel, 'YZ');
        m.at(x, 2.3, z, ry).box(w, 0.1, 0.03, steel, 'yZ');
        m.at(x, 1.24, z - 0 * u, ry).box(w, 2.05, 0.004, dark, 'Z');
      }
    };
    panels(3, 1.75, (u) => [-W, 1.075 + u, Math.PI / 2], 0.583);
    panels(3, 1.75, (u) => [W, 1.075 + u, -Math.PI / 2], 0.583);
    panels(3, W * 2, (u) => [u, CAB.back, Math.PI], (W * 2) / 3);
    // 扶手
    m.at(0, 0.92, CAB.back - 0.07, 0, 0, Math.PI / 2).cylinder(0.017, 1.5, steel, 10);
    for (const x of [-0.62, 0.62]) m.at(x, 0.92, CAB.back - 0.035).box(0.02, 0.03, 0.07, steel);
    m.at(-W + 0.07, 0.92, 1.1, 0, Math.PI / 2).cylinder(0.017, 1.3, steel, 10);
    for (const z of [0.6, 1.6]) m.at(-W + 0.035, 0.92, z).box(0.07, 0.03, 0.02, steel);
    // 门两侧和门头（朝里的一面）
    for (const s of [-1, 1]) m.at((s * (W + CAB.doorHalf)) / 2, 1.18, 0.2).box(W - CAB.doorHalf, 2.35, 0.02, steel, 'xXZ');
    m.at(0, 2.23, 0.2).box(CAB.doorHalf * 2 + 0.02, 0.25, 0.02, steel, 'yZ');
    // 顶和灯
    m.at(0, 2.355, 1.08).box(W * 2, 0.01, 1.78, { color: '#9b957f', gloss: 0.2, cab: true }, 'y');
    m.at(0, 2.34, 1.08).box(0.96, 0.03, 0.66, steel, 'xXzZy');
    m.at(0, 2.322, 1.08).box(0.88, 0.005, 0.58, { color: '#fff2cf', gloss: 0, emit: 2.2, cab: true }, 'y');
    // 门槛
    m.at(0, 0.006, 0.05).box(1.24, 0.012, 0.32, { color: '#7d7a70', gloss: 0.6 }, 'Y');
    for (const z of [0.0, 0.06, 0.12]) m.at(0, 0.0135, z).box(1.12, 0.002, 0.012, { color: '#1d1b18' }, 'Y');
    // 外面的门套
    const jamb: Look = { color: '#9a978c', gloss: 0.6 };
    for (const s of [-1, 1]) m.at(s * 0.625, 1.08, -0.02).box(0.15, 2.18, 0.26, jamb, 'xXzZ');
    m.at(0, 2.165, -0.02).box(1.4, 0.13, 0.26, jamb, 'yzZxX');
    m.at(0, 2.39, -0.125).box(0.44, 0.2, 0.05, { color: '#2a2925', gloss: 0.5 });
    // 呼梯盒
    m.at(-0.9, 1.15, -0.11).box(0.1, 0.2, 0.025, { color: '#8a877c', gloss: 0.6 });
    m.at(-0.9, 1.15, -0.1235, 0, Math.PI / 2).cylinder(0.024, 0.008, { color: '#55524a', gloss: 0.6 }, 16);
    this.add(m, plain);
    // 呼梯按钮：有电才亮
    this.callMat = propMaterial(shared, { ...own, uEmit: { value: new Vector3() } });
    this.mats.push(this.callMat);
    const cb = new PropMesher();
    cb.at(-0.9, 1.15, -0.13, 0, Math.PI / 2).cylinder(0.017, 0.008, { color: '#cfcabb', gloss: 0.4, emit: 1 }, 16);
    this.add(cb, this.callMat);

    // 门扇
    const leaf = (s: number): Mesh => {
      const d = new PropMesher();
      const w = CAB.doorHalf + 0.01;
      d.at((s * w) / 2, CAB.doorH / 2, 0.012).box(w - 0.004, CAB.doorH, 0.025, { color: '#97948a', gloss: 0.7, cab: true }, 'xXZ');
      d.at((s * w) / 2, CAB.doorH / 2, -0.012).box(w - 0.004, CAB.doorH, 0.025, { color: '#97948a', gloss: 0.6 }, 'xXz');
      d.at((s * w) / 2, 1.05, 0.0255).box(w * 0.7, 0.006, 0.002, { color: '#6d6a62', gloss: 0.4, cab: true }, 'Z');
      return this.add(d, plain);
    };
    this.left = leaf(-1);
    this.right = leaf(1);

    // 显示屏：里外各一块
    const ledMat = propMaterial(shared, { ...own, uEmit: { value: new Vector3(2.4, 2.4, 2.4) } }, this.led.texture);
    this.mats.push(ledMat);
    const screens = new PropMesher();
    screens.at(0, 2.235, 0.213).plane(0.3, 0.137, { color: '#fff', gloss: 0.1, emit: 1, cab: true });
    screens.at(0, 2.39, -0.152, Math.PI).plane(0.36, 0.15, { color: '#fff', gloss: 0.1, emit: 1 });
    this.add(screens, ledMat);

    const panMat = propMaterial(shared, { ...own, uEmit: { value: new Vector3(0.16, 0.13, 0.08) } }, this.panel.texture);
    this.mats.push(panMat);
    const pan = new PropMesher();
    pan.at(CAB_PANEL.x - 0.004, CAB_PANEL.y + 0.02, CAB_PANEL.z, -Math.PI / 2).plane(0.27, 0.54, { color: '#fff', gloss: 0.35, emit: 1, cab: true });
    this.add(pan, panMat);

    // 贴在厢壁上的东西
    const st = new Board(512, 512).draw((c, w, h) => drawStickers(c, w, h));
    const stMat = propMaterial(shared, own, st.texture);
    this.mats.push(stMat);
    const s = new PropMesher();
    // 合格证
    s.at(0.02, 1.62, CAB.back - 0.013, Math.PI).plane(0.36, 0.27, { color: '#fff', gloss: 0.3, cab: true }, [0, 0.5, 1, 0.5, 1, 1, 0, 1]);
    // 小广告章
    s.at(-W + 0.013, 1.5, 0.75, Math.PI / 2, 0, 0.06).plane(0.3, 0.1, { color: '#fff', gloss: 0.2, cab: true }, [0, 0.3, 0.5, 0.3, 0.5, 0.48, 0, 0.48]);
    s.at(-W + 0.013, 1.22, 1.34, Math.PI / 2, 0, -0.1).plane(0.3, 0.1, { color: '#fff', gloss: 0.2, cab: true }, [0, 0.3, 0.5, 0.3, 0.5, 0.48, 0, 0.48]);
    s.at(0.5, 1.2, CAB.back - 0.013, Math.PI, 0, 0.04).plane(0.3, 0.1, { color: '#fff', gloss: 0.2, cab: true }, [0.5, 0.3, 1, 0.3, 1, 0.48, 0.5, 0.48]);
    // 夹在厢壁上的维保单
    if (opts.sheet) s.at(W - 0.013, 1.42, 1.32, -Math.PI / 2, 0, 0.015).plane(0.21, 0.29, { color: '#fff', gloss: 0.1, cab: true }, [0, 0, 0.42, 0, 0.42, 0.29, 0, 0.29]);
    this.add(s, stMat);

    // 门缝里扫过去的光
    this.gap = new RawShaderMaterial({
      glslVersion: GLSL3,
      transparent: true,
      depthWrite: false,
      uniforms: { uTravel: { value: 0 }, uOpen: { value: 1 } },
      vertexShader: `${HEAD}in vec3 position; in vec2 uv; uniform mat4 modelViewMatrix, projectionMatrix; out vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `${HEAD}in vec2 vUv; out vec4 o; uniform float uTravel, uOpen;
void main(){
  float y=vUv.y*2.1; float w=exp(-pow((vUv.x-.5)*7.,2.))+.35*exp(-pow((vUv.x-.5)*2.6,2.));
  float t=uTravel; float p=t*2.9-y; float k=fract(p/2.9)*2.9;
  float lit=smoothstep(.02,.1,k)*smoothstep(2.12,2.0,k);
  // 前五层是楼道里的灯；过了负一层先是黑的，后来变成黄的，而且越来越密
  vec3 c=vec3(.75,.85,.8)*lit*step(t,5.6);
  float q=fract((t*2.9-y)/1.3)*1.3; float deep=smoothstep(.02,.1,q)*smoothstep(1.05,.95,q)*smoothstep(9.,11.,t);
  c+=vec3(1.,.78,.3)*deep; c=mix(c,vec3(1.,.8,.35)*.8,smoothstep(13.5,14.5,t));
  o=vec4(c*w*uOpen,0.);
}`,
    });
    keepMask(this.gap, true);
    const strip = new PropMesher();
    strip.at(0, CAB.doorH / 2, DOOR_Z + 0.03).plane(0.05, CAB.doorH, { color: '#fff' });
    this.add(strip, this.gap);
    this.redraw(0);
  }

  private add(m: PropMesher, mat: RawShaderMaterial): Mesh {
    const g = m.build();
    this.geos.push(g);
    const mesh = new Mesh(g, mat);
    this.group.add(mesh);
    return mesh;
  }

  private redraw(time: number): void {
    const l = this.lift;
    const moving = l.arrow && l.motion > 0.05;
    const phase = moving ? time : 0;
    const key = `${l.display}|${l.arrow}|${Math.floor(phase * 6) % 11}`;
    if (key !== this.ledKey) {
      this.ledKey = key;
      drawLed(this.led, l.display, l.arrow, phase);
    }
    const pk = `${l.lit}|${l.display === '' || l.lit === 'down'}`;
    if (pk !== this.panelKey) {
      this.panelKey = pk;
      drawPanel(this.panel, l.lit, l.display === '' || l.lit === 'down');
    }
  }

  update(time: number): void {
    const l = this.lift;
    const o = l.door;
    const e = o * o * (3 - 2 * o);
    const slide = e * (CAB.doorHalf - 0.02);
    const shake = l.motion > 0 && o === 0 ? Math.sin(time * 61) * 0.0012 * l.motion : 0;
    this.left.position.set(-slide + shake, 0, DOOR_Z);
    this.right.position.set(slide + shake, 0, DOOR_Z);
    const strip = l.motion > 0.05 ? gapLight(l.travel) : 0;
    this.cabU.set(l.lamp, e, strip * 0.5, 1);
    this.gap.uniforms.uTravel!.value = l.travel;
    this.gap.uniforms.uOpen!.value = o < 0.02 && l.motion > 0.03 ? 1 : 0;
    (this.callMat.uniforms.uEmit!.value as Vector3).set(l.arrow ? 2.6 : 0, l.arrow ? 1.3 : 0, l.arrow ? 0.3 : 0);
    this.redraw(time);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.gap.dispose();
  }
}

/** 门缝此刻漏进来多少光，用来照亮轿厢里 */
function gapLight(t: number): number {
  if (t < 5.6) return 0.5 + 0.5 * Math.sin(t * Math.PI * 2 - 1.2);
  if (t < 9) return 0;
  return Math.min(1, (t - 9) / 3);
}

function drawStickers(c: CanvasRenderingContext2D, w: number, h: number): void {
  c.clearRect(0, 0, w, h);
  // 上半：检验合格证
  paper(c, w, h / 2, '#d8d2bd', 3);
  c.strokeStyle = '#6a2f25';
  c.lineWidth = 5;
  c.strokeRect(14, 14, w - 28, h / 2 - 28);
  c.fillStyle = '#5e1f17';
  c.textAlign = 'center';
  c.font = `bold 34px ${SONG}`;
  c.fillText('电梯安全检验合格证', w / 2, 64);
  c.fillStyle = '#2b2a27';
  c.textAlign = 'left';
  c.font = `21px ${SONG}`;
  const rows = ['使用单位　纺织机械厂家属院 3 号楼', '设备编号　K-0317　客梯　6 层 7 站', '维保单位　建新电梯维修队', '上次检验　１９９７年１０月', '下次检验　　　　年　　月'];
  rows.forEach((t, i) => c.fillText(t, 46, 104 + i * 30));
  c.strokeStyle = 'rgba(178,40,30,.75)';
  c.lineWidth = 4;
  c.beginPath();
  c.arc(420, 186, 42, 0, 7);
  c.stroke();
  c.fillStyle = 'rgba(178,40,30,.75)';
  c.font = `bold 34px ${SONG}`;
  c.textAlign = 'center';
  c.fillText('★', 420, 198);
  // 中间一条：刷上去的小广告
  const ad = (x: number, t1: string, t2: string, col: string) => {
    c.fillStyle = col;
    c.font = `bold 30px ${HEI}`;
    c.textAlign = 'left';
    c.fillText(t1, x + 8, 302);
    c.font = `bold 24px ${HEI}`;
    c.fillText(t2, x + 8, 334);
  };
  ad(0, '疏通下水道', '138 0··· ··17', 'rgba(24,36,92,.82)');
  ad(256, '开锁　换锁芯', '夜间照常', 'rgba(150,26,20,.8)');
  // 左下：维保单正面
  const pw = w * 0.42;
  const ph = h * 0.29;
  c.save();
  c.translate(0, h - ph);
  c.beginPath();
  c.rect(0, 0, pw, ph);
  c.clip();
  paper(c, pw, ph, '#e2dcc8', 5);
  c.fillStyle = '#26241f';
  c.textAlign = 'center';
  c.font = `bold 15px ${SONG}`;
  c.fillText('电梯维修保养单', pw / 2, 24);
  c.strokeStyle = '#4b473d';
  c.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    c.strokeRect(14, 34 + i * 14, pw - 28, 14);
    c.fillStyle = '#4b473d';
    c.fillRect(20, 40 + i * 14, 40 + ((i * 37) % 60), 2);
  }
  c.restore();
}
