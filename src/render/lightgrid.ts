/**
 * 灯光格：整层几百盏灯，每一盏都能单独亮、灭、闪，而且会被墙挡住。
 *
 * 做法：进关时在 GPU 上给每盏灯算一小块“它能照到哪儿、照多亮”，存进图集。
 * 之后每帧只是把附近的灯按当前亮度叠加到一张低分辨率的平面图上，
 * 再在这张图上扩散几次得到反弹光。世界材质从这张图里取光，和灯的数量无关。
 */
import {
  AddEquation,
  BufferAttribute,
  Camera,
  ClampToEdgeWrapping,
  CustomBlending,
  DataTexture,
  DynamicDrawUsage,
  GLSL3,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  OneFactor,
  RGBAFormat,
  RawShaderMaterial,
  RedFormat,
  Scene,
  UnsignedByteType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type Frustum,
  type WebGLRenderer,
} from 'three';
import { Sphere, Vector3 } from 'three';
import { CELL, ROOM_H, SUB } from '../sim/grid';
import type { LevelPlan } from '../sim/level';
import { HEAD, Pass } from './pass';

const REACH = 7; // 一盏灯影响 7×7 格
const LAYERS = 4;

const camera = new Camera();

export class LightGrid {
  readonly direct: WebGLRenderTarget;
  readonly flow: DataTexture;
  readonly ao: DataTexture;
  readonly dim: Vector4;
  private readonly atlas: WebGLRenderTarget;
  private readonly occ: DataTexture;
  private bounceA: WebGLRenderTarget;
  private bounceB: WebGLRenderTarget;
  private readonly spread: Pass;
  private readonly gw: number;
  private readonly gh: number;
  private readonly lampScene = new Scene();
  private readonly lampGeo: InstancedBufferGeometry;
  private readonly dst: InstancedBufferAttribute;
  private readonly src: InstancedBufferAttribute;
  private readonly staticDst: Float32Array;
  private readonly staticSrc: Float32Array;
  private baked = 0;
  private readonly bakeScene = new Scene();
  private readonly bakeGeo: InstancedBufferGeometry;
  private readonly sphere = new Sphere(new Vector3(), 9.5);
  readonly spot = new Vector4(0, 0, 0, 0);
  readonly spot2 = new Vector4(0, 0, 0, 0);
  /** 同伴的手电打在哪儿 */
  readonly spots = [new Vector4(), new Vector4(), new Vector4()];

  /** tpc：每格几个光照点。4 是 0.75 米一个，6 是半米一个，影子更清楚 */
  constructor(
    private readonly plan: LevelPlan,
    private readonly tpc: number,
    crew = false,
  ) {
    const { grid, lamps, occ } = plan;
    const TPC = tpc;
    const K = REACH * TPC;
    const ATLAS_COLS = Math.floor(4096 / (K * LAYERS));
    this.gw = grid.w * TPC;
    this.gh = grid.h * TPC;
    this.dim = new Vector4(this.gw, this.gh, CELL / TPC, LAYERS);

    this.occ = tex(occ.data, occ.w, occ.h, RedFormat, NearestFilter);
    this.ao = tex(softWalls(occ.data, occ.w, occ.h), occ.w, occ.h, RedFormat, LinearFilter);
    this.flow = tex(flowMap(occ.data, occ.w, this.gw, this.gh, TPC), this.gw, this.gh, RGBAFormat, NearestFilter);

    const rows = Math.ceil(lamps.length / ATLAS_COLS);
    this.atlas = new WebGLRenderTarget(ATLAS_COLS * K * LAYERS, rows * K, { type: UnsignedByteType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
    const half = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping } as const;
    this.direct = new WebGLRenderTarget(this.gw * LAYERS, this.gh, half);
    this.bounceA = new WebGLRenderTarget(this.gw, this.gh, half);
    this.bounceB = new WebGLRenderTarget(this.gw, this.gh, half);

    // —— 烘焙：每盏灯一条四连块 ——
    const n = lamps.length;
    this.bakeGeo = quad(1);
    const lampPos = new Float32Array(n * 4);
    const tile = new Float32Array(n * 2);
    this.staticDst = new Float32Array(n * 4);
    this.staticSrc = new Float32Array(n * 3);
    lamps.forEach((l, i) => {
      const cx = grid.cx(l.cell);
      const cy = grid.cy(l.cell);
      const ox = (cx - (REACH - 1) / 2) * TPC; // 这一块左上角落在光照图的哪儿
      const oy = (cy - (REACH - 1) / 2) * TPC;
      lampPos.set([l.x, l.z, l.alongX ? 1 : 0, 0], i * 4);
      const tx = (i % ATLAS_COLS) * K * LAYERS;
      const ty = Math.floor(i / ATLAS_COLS) * K;
      tile.set([tx, ty], i * 2);
      const x0 = Math.max(0, ox);
      const y0 = Math.max(0, oy);
      const x1 = Math.min(this.gw, ox + K);
      const y1 = Math.min(this.gh, oy + K);
      this.staticDst.set([x0, y0, x1, y1], i * 4);
      this.staticSrc.set([tx + x0 - ox, ty + y0 - oy, 0], i * 3);
    });
    this.bakeGeo.setAttribute('aLamp', new InstancedBufferAttribute(lampPos, 4));
    this.bakeGeo.setAttribute('aTile', new InstancedBufferAttribute(tile, 2));
    const bakeMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      uniforms: { uOcc: { value: this.occ }, uAtlas: { value: new Vector2(this.atlas.width, this.atlas.height) } },
      vertexShader: `${HEAD}
in vec3 position; in vec4 aLamp; in vec2 aTile; uniform vec2 uAtlas; out vec2 vT; flat out vec4 vLamp;
void main(){ vT=position.xy*vec2(${K * LAYERS}.,${K}.); vLamp=aLamp; gl_Position=vec4((aTile+vT)/uAtlas*2.-1.,0.,1.); }`,
      fragmentShader: `${HEAD}
in vec2 vT; flat in vec4 vLamp; uniform sampler2D uOcc; out vec4 o;
const float S=${(CELL / SUB).toFixed(4)}; const float H=${ROOM_H.toFixed(2)};
bool blocked(vec2 a, vec2 b){
  vec2 d=b-a; float len=length(d); int n=int(ceil(len/(S*.8)));
  for(int i=1;i<n;i++){ vec2 p=a+d*(float(i)/float(n)); if(texelFetch(uOcc,ivec2(floor(p/S)),0).r>.5) return true; }
  return false;
}
void main(){
  float layer=floor(vT.x/${K}.); vec2 t=vec2(mod(vT.x,${K}.),vT.y);
  vec2 base=(floor(vLamp.xy/${CELL}.)-${(REACH - 1) / 2}.)*${CELL}.;
  vec2 P=base+floor(t)*${CELL / TPC}+${CELL / TPC / 2};
  if(P.x<0.||P.y<0.){ o=vec4(0.); return; }
  float y=layer<.5?0.:layer<1.5?.15:layer<2.5?1.35:2.55;
  // 站在墙里的采样点往外挪不了，直接当黑
  float eF=0., L0=0.; vec2 L1=vec2(0.);
  for(int i=0;i<3;i++){
    vec2 a=(float(i)-1.)*.42*(vLamp.z>.5?vec2(1.,0.):vec2(0.,1.));
    vec2 q=vLamp.xy+a;
    if(blocked(q,P)) continue;
    vec2 d=q-P; float h=max(H-y,.12); float r2=dot(d,d); float D2=r2+h*h; float D=sqrt(D2); float r=sqrt(r2);
    float cosL=h/D; float beam=mix(.35,1.,cosL);
    eF+=beam*cosL*cosL/D2;
    float w=beam*cosL*(r/D)/D2; L0+=w; L1+=w*d/max(r,1e-3);
  }
  // 光斑的边缘收到零，免得露出方块
  vec2 e=abs(P-(base+${(REACH * CELL) / 2}))/${(REACH * CELL) / 2}; float fade=1.-smoothstep(.72,1.,max(e.x,e.y)*.55+length(e)*.45);
  float k=H*H/3.*fade;
  if(layer<.5) o=vec4(sqrt(eF*k),0.,0.,1.);
  else { float a=L0*k; o=vec4(L0>0.?L1/L0*.5+.5:vec2(.5),0.,sqrt(min(a,1.))); }
}`,
    });
    const bake = new Mesh(this.bakeGeo, bakeMat);
    bake.frustumCulled = false;
    this.bakeScene.add(bake);

    // —— 每帧叠加 ——
    this.lampGeo = quad(LAYERS);
    this.dst = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    this.src = new InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    this.lampGeo.setAttribute('aDst', this.dst);
    this.lampGeo.setAttribute('aSrc', this.src);
    const addMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneFactor,
      uniforms: { uAtlas: { value: this.atlas.texture }, uSize: { value: new Vector2(this.gw * LAYERS, this.gh) } },
      vertexShader: `${HEAD}
in vec3 position; in vec4 aDst; in vec3 aSrc; uniform vec2 uSize; out vec2 vS; flat out float vL; flat out float vI;
void main(){
  vec2 sz=aDst.zw-aDst.xy; vec2 p=aDst.xy+position.xy*sz;
  vS=aSrc.xy+position.xy*sz+vec2(position.z*${K}.,0.); vL=position.z; vI=aSrc.z;
  p.x+=position.z*${this.gw}.; gl_Position=vec4(p/uSize*2.-1.,0.,1.);
}`,
      fragmentShader: `${HEAD}
in vec2 vS; flat in float vL; flat in float vI; uniform sampler2D uAtlas; out vec4 o;
void main(){
  vec4 t=texelFetch(uAtlas,ivec2(vS),0);
  if(vL<.5) o=vec4(t.r*t.r*vI,0.,0.,0.);
  else { float a=t.a*t.a*vI; o=vec4((t.xy*2.-1.)*a,0.,a); }
}`,
    });
    const add = new Mesh(this.lampGeo, addMat);
    add.frustumCulled = false;
    this.lampScene.add(add);

    // —— 反弹光扩散 ——
    this.spread = new Pass(
      /* glsl */ `
uniform sampler2D uPrev; uniform sampler2D uDirect; uniform sampler2D uFlow; uniform vec4 uGridDim; uniform vec4 uSpot; uniform vec4 uSpot2; uniform vec4 uDark; uniform float uLeak; out vec4 o;
#ifdef CREW
uniform vec4 uSpots[3];
#endif
void main(){
  ivec2 c=ivec2(gl_FragCoord.xy); vec4 f=texelFetch(uFlow,c,0);
  float b=texelFetch(uPrev,c,0).r;
  ivec2 m=ivec2(uGridDim.xy)-1;
  float e=texelFetch(uPrev,min(c+ivec2(1,0),m),0).r, w=texelFetch(uPrev,max(c-ivec2(1,0),ivec2(0)),0).r;
  float s=texelFetch(uPrev,min(c+ivec2(0,1),m),0).r, n=texelFetch(uPrev,max(c-ivec2(0,1),ivec2(0)),0).r;
  // 被墙挡住的方向弹回来一部分
  vec4 q=mix(vec4(b*.62),vec4(e,w,s,n),f);
  float avg=dot(q,vec4(.25));
  float src=texelFetch(uDirect,c,0).r*.45+texelFetch(uDirect,c+ivec2(int(uGridDim.x)*2,0),0).a*.55;
  vec2 P=(vec2(c)+.5)*uGridDim.z;
  vec2 d=P-uSpot.xy; src+=uSpot.w*exp(-dot(d,d)/(uSpot.z*uSpot.z));
  d=P-uSpot2.xy; src+=uSpot2.w*exp(-dot(d,d)/(uSpot2.z*uSpot2.z));
#ifdef CREW
  for(int i=0;i<3;i++){ d=P-uSpots[i].xy; if(uSpots[i].w>0.) src+=uSpots[i].w*exp(-dot(d,d)/(uSpots[i].z*uSpots[i].z)); }
#endif
  float v=mix(avg,src,uLeak);
  d=P-uDark.xy; v*=1.-uDark.w*.6*exp(-dot(d,d)/max(uDark.z*uDark.z*.4,.01));
  o=vec4(v,0.,0.,1.);
}`,
      {
        uPrev: { value: null },
        uDirect: { value: this.direct.texture },
        uFlow: { value: this.flow },
        uGridDim: { value: this.dim },
        uSpot: { value: this.spot },
        uSpot2: { value: this.spot2 },
        ...(crew ? { uSpots: { value: this.spots } } : {}),
        uDark: { value: new Vector4() },
        uLeak: { value: 0.035 * (4 / TPC) ** 2 },
      },
      crew ? { CREW: 1 } : {},
    );
  }

  get bounce() {
    return this.bounceA.texture;
  }

  /** 烘焙一批灯，返回进度 0..1。分帧做，手机上不会卡死 */
  bake(r: WebGLRenderer, count: number): number {
    const n = this.plan.lamps.length;
    if (this.baked >= n) return 1;
    const c = Math.min(count, n - this.baked);
    const prev = r.autoClear;
    r.autoClear = false;
    const lamp = this.bakeGeo.getAttribute('aLamp') as InstancedBufferAttribute;
    const tile = this.bakeGeo.getAttribute('aTile') as InstancedBufferAttribute;
    // three 没有实例起始偏移，挪一下数据最省事
    if (this.baked > 0) {
      lamp.array.copyWithin(0, this.lastCount * 4);
      tile.array.copyWithin(0, this.lastCount * 2);
      lamp.needsUpdate = tile.needsUpdate = true;
    }
    this.lastCount = c;
    this.bakeGeo.instanceCount = c;
    r.setRenderTarget(this.atlas);
    r.render(this.bakeScene, camera);
    r.autoClear = prev;
    this.baked += c;
    return this.baked / n;
  }
  private lastCount = 0;

  /** 每帧：把视野里的灯叠进来，再扩散几次 */
  update(r: WebGLRenderer, levels: Float32Array, frustum: Frustum, dark: Vector4, steps: number): void {
    const { lamps } = this.plan;
    const d = this.dst.array as Float32Array;
    const s = this.src.array as Float32Array;
    let n = 0;
    for (let i = 0; i < lamps.length; i++) {
      const v = levels[i]!;
      if (v < 0.004) continue;
      const l = lamps[i]!;
      this.sphere.center.set(l.x, 1.3, l.z);
      if (!frustum.intersectsSphere(this.sphere)) continue;
      const a = i * 4;
      const b = i * 3;
      const q = n * 4;
      const w = n * 3;
      d[q] = this.staticDst[a]!;
      d[q + 1] = this.staticDst[a + 1]!;
      d[q + 2] = this.staticDst[a + 2]!;
      d[q + 3] = this.staticDst[a + 3]!;
      s[w] = this.staticSrc[b]!;
      s[w + 1] = this.staticSrc[b + 1]!;
      s[w + 2] = v;
      n++;
    }
    this.lampGeo.instanceCount = n;
    this.dst.clearUpdateRanges();
    this.src.clearUpdateRanges();
    this.dst.addUpdateRange(0, n * 4);
    this.src.addUpdateRange(0, n * 3);
    this.dst.needsUpdate = this.src.needsUpdate = true;
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.direct);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    if (n > 0) r.render(this.lampScene, camera);
    (this.spread.uniforms.uDark!.value as Vector4).copy(dark);
    for (let i = 0, k = Math.round(steps * (this.tpc / 4) ** 2); i < k; i++) {
      this.spread.uniforms.uPrev!.value = this.bounceA.texture;
      this.spread.render(r, this.bounceB);
      const t = this.bounceA;
      this.bounceA = this.bounceB;
      this.bounceB = t;
    }
    r.autoClear = auto;
  }

  dispose(): void {
    for (const t of [this.atlas, this.direct, this.bounceA, this.bounceB]) t.dispose();
    for (const t of [this.occ, this.ao, this.flow]) t.dispose();
    this.bakeGeo.dispose();
    this.lampGeo.dispose();
    this.spread.dispose();
  }
}

function tex(data: Uint8Array, w: number, h: number, format: typeof RedFormat | typeof RGBAFormat, filter: typeof NearestFilter | typeof LinearFilter): DataTexture {
  const src = format === RedFormat ? data.map((v) => (v === 1 ? 255 : v)) : data;
  const t = new DataTexture(src, w, h, format, UnsignedByteType);
  t.minFilter = t.magFilter = filter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** 若干个单位方块，z 里放层号 */
function quad(layers: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  const p: number[] = [];
  const idx: number[] = [];
  for (let l = 0; l < layers; l++) {
    p.push(0, 0, l, 1, 0, l, 1, 1, l, 0, 1, l);
    const b = l * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex(idx);
  return g;
}

/** 墙的柔化图，用来压暗墙根 */
function softWalls(occ: Uint8Array, w: number, h: number): Uint8Array {
  let a = Float32Array.from(occ);
  const blur = (src: Float32Array, dx: number, dy: number, r: number): Float32Array => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const nx = Math.min(w - 1, Math.max(0, x + dx * k));
          const ny = Math.min(h - 1, Math.max(0, y + dy * k));
          s += src[ny * w + nx]!;
        }
        out[y * w + x] = s / (r * 2 + 1);
      }
    return out;
  };
  a = blur(blur(a, 1, 0, 2), 0, 1, 2) as Float32Array<ArrayBuffer>;
  a = blur(blur(a, 1, 0, 1), 0, 1, 1) as Float32Array<ArrayBuffer>;
  // 避开 1，tex() 会把 1 当成实心
  return Uint8Array.from(a, (v) => Math.max(2, Math.round(v * 255)));
}

/** 相邻两个光照点之间有多通透：东西南北 */
function flowMap(occ: Uint8Array, ow: number, gw: number, gh: number, TPC: number): Uint8Array {
  const out = new Uint8Array(gw * gh * 4);
  const s = SUB / TPC;
  const solid = (fx: number, fy: number) => occ[Math.floor(fy) * ow + Math.floor(fx)] === 1;
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const cx = (x + 0.5) * s;
      const cy = (y + 0.5) * s;
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const;
      dirs.forEach(([dx, dy], d) => {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) return;
        let open = 0;
        for (let k = 0; k < 4; k++) {
          const o = ((k + 0.5) / 4 - 0.5) * s;
          let ok = true;
          for (let t = 0; t <= s && ok; t += 0.5) if (solid(cx + dx * t + Math.abs(dy) * o, cy + dy * t + Math.abs(dx) * o)) ok = false;
          if (ok) open++;
        }
        out[(y * gw + x) * 4 + d] = Math.round((open / 4) * 255);
      });
    }
  return out;
}
