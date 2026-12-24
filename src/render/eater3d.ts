/**
 * “灭灯的”的样子。它不是一个模型，是灯照不亮的一块地方，中间勉强有个人形。
 * 每动一次换一个姿势，像抽掉了中间的帧。
 *
 * 要换成 GLB：把文件放进 public/models/，在 src/render/looks.ts 里填上路径即可。
 */
import { Box3, Color, DoubleSide, GLSL3, Group, Mesh, MeshBasicMaterial, PlaneGeometry, RawShaderMaterial, Vector3, type Camera, type Object3D } from 'three';
import { NOISE, LIGHT } from './glsl';
import { LOOKS } from './looks';
import { crewDefines, keepMask, type Uniforms } from './materials';
import { HEAD } from './pass';

export interface EaterPose {
  visible: boolean;
  x: number;
  z: number;
  steps: number;
  /** 0..1，刚落脚的那一下 */
  jolt: number;
  /** 0..1，抓到你时俯下身来看 */
  stoop: number;
}

export interface EntityLook {
  readonly object: Object3D;
  update(p: EaterPose, cam: Camera, camPos: Vector3, time: number): void;
  dispose(): void;
}

export class ShadowLook implements EntityLook {
  readonly object: Mesh;
  private readonly mat: RawShaderMaterial;

  constructor(shared: Uniforms) {
    this.mat = new RawShaderMaterial({
      glslVersion: GLSL3,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      defines: crewDefines(shared),
      uniforms: { ...shared, uPose: { value: 0 }, uJolt: { value: 0 }, uNear: { value: 1 } },
      vertexShader: `${HEAD}in vec3 position; in vec2 uv; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec2 vUv; out vec3 vP; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${HEAD}${NOISE}${LIGHT}
in vec2 vUv; in vec3 vP; out vec4 o; uniform float uPose, uJolt, uNear, uTime;
float seg(vec2 p, vec2 a, vec2 b, float ra, float rb){ vec2 q=p-a, d=b-a; float h=clamp(dot(q,d)/dot(d,d),0.,1.); return length(q-d*h)-mix(ra,rb,h); }
float smin(float a,float b,float k){ float h=clamp(.5+.5*(b-a)/k,0.,1.); return mix(b,a,h)-k*h*(1.-h); }
float R(float i){ return hash12(vec2(uPose*7.31+3.,i*13.7+1.))*2.-1.; }
void main(){
  vec2 p=vec2((vUv.x-.5)*4.4,vUv.y*2.69);
  // 整个人形顺着水平方向抖成一条一条，像录像带没对准
  p.x+=(hash12(vec2(floor(p.y*34.),floor(uTime*18.)))-.5)*(.018+.09*uJolt);
  float ed=(vnoise(vec2(p.x*3.4,p.y*2.6-uTime*.35)+uPose*5.,512.)-.5)*.10;
  // 头抵着天花板，肩膀一高一低，胳膊垂到膝盖，下半身是一整块
  vec2 hip=vec2(R(1.)*.08,1.05); vec2 neck=hip+vec2(R(2.)*.15,1.08+R(3.)*.04); vec2 head=neck+vec2(R(4.)*.16,.23);
  float d=seg(p,hip,neck,.2,.115);
  d=smin(d,length((p-head)*vec2(1.2,.86))-.105,.05);
  vec2 sl=neck+vec2(-.2,-.1+R(5.)*.07), sr=neck+vec2(.2,-.1+R(6.)*.07);
  d=smin(d,seg(p,sl,sr,.085,.085),.12);
  vec2 hl=vec2(hip.x-.33+R(7.)*.09,.62+R(9.)*.12), hr=vec2(hip.x+.33+R(8.)*.09,.62+R(10.)*.12);
  d=smin(d,seg(p,sl,hl,.07,.034),.05); d=smin(d,seg(p,sr,hr,.07,.034),.05);
  d=smin(d,seg(p,hip,vec2(hip.x-.09+R(11.)*.08,-.05),.19,.075),.09);
  d=smin(d,seg(p,hip,vec2(hip.x+.09+R(12.)*.08,-.05),.19,.075),.09);
  d+=ed;
  float body=smoothstep(.075,-.055,d);
  // 四周的空气也是黑的，越靠下越浓
  float halo=smoothstep(1.35,.0,d+.25*(vnoise(p*1.7+vec2(0.,-uTime*.25),512.)-.5)); halo*=halo*.62;
  halo*=.45; float a=max(body*.97,halo);
  a*=smoothstep(0.,.16,vUv.x)*smoothstep(1.,.84,vUv.x);
  if(a<.01) discard;
  o=vec4(vec3(.012,.011,.008),0.);
  o.a=a;
}`,
    });
    keepMask(this.mat);
    const g = new PlaneGeometry(4.4, 2.69);
    g.translate(0, 1.345, 0);
    this.object = new Mesh(g, this.mat);
    this.object.renderOrder = 5;
    this.object.visible = false;
  }

  update(p: EaterPose, _cam: Camera, camPos: Vector3): void {
    this.object.visible = p.visible;
    if (!p.visible) return;
    this.object.position.set(p.x, -0.36 * p.stoop, p.z);
    this.object.rotation.y = Math.atan2(camPos.x - p.x, camPos.z - p.z);
    this.mat.uniforms.uPose!.value = p.steps % 997;
    this.mat.uniforms.uJolt!.value = p.jolt;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.mat.dispose();
  }
}

/** 用外部模型：一律压成近黑的剪影，靠灯灭和轮廓吓人 */
export class ModelLook implements EntityLook {
  readonly object = new Group();
  private readonly mat = new MeshBasicMaterial({ color: new Color(0.012, 0.011, 0.008) });

  constructor(url: string, height: number, yaw: number) {
    void import('three/addons/loaders/GLTFLoader.js').then(async ({ GLTFLoader }) => {
      const { scene } = await new GLTFLoader().loadAsync(url);
      const box = new Box3().setFromObject(scene);
      const size = box.getSize(new Vector3());
      const k = height / size.y;
      scene.scale.setScalar(k);
      scene.position.set(-((box.min.x + box.max.x) / 2) * k, -box.min.y * k, -((box.min.z + box.max.z) / 2) * k);
      scene.traverse((o) => {
        if ((o as Mesh).isMesh) (o as Mesh).material = this.mat;
      });
      const turn = new Group();
      turn.rotation.y = yaw;
      turn.add(scene);
      this.object.add(turn);
    });
  }

  update(p: EaterPose, _cam: Camera, camPos: Vector3): void {
    this.object.visible = p.visible;
    if (!p.visible) return;
    this.object.position.set(p.x, 0, p.z);
    // 每一步歪一点，免得像滑过来的雕像
    this.object.rotation.set(0, Math.atan2(camPos.x - p.x, camPos.z - p.z) + Math.sin(p.steps * 12.9) * 0.35, Math.sin(p.steps * 7.7) * 0.06);
  }

  dispose(): void {
    this.mat.dispose();
  }
}

export function createEaterLook(shared: Uniforms): EntityLook {
  const l = LOOKS.lampEater;
  return l.model ? new ModelLook(l.model, l.height, l.yaw) : new ShadowLook(shared);
}
