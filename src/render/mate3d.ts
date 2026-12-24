/**
 * 同伴：一个穿反光背心、戴安全帽的检修工，左手举着摄像机，右手拿着手电。
 *
 * 要让人隔着大半个走廊也不会认错：它顶着天花板、浑身漆黑、没有任何亮的东西；
 * 人矮它一头，有反光条、有颜色的帽子、摄像机上的红灯和手电的光。
 */
import { BufferAttribute, BufferGeometry, Color, DoubleSide, GLSL3, Group, Mesh, Object3D, Quaternion, RawShaderMaterial, Vector3, Vector4 } from 'three';
import { clamp, clamp01, damp, lerp } from '../core/math';
import type { Mate, Stage } from '../sim/stage';
import { LIGHT, NOISE } from './glsl';
import { CREW_COLORS } from './looks';
import { crewDefines, glowMaterial, type Uniforms } from './materials';
import { HEAD } from './pass';

/** kind：光泽、自发光、反光 */
interface Skin {
  color: string;
  gloss?: number;
  emit?: number;
  retro?: number;
}

type Ring = [y: number, rx: number, rz: number, x?: number, z?: number];

const CLOTH: Skin = { color: '#46505a' };
const VEST: Skin = { color: '#b4501f', gloss: 0.09 };
const STRIP: Skin = { color: '#9ea29a', gloss: 0.4, retro: 1 };
const SKIN: Skin = { color: '#a8826a', gloss: 0.2 };
const GLOVE: Skin = { color: '#8d8674' };
const BOOT: Skin = { color: '#2e2a26', gloss: 0.35 };
const BLACK: Skin = { color: '#1d1e20', gloss: 0.55 };

/** 一圈一圈放样出来的身体：法线是平滑的，不是一块块的方盒 */
class Loft {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly kind: number[] = [];
  private readonly idx: number[] = [];

  /** 把一串椭圆连起来。squash：截面是圆还是偏方 */
  tube(rings: Ring[], skin: Skin | ((y: number) => Skin), sides = 14, squash = 2.4, capped = true): this {
    const all: Ring[] = capped ? [[rings[0]![0], 1e-3, 1e-3, rings[0]![3], rings[0]![4]], ...rings, [rings[rings.length - 1]![0], 1e-3, 1e-3, rings[rings.length - 1]![3], rings[rings.length - 1]![4]]] : rings;
    const base = this.pos.length / 3;
    const at = (r: Ring, a: number): [number, number, number] => {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const k = (Math.abs(c) ** squash + Math.abs(s) ** squash) ** (-1 / squash);
      return [(r[3] ?? 0) + c * k * r[1], r[0], (r[4] ?? 0) + s * k * r[2]];
    };
    for (const [n, r] of all.entries()) {
      const lo = all[Math.max(0, n - 1)]!;
      const hi = all[Math.min(all.length - 1, n + 1)]!;
      const look = typeof skin === 'function' ? skin(r[0]) : skin;
      const c = new Color(look.color);
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const p = at(r, a);
        const p1 = at(r, a + 0.05);
        const p0 = at(r, a - 0.05);
        const q1 = at(hi, a);
        const q0 = at(lo, a);
        const t = [p1[0] - p0[0], 0, p1[2] - p0[2]];
        const u = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]];
        const nx = -(t[1]! * u[2]! - t[2]! * u[1]!);
        const ny = -(t[2]! * u[0]! - t[0]! * u[2]!);
        const nz = -(t[0]! * u[1]! - t[1]! * u[0]!);
        const l = Math.hypot(nx, ny, nz) || 1;
        this.pos.push(...p);
        this.nor.push(nx / l, ny / l, nz / l);
        this.uv.push(i / sides, r[0]);
        this.col.push(Math.sqrt(c.r), Math.sqrt(c.g), Math.sqrt(c.b));
        this.kind.push(look.gloss ?? 0.06, look.emit ?? 0, look.retro ?? 0);
      }
    }
    const w = sides + 1;
    for (let n = 0; n + 1 < all.length; n++)
      for (let i = 0; i < sides; i++) {
        const a = base + n * w + i;
        this.idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    return this;
  }

  /** 方盒，中心和半边长 */
  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, skin: Skin): this {
    return this.tube([[y - hy, hx * 0.94, hz * 0.94, x, z], [y - hy * 0.9, hx, hz, x, z], [y + hy * 0.9, hx, hz, x, z], [y + hy, hx * 0.94, hz * 0.94, x, z]], skin, 12, 9);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aKind', new BufferAttribute(new Float32Array(this.kind), 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function skinMaterial(shared: Uniforms, own: Uniforms): RawShaderMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    defines: crewDefines(shared),
    uniforms: { ...shared, ...own },
    vertexShader: `${HEAD}
in vec3 position; in vec3 normal; in vec2 uv; in vec3 color; in vec3 aKind;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vP; out vec3 vN; out vec3 vC; out vec3 vK; out vec3 vL;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vL=position; vN=normalize(mat3(modelMatrix)*normal); vC=color; vK=aKind; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${HEAD}${NOISE}${LIGHT}
in vec3 vP; in vec3 vN; in vec3 vC; in vec3 vK; in vec3 vL; out vec4 o;
uniform vec4 uRoom; // 在轿厢里时：顶灯的位置、亮度
void main(){
  vec3 V=normalize(uCam-vP); vec3 N=normalize(vN);
  // 布的褶子：拿噪声的坡度去推法线
  float cloth=1.-smoothstep(.1,.3,vK.x); vec3 q=vL*vec3(9.,5.5,9.); float h=vnoise(q.xy+q.z,256.)*.7+vnoise(q.zy*2.3+q.x*1.7,256.)*.3;
  vec3 dx=dFdx(vP), dy=dFdy(vP); vec3 r1=cross(dy,N), r2=cross(N,dx); float det=dot(dx,r1); 
  if(abs(det)>1e-9){ vec3 g=sign(det)*(dFdx(h)*r1+dFdy(h)*r2)*.035*cloth; N=normalize(abs(det)*N-g); }
  vec3 alb=vC*vC*(.66+.5*h*cloth+.14*vnoise(vL.xy*60.,4096.)*cloth);
  // 旧：蹭上的灰、洗白的地方、裤脚的泥
  float grime=vnoise(vL.xy*5.+vL.z*4.+31.,256.)*.6+vnoise(vL.zy*13.+7.,256.)*.4; float grey=dot(alb,vec3(.3,.5,.2));
  alb=mix(alb,vec3(grey)*vec3(1.05,1.,.9),.12+.42*smoothstep(.45,.75,grime)); alb*=1.-.45*smoothstep(.55,.3,grime);
  alb=mix(alb,vec3(.10,.085,.06),smoothstep(.55,.02,vP.y)*(.35+.4*grime));
  vec3 E;
  if(uRoom.w>0.){
    vec3 d=uRoom.xyz-vP; float r2l=dot(d,d); vec3 l=d/sqrt(r2l);
    E=vec3(1.,.94,.8)*uRoom.w*(max(dot(N,l),0.)*1.5/(.35+r2l*.55)+.2+.12*N.y);
  } else {
    E=gridLight(vP,N);
    E*=.7+.3*smoothstep(0.,.35,vP.y);
  }
  // 胳膊底下、两腿之间总要暗一点
  E*=.72+.28*smoothstep(-.5,.9,N.y+.4);
  vec3 sp; vec3 fl=flashLight(vP,N,V,vK.x*.8,sp);
  float k=eaterDark(vP);
  vec3 col=alb*(E*k+fl*(.3+.7*k))+sp*(vK.x*.5+.02);
  // 反光条：谁拿手电照，就只朝谁亮
  if(vK.z>.5){ vec3 s2; vec3 back=ownLight(vP,V,V,0.,s2); float bead=.75+.5*vnoise(vL.xy*140.,4096.); col+=back*bead*vec3(1.5,1.6,1.5)*(.35+.65*k)+vec3(.9,1.,.92)*dot(E,vec3(.33))*.12; }
  float rim=pow(1.-max(dot(N,V),0.),3.); col+=E*k*rim*.10*(.4+vK.x);
  col+=vC*vC*vK.y;
  o=vec4(clamp(col,0.,60.),clamp(vK.y*.4,0.,1.));
}`,
  });
}

const HIP = 0.93;
const THIGH = 0.45;
const SHIN = 0.44;
const UPPER = 0.28;
const FORE = 0.25;
const DOWN = new Vector3(0, -1, 0);
const UP = new Vector3(0, 1, 0);

const TMP = new Vector3();
const QT = new Quaternion();

interface Limb {
  a: Object3D;
  b: Object3D;
}

/** 一个人 */
class Figure {
  readonly root = new Group();
  private readonly mat: RawShaderMaterial;
  private readonly glow: RawShaderMaterial;
  private readonly tally: RawShaderMaterial;
  private readonly geos: BufferGeometry[] = [];
  private readonly spine = new Group();
  private readonly skull = new Group();
  private readonly legs: [Limb, Limb];
  private readonly arms: { s: Vector3; a: Object3D; b: Object3D; hand: Object3D }[];
  private readonly torch: Object3D;
  private readonly flare: Mesh;
  private readonly dot: Mesh;
  private readonly room = new Vector4();
  private walk = 0;
  private lastStride = 0;
  private lean = 0;
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly aim = new Vector3();

  constructor(shared: Uniforms, slot: number, quad: BufferGeometry) {
    const tint: Skin = { color: CREW_COLORS[slot]!.helmet, gloss: 0.45 };
    this.mat = skinMaterial(shared, { uRoom: { value: this.room } });
    const part = (l: Loft, parent: Object3D, y = 0, x = 0, z = 0): Object3D => {
      const g = l.build();
      this.geos.push(g);
      const o = new Group();
      const m = new Mesh(g, this.mat);
      o.add(m);
      o.position.set(x, y, z);
      parent.add(o);
      return o;
    };
    this.root.add(this.spine);

    // —— 躯干：工作服、背心、两道反光条 ——
    const torso = new Loft()
      .tube([[-0.1, 0.1, 0.09], [-0.04, 0.152, 0.118], [0.04, 0.168, 0.124], [0.12, 0.166, 0.12]], CLOTH, 18)
      .tube([[0.09, 0.178, 0.132], [0.11, 0.184, 0.137], [0.2, 0.182, 0.134], [0.3, 0.192, 0.137], [0.42, 0.212, 0.142], [0.5, 0.205, 0.132], [0.555, 0.15, 0.108], [0.58, 0.09, 0.085]], VEST, 20)
      .tube([[0.185, 0.187, 0.139], [0.19, 0.19, 0.142], [0.232, 0.191, 0.142], [0.237, 0.188, 0.139]], STRIP, 20, 2.4, false)
      .tube([[0.335, 0.2, 0.143], [0.34, 0.203, 0.146], [0.382, 0.21, 0.148], [0.387, 0.208, 0.145]], STRIP, 20, 2.4, false)
      // 领子和脖子
      .tube([[0.55, 0.085, 0.085], [0.6, 0.072, 0.074, 0, 0.004], [0.625, 0.066, 0.068, 0, 0.004]], CLOTH, 14, 2)
      .tube([[0.58, 0.052, 0.055], [0.68, 0.05, 0.054, 0, -0.008]], SKIN, 12, 2)
      // 腰带、工具包、对讲机
      .tube([[0.05, 0.178, 0.132], [0.055, 0.182, 0.136], [0.092, 0.182, 0.136], [0.097, 0.178, 0.132]], BLACK, 18, 2.4, false)
      .box(0.2, 0.0, 0.03, 0.045, 0.085, 0.075, { color: '#6a5535', gloss: 0.1 })
      .box(-0.185, 0.03, 0.05, 0.022, 0.055, 0.03, BLACK);
    // 背后的反光 X 改成两条竖带，远处看是个“井”字
    for (const x of [-0.095, 0.095]) torso.box(x, 0.33, 0.139, 0.02, 0.17, 0.004, STRIP);
    for (const x of [-0.1, 0.1]) torso.box(x, 0.33, -0.142, 0.02, 0.17, 0.004, STRIP);
    part(torso, this.spine);

    // —— 头：安全帽、摄像机挡着半张脸 ——
    this.skull.position.set(0, 0.68, -0.012);
    this.spine.add(this.skull);
    const head = new Loft()
      .tube([[-0.03, 0.04, 0.05, 0, -0.02], [0.0, 0.058, 0.075, 0, -0.012], [0.05, 0.07, 0.088, 0, -0.004], [0.1, 0.075, 0.095], [0.15, 0.074, 0.094], [0.19, 0.06, 0.078]], SKIN, 16, 2)
      .tube([[0.02, 0.071, 0.05, 0, 0.045], [0.1, 0.079, 0.056, 0, 0.045], [0.15, 0.078, 0.056, 0, 0.045]], { color: '#1b1714' }, 14, 2)
      // 帽壳、帽檐、帽顶的筋
      .tube([[0.118, 0.108, 0.128], [0.126, 0.112, 0.133], [0.15, 0.108, 0.128], [0.19, 0.098, 0.117], [0.225, 0.077, 0.094], [0.246, 0.046, 0.058], [0.253, 0.012, 0.014]], tint, 20, 2)
      .tube([[0.114, 0.1, 0.05, 0, -0.118], [0.12, 0.104, 0.056, 0, -0.121], [0.127, 0.1, 0.05, 0, -0.118]], tint, 18, 2)
      .tube([[0.15, 0.014, 0.13], [0.2, 0.014, 0.118], [0.236, 0.014, 0.09], [0.262, 0.012, 0.045]], tint, 12, 4)
      .tube([[0.14, 0.1102, 0.1306], [0.156, 0.1084, 0.1284]], STRIP, 20, 2, false)
      // 摄像机：机身、镜头、取景器
      .box(-0.105, 0.075, -0.125, 0.034, 0.05, 0.105, BLACK)
      .box(-0.07, 0.085, -0.05, 0.03, 0.02, 0.04, BLACK);
    const lens = new Loft().tube([[0, 0.032, 0.032], [0.05, 0.034, 0.034], [0.055, 0.026, 0.026]], { color: '#0b0d12', gloss: 0.95 }, 14, 2);
    part(head, this.skull);
    const lo = part(lens, this.skull, 0.075, -0.105, -0.225);
    lo.rotation.x = -Math.PI / 2;

    // —— 胳膊：肩膀跟着躯干走，肘由手要去的地方反算 ——
    this.arms = [1, -1].map((side) => ({
      s: new Vector3(side * 0.222, 0.485, 0),
      a: part(new Loft().tube([[0.045, 0.03, 0.03], [0.02, 0.058, 0.06], [-0.04, 0.062, 0.064], [-0.16, 0.052, 0.054], [-UPPER - 0.01, 0.043, 0.045]], CLOTH, 12, 2), this.root),
      b: part(
        new Loft()
          .tube([[0.03, 0.03, 0.03], [0.01, 0.046, 0.046], [-0.12, 0.044, 0.044], [-FORE + 0.02, 0.036, 0.036]], CLOTH, 12, 2)
          .tube([[-0.13, 0.0455, 0.0455], [-0.135, 0.0475, 0.0475], [-0.165, 0.0455, 0.0455], [-0.17, 0.044, 0.044]], { ...tint, gloss: 0.12 }, 12, 2, false),
        this.root,
      ),
      hand: part(new Loft().tube([[0.045, 0.03, 0.03], [0.01, 0.038, 0.044], [-0.045, 0.04, 0.05], [-0.075, 0.024, 0.034]], GLOVE, 12, 2.6), this.root),
    }));
    this.torch = part(new Loft().tube([[-0.16, 0.017, 0.017], [-0.15, 0.021, 0.021], [0.06, 0.021, 0.021], [0.09, 0.034, 0.034], [0.15, 0.037, 0.037], [0.155, 0.03, 0.03]], { color: '#5b5f63', gloss: 0.6 }, 14, 2), this.root);

    // —— 腿 ——
    const leg = (side: 1 | -1): Limb => {
      const a = part(new Loft().tube([[0.03, 0.07, 0.08], [-0.02, 0.086, 0.094], [-0.2, 0.078, 0.084], [-0.4, 0.06, 0.064], [-THIGH - 0.02, 0.05, 0.054]], CLOTH, 14, 2.2), this.root, HIP, side * 0.088, 0);
      const b = part(
        new Loft()
          .tube([[0.03, 0.046, 0.05], [0, 0.06, 0.063], [-0.16, 0.06, 0.066], [-0.34, 0.053, 0.058], [-0.375, 0.05, 0.055]], CLOTH, 14, 2.2)
          .tube([[-0.2, 0.0625, 0.0685], [-0.205, 0.064, 0.07], [-0.245, 0.0625, 0.068], [-0.25, 0.061, 0.0665]], STRIP, 14, 2.2, false)
          .tube([[-0.33, 0.05, 0.055, 0, 0.0], [-0.38, 0.052, 0.075, 0, -0.022], [-0.42, 0.053, 0.128, 0, -0.058], [-SHIN - 0.02, 0.054, 0.134, 0, -0.06]], BOOT, 14, 3),
        a,
        -THIGH,
      );
      return { a, b };
    };
    this.legs = [leg(-1), leg(1)];

    // —— 手电的光头和摄像机的红灯：朝着你的时候最亮 ——
    this.glow = glowMaterial();
    this.tally = glowMaterial();
    (this.tally.uniforms.uColor!.value as Vector3).set(5, 0.35, 0.18);
    this.flare = new Mesh(quad, this.glow);
    this.dot = new Mesh(quad, this.tally);
    this.flare.renderOrder = this.dot.renderOrder = 6;
    this.dot.scale.setScalar(0.11);
    this.root.visible = this.flare.visible = this.dot.visible = false;
  }

  get extras(): Object3D[] {
    return [this.flare, this.dot];
  }

  hide(): void {
    this.root.visible = this.flare.visible = this.dot.visible = false;
  }

  update(m: Mate, sim: Stage, cam: Vector3, torch: { pos: Vector4; dir: Vector4 } | null, lit: number, dt: number, time: number): void {
    const on = !m.down;
    this.root.visible = on;
    this.dot.visible = on;
    if (!on) {
      this.flare.visible = false;
      return;
    }
    // 脚步：直接用走过的路程，不会在地上打滑
    let ds = m.stride - this.lastStride;
    if (Math.abs(ds) > 8) ds = 0;
    this.lastStride = m.stride;
    this.walk = damp(this.walk, clamp01(m.speed / 1.6), 9, dt);
    const run = clamp01((m.speed - 2.6) / 2);
    this.lean = damp(this.lean, run * 0.2 + this.walk * 0.03, 6, dt);
    const c = m.crouch;
    const ph = m.stride * Math.PI;
    const swing = (0.42 + 0.34 * run) * this.walk * (1 - 0.35 * c);

    this.root.position.set(m.x, 0, m.z);
    this.root.rotation.y = m.yaw;
    // 蹲：胯往下，膝盖打开，人往前探
    const drop = 0.5 * c;
    const bob = Math.abs(Math.cos(ph)) * 0.035 * this.walk;
    const hip = HIP - drop - bob - 0.03 * run;
    const bend = Math.acos(clamp((THIGH ** 2 + SHIN ** 2 - Math.min(0.888, hip) ** 2) / (2 * THIGH * SHIN), -1, 1));
    const knee = Math.PI - bend;
    for (const [i, l] of this.legs.entries()) {
      const s = i ? 1 : -1;
      const f = Math.sin(ph) * s * swing;
      // 往前迈的那条腿抬膝，后面那条蹬直
      const lift = Math.max(0, Math.cos(ph) * s) * (0.5 + 0.75 * run) * this.walk;
      l.a.position.y = hip;
      l.a.rotation.set(f + knee * 0.5 + lift * 0.62 + c * 0.1 * s, 0, s * -0.02);
      l.b.rotation.x = -(knee + lift * 1.15);
    }
    const breath = Math.sin(time * 1.7 + m.slot * 2) * 0.004;
    this.spine.position.set(0, hip + 0.02 + breath, 0);
    this.spine.rotation.set(-(this.lean + 0.46 * c), Math.sin(ph) * -0.09 * this.walk, Math.sin(ph) * 0.025 * this.walk);
    // 头朝着他在看的地方
    this.skull.rotation.set(clamp(m.pitch * 0.85, -0.8, 0.7) + this.lean + 0.46 * c, Math.sin(ph) * 0.06 * this.walk, 0);

    // 右手：手电亮着就端起来跟着视线，没开就垂在身侧。左手一直举着摄像机，跑起来也不放
    this.spine.updateMatrix();
    this.skull.updateMatrix();
    const cp = Math.cos(m.pitch);
    const sway = Math.sin(ph) * (0.16 + 0.12 * run) * this.walk;
    const aim = this.aim.set(0, lerp(-0.95, Math.sin(m.pitch), lit), lerp(-0.3, -cp, lit)).normalize();
    this.v.set(0.24, 1.3 - 0.62 * c, -0.02).addScaledVector(aim, 0.27);
    this.w.set(0.29, Math.max(0.36, hip - 0.12), sway - 0.04);
    this.reach(0, this.w.lerp(this.v, lit), aim, this.v.set(0.5, -1, 0.55));
    this.torch.position.copy(this.w);
    this.torch.quaternion.setFromUnitVectors(UP, aim);
    this.v.set(-0.108, 0.035, -0.135).applyMatrix4(this.skull.matrix).applyMatrix4(this.spine.matrix);
    this.reach(1, this.v, UP, this.w.set(-0.75, -1, 0.1));

    const cab = sim.arrival.inside(m.x, m.z) ? sim.arrival : sim.exit.inside(m.x, m.z) ? sim.exit : null;
    if (cab) {
      const p = cab.frame.world(0, 1.08);
      this.room.set(p.x, 2.3, p.z, Math.max(0.02, cab.lamp));
    } else this.room.w = 0;

    // 红灯
    const { v, w } = this;
    this.root.updateMatrixWorld(true);
    v.set(-0.105, 0.118, -0.235).applyMatrix4(this.skull.matrixWorld);
    this.billboard(this.dot, v, cam);
    w.set(-Math.sin(m.yaw), 0, -Math.cos(m.yaw));
    const facing = clamp01((w.x * (cam.x - v.x) + w.z * (cam.z - v.z)) / (Math.hypot(cam.x - v.x, cam.z - v.z) || 1) + 0.25);
    const far = v.distanceTo(cam);
    this.dot.scale.setScalar(0.07 + 0.011 * Math.min(16, far));
    (this.tally.uniforms.uColor!.value as Vector3).set(5, 0.35, 0.18).multiplyScalar((0.12 + 0.88 * facing) * (Math.sin(time * 5) > -0.6 ? 1 : 0.35));

    // 手电的光头
    this.flare.visible = !!torch && lit > 0.02;
    if (torch) {
      v.set(torch.pos.x, torch.pos.y, torch.pos.z);
      const d = w.copy(cam).sub(v);
      const l = d.length() || 1;
      const a = clamp01((d.x * torch.dir.x + d.y * torch.dir.y + d.z * torch.dir.z) / l);
      const g = 0.25 + 1.2 * a ** 3 + 13 * a ** 40;
      v.addScaledVector(w.set(torch.dir.x, torch.dir.y, torch.dir.z), 0.05);
      this.billboard(this.flare, v, cam);
      this.flare.scale.setScalar(0.2 + 0.5 * a ** 6 + 0.035 * Math.min(18, l) * a ** 12);
      (this.glow.uniforms.uColor!.value as Vector3).set(4.6, 3.9, 2.7).multiplyScalar(lit * g);
    }
  }

  /** 两节胳膊够到 to；pole 是肘往哪边撑，grip 是握着的东西朝哪儿 */
  private reach(i: 0 | 1, to: Vector3, grip: Vector3, pole: Vector3): void {
    const { a, b, hand, s } = this.arms[i]!;
    const from = a.position.copy(s).applyMatrix4(this.spine.matrix);
    const dir = b.position.copy(to).sub(from);
    const d = Math.min(dir.length(), UPPER + FORE - 0.005);
    dir.normalize();
    const along = (UPPER ** 2 - FORE ** 2 + d * d) / (2 * d);
    const side = Math.sqrt(Math.max(0, UPPER ** 2 - along ** 2));
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const x = from.x + dir.x * along + pole.x * side;
    const y = from.y + dir.y * along + pole.y * side;
    const z = from.z + dir.z * along + pole.z * side;
    TMP.set(x - from.x, y - from.y, z - from.z).normalize();
    a.quaternion.setFromUnitVectors(DOWN, TMP);
    b.position.set(x, y, z);
    TMP.copy(to).sub(b.position).normalize();
    b.quaternion.setFromUnitVectors(DOWN, TMP);
    hand.position.copy(b.position).addScaledVector(TMP, FORE);
    // 手掌顺着握的东西转一点
    hand.quaternion.setFromUnitVectors(DOWN, TMP).slerp(QT.setFromUnitVectors(UP, grip), 0.35);
  }

  private billboard(o: Mesh, at: Vector3, cam: Vector3): void {
    o.position.copy(at);
    o.lookAt(cam);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of [this.mat, this.glow, this.tally]) m.dispose();
  }
}

export class Crew3D {
  readonly group = new Group();
  private readonly all: Figure[];
  private readonly quad = new BufferGeometry();

  constructor(
    private readonly shared: Uniforms,
    readonly slots = CREW_COLORS.length,
  ) {
    this.quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    this.quad.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    this.quad.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.all = CREW_COLORS.map((_, i) => new Figure(shared, i, this.quad));
    for (const f of this.all) this.group.add(f.root, ...f.extras);
  }

  /** 编译着色器时要让它们都露个面 */
  show(on: boolean): void {
    for (const f of this.all) for (const o of [f.root, ...f.extras]) o.visible = on;
  }

  update(sim: Stage, mates: readonly Mate[], cam: Vector3, level: readonly number[], dt: number, time: number): void {
    const n = this.shared.uMateN!.value as number;
    const of = this.shared.uMateOf!.value as number[];
    const pos = this.shared.uMatePos!.value as Vector4[];
    const dir = this.shared.uMateDir!.value as Vector4[];
    for (const [slot, f] of this.all.entries()) {
      const m = mates.find((k) => k.slot === slot);
      if (!m) {
        f.hide();
        continue;
      }
      let row = -1;
      for (let i = 0; i < n; i++) if (of[i] === slot) row = i;
      f.update(m, sim, cam, row >= 0 ? { pos: pos[row]!, dir: dir[row]! } : null, level[slot]!, dt, time);
    }
  }

  dispose(): void {
    for (const f of this.all) f.dispose();
    this.quad.dispose();
  }
}
