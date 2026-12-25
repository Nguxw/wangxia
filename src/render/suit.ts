/**
 * 防护服模型：把一个绑好骨骼的 GLB 读进来，摆成动作代码要的样子（米、脚底在 0、正面朝 +z），
 * 以及它的材质。换别的模型也走这里，见 docs/models.md。
 *
 * 贴图里有两种约定颜色：洋红的地方换成每个人的识别色，青色的地方是面罩玻璃。
 */
import { Box3, BufferAttribute, BufferGeometry, DataTexture, GLSL3, Matrix4, Quaternion, RawShaderMaterial, SRGBColorSpace, Texture, TextureLoader, Vector3, type Mesh, type MeshStandardMaterial, type Object3D, type SkinnedMesh } from 'three';
import { LIGHT, NOISE } from './glsl';
import { LOOKS, type EntityModel } from './looks';
import { crewDefines, type Uniforms } from './materials';
import facesUrl from './models/faces.webp?url';
import suitUrl from './models/suit.glb?url';
import { HEAD } from './pass';
import { Rig, type JointSpec } from './rig';

export interface SuitModel {
  geometry: BufferGeometry;
  rig: Rig;
  color: Texture;
  /** 遮蔽、粗糙、金属 */
  orm: Texture;
  normal: Texture;
  /** 四张脸，两行两列。每格 15 厘米见方，两眼正中在横 50%、竖 42% 的地方 */
  faces: Texture;
}

/** 从 GLB 的场景里取出身体：顶点换到人自己的坐标，骨头换成我们管的那几根 */
export function readFigure(scene: Object3D, height: number, yaw: number): { geometry: BufferGeometry; rig: Rig; mesh: SkinnedMesh } {
  scene.updateMatrixWorld(true);
  const all: SkinnedMesh[] = [];
  scene.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) all.push(o as SkinnedMesh);
  });
  if (!all.length) throw new Error('这个模型没有绑骨骼');
  const mesh = all.sort((a, b) => b.geometry.attributes.position!.count - a.geometry.attributes.position!.count)[0]!;
  if (all.length > 1) console.warn('同伴模型不止一块网格，只用最大的那块');
  const { skeleton, geometry: src } = mesh;
  const { position, normal, uv, skinIndex, skinWeight } = src.attributes;
  if (!position || !normal || !uv || !skinIndex || !skinWeight) throw new Error('模型缺法线、贴图坐标或者骨骼权重');

  // 每根骨头此刻把顶点搬到世界的哪儿；这里只摆成原样站着的姿势
  const move = skeleton.bones.map((b, i) => new Matrix4().multiplyMatrices(b.matrixWorld, skeleton.boneInverses[i]!).multiply(mesh.bindMatrix));
  const n = position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Int8Array(n * 4);
  const p = new Vector3();
  const q = new Vector3();
  const s = new Vector3();
  const box = new Box3();
  const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
  const normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const w = [0, 1, 2, 3].map((k) => skinWeight.getComponent(i, k));
    const sum = w.reduce((a, b) => a + b, 0) || 1;
    p.set(0, 0, 0);
    s.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      if (!w[k]) continue;
      const m = move[skinIndex.getComponent(i, k)]!;
      p.addScaledVector(q.fromBufferAttribute(position, i).applyMatrix4(m), w[k]! / sum);
      s.addScaledVector(q.fromBufferAttribute(normal, i).transformDirection(m), w[k]!);
    }
    p.applyQuaternion(spin).toArray(pos, i * 3);
    s.applyQuaternion(spin).normalize().toArray(normals, i * 3);
    box.expandByPoint(p);
  }
  const at = skeleton.bones.map((b) => new Vector3().setFromMatrixPosition(b.matrixWorld).applyQuaternion(spin));
  const find = new Rig(joints(skeleton.bones, at));
  const k = height / (box.max.y - box.min.y);
  // 左右以胯为准，前后也是：转身时绕着自己转
  const hips = find.rest[0]!;
  const shift = new Vector3(-hips.x, -box.min.y, -hips.z);
  for (const v of at) v.add(shift).multiplyScalar(k);
  const rig = new Rig(joints(skeleton.bones, at));

  const bone = new Uint8Array(n * 4);
  const weight = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      pos[i * 3 + c] = (pos[i * 3 + c]! + shift.getComponent(c)) * k;
      nor[i * 4 + c] = Math.round(normals[i * 3 + c]! * 127);
    }
    const w = [0, 1, 2, 3].map((c) => skinWeight.getComponent(i, c));
    const sum = w.reduce((a, b) => a + b, 0) || 1;
    for (let c = 0; c < 4; c++) {
      bone[i * 4 + c] = rig.follow[skinIndex.getComponent(i, c)]!;
      weight[i * 4 + c] = Math.round((w[c]! / sum) * 255);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new BufferAttribute(nor, 4, true));
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('aBone', new BufferAttribute(bone, 4));
  geometry.setAttribute('aWeight', new BufferAttribute(weight, 4, true));
  geometry.setIndex(src.index);
  geometry.computeBoundingSphere();
  // 动作会伸到外面去
  geometry.boundingSphere!.radius *= 1.35;
  return { geometry, rig, mesh };
}

function joints(bones: readonly Object3D[], at: readonly Vector3[]): JointSpec[] {
  return bones.map((b, i) => {
    let up = b.parent;
    while (up && !bones.includes(up)) up = up.parent;
    return { name: b.name, parent: up ? bones.indexOf(up) : -1, pos: at[i]! };
  });
}

const flat = (r: number, g: number, b: number, srgb = false): Texture => {
  const t = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
};

/** 贴图太大就缩小。手机上只留 1024：看不出来，显存省四分之三 */
async function shrink(t: Texture, max: number): Promise<Texture> {
  const im = t.image as ImageBitmap;
  if (!im || Math.max(im.width, im.height) <= max) return t;
  const c = document.createElement('canvas');
  c.width = Math.round((im.width / Math.max(im.width, im.height)) * max);
  c.height = Math.round((im.height / Math.max(im.width, im.height)) * max);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(im, 0, 0, c.width, c.height);
  t.dispose();
  t.image = c;
  t.needsUpdate = true;
  return t;
}

async function read(look: EntityModel, url: string, low: boolean): Promise<SuitModel> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { scene } = await new GLTFLoader().loadAsync(url);
  const { geometry, rig, mesh } = readFigure(scene, look.height, look.yaw);
  const m = [(mesh as Mesh).material].flat()[0] as MeshStandardMaterial;
  const c = m.color.clone().convertLinearToSRGB();
  const color = m.map ?? flat(c.r * 255, c.g * 255, c.b * 255, true);
  // 遮蔽和粗糙常常是同一张；没有遮蔽的模型，那一格按全亮算
  const orm = m.roughnessMap ?? m.aoMap ?? flat(255, Math.round(m.roughness * 255), Math.round(m.metalness * 255));
  orm.userData.bare = m.aoMap?.source !== orm.source;
  const normal = m.normalMap ?? flat(128, 128, 255);
  for (const t of [color, orm, normal]) {
    t.anisotropy = low ? 2 : 8;
    await shrink(t, low ? 1024 : 2048);
  }
  const faces = await new TextureLoader().loadAsync(facesUrl);
  faces.flipY = false;
  faces.colorSpace = SRGBColorSpace;
  return { geometry, rig, color, orm, normal, faces };
}

let last: { low: boolean; model: Promise<SuitModel> } | null = null;

/** 读一次就留着，再开一局不用重新下载。外部模型读不出来就用自带的 */
export function loadSuit(low: boolean): Promise<SuitModel> {
  if (last?.low === low) return last.model;
  // 换了画质：旧的那份从显存里清掉
  last?.model.then(
    (m) => [m.geometry, m.color, m.orm, m.normal, m.faces].forEach((x) => x.dispose()),
    () => {},
  );
  const model = (
    LOOKS.mate.model
      ? read(LOOKS.mate, LOOKS.mate.model, low).catch((e: unknown) => {
          console.warn('同伴的模型用不了，换回自带的：', e);
          return read({ model: '', height: 1.77, yaw: 0 }, suitUrl, low);
        })
      : read(LOOKS.mate, suitUrl, low)
  ).catch((e: unknown) => {
    last = null;
    throw e;
  });
  last = { low, model };
  return model;
}

/** 身上的几种光，防护服和手里的东西共用 */
const ON_BODY = /* glsl */ `
uniform vec4 uRoom; // 在轿厢里时：顶灯的位置、亮度
uniform float uFade; // 被它带走时
vec3 bodyLight(vec3 P, vec3 N){
  if(uRoom.w>0.){
    vec3 d=uRoom.xyz-P; float r=dot(d,d); vec3 l=d/sqrt(r);
    return vec3(1.,.94,.8)*uRoom.w*(max(dot(N,l),0.)*1.5/(.35+r*.55)+.2+.12*N.y);
  }
  return gridLight(P,N)*(.68+.32*smoothstep(0.,.45,P.y));
}
// 先黑下去，再从边上散掉
void vanish(vec3 P){ if(uFade<.5&&vnoise(P.xy*9.+P.z*7.,4096.)*.45+hash12(gl_FragCoord.xy)*.55>uFade*2.) discard; }
// 同伴手电在光滑面上的反光
float mateGlint(vec3 P, vec3 R, float sharp){
  float s=0.;
#ifdef CREW
  for(int i=0;i<uMateN;i++){
    vec3 L=uMatePos[i].xyz-P; float d2=dot(L,L); float d=sqrt(d2); L/=d; float c=dot(-L,uMateDir[i].xyz); if(c<.8||d<.5) continue;
    vec2 h=P.xz-uMatePos[i].xz; s+=uMatePos[i].w*torchShape(acos(min(c,1.)))/(.55+d2*.17)*mateOpen(i,h,length(h))*pow(max(dot(R,L),0.),sharp);
  }
#endif
  return s;
}
`;

export function suitMaterial(shared: Uniforms, own: Uniforms, model: SuitModel): RawShaderMaterial {
  const n = model.rig.names.length;
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    defines: { ...crewDefines(shared), BONES: n * 2, ...(model.orm.userData.bare ? { BARE: 1 } : {}) },
    uniforms: { ...shared, ...own, uColor: { value: model.color }, uOrm: { value: model.orm }, uBump: { value: model.normal }, uSkin: { value: model.faces } },
    vertexShader: `${HEAD}
in vec3 position; in vec4 normal; in vec2 uv; in vec4 aBone; in vec4 aWeight;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec4 uDq[BONES];
out vec3 vP; out vec3 vN; out vec3 vR; out vec2 vUv;
void main(){
  // 对偶四元数混合：拧胳膊、弯膝盖时不会瘪下去
  ivec4 b=ivec4(aBone+.5)*2; vec4 r0=uDq[b.x], r=r0*aWeight.x, d=uDq[b.x+1]*aWeight.x;
  for(int i=1;i<4;i++){ vec4 q=uDq[b[i]]; float w=dot(r0,q)<0.?-aWeight[i]:aWeight[i]; r+=q*w; d+=uDq[b[i]+1]*w; }
  float k=1./length(r); r*=k; d*=k;
  vec3 p=position+2.*cross(r.xyz,cross(r.xyz,position)+r.w*position)+2.*(r.w*d.xyz-d.w*r.xyz+cross(r.xyz,d.xyz));
  vec3 n=normal.xyz+2.*cross(r.xyz,cross(r.xyz,normal.xyz)+r.w*normal.xyz);
  vec4 w=modelMatrix*vec4(p,1.); vP=w.xyz; vN=mat3(modelMatrix)*n; vR=position; vUv=uv; gl_Position=projectionMatrix*viewMatrix*w;
}`,
    fragmentShader: `${HEAD}${NOISE}${LIGHT}${ON_BODY}
in vec3 vP; in vec3 vN; in vec3 vR; in vec2 vUv; out vec4 o;
uniform sampler2D uColor, uOrm, uBump, uSkin;
uniform vec3 uTint;
uniform vec4 uLamps[3];  // 最近的几盏灯：xz、朝向、亮度，面罩上要映出来
uniform vec3 uEye;       // 镜头和手电在“头不动”的坐标里的位置
uniform vec3 uBeam;
uniform mat3 uHead;      // 头现在转到哪儿
uniform vec4 uFace;      // 脸的中心、呼吸
uniform float uTime;
// 面罩上映出的顶灯：一块一块的长方形
float panels(vec3 P, vec3 R){
  if(R.y<.02) return 0.; vec2 h=P.xz+R.xz*((2.7-P.y)/R.y); float s=0.;
  for(int i=0;i<3;i++){ vec2 d=abs(h-uLamps[i].xy); if(uLamps[i].z>.5) d=d.yx; s+=uLamps[i].w*smoothstep(.36,.27,d.x)*smoothstep(.7,.58,d.y); }
  return s;
}
// 玻璃后面的脸：一张照片贴在椭球上，隔着一段距离，换个角度看会错开
vec3 face(vec3 at, vec3 lit, vec3 amb, out float hit){
  vec3 rd=normalize(at-uEye), c=uFace.xyz, rad=vec3(.077,.112,.092); hit=0.;
  vec3 a=(at-c)/rad, b=rd/rad; float A=dot(b,b), B=dot(a,b), C=dot(a,a)-1., D=B*B-A*C; if(D<0.) return vec3(0.);
  vec3 q=at+rd*((-B-sqrt(D))/A)-c; vec3 n=normalize(q/(rad*rad)); if(n.z<.05) return vec3(0.); 
  // 侧面的皮肤绕过去，不拉长；隔一会儿眨一下眼
  vec2 p=vec2(asin(clamp(q.x/rad.x,-1.,1.))*rad.x*.82,q.y); vec2 e=vec2(abs(p.x)-.0315,p.y);
  float shut=1.-smoothstep(.0,.022,abs(fract(uTime*.21+uFace.w)-.5)); p.y+=shut*.0085*smoothstep(1.3,.6,length(e/vec2(.017,.0085)));
  vec2 u=p/.15+vec2(.5,.58); if(u.x<.01||u.x>.99||u.y<.01||u.y>.99) return vec3(0.);
  float slot=floor(uFace.w*2.71+.5); vec2 cellAt=vec2(mod(slot,2.),floor(slot*.5)); vec3 skin=texture(uSkin,(vec2(u.x,1.-u.y)+cellAt)*.5).rgb;
  hit=smoothstep(.02,.22,n.z); float sock=exp(-dot(e*vec2(30.,42.),e*vec2(30.,42.)));
  n=normalize(n+vec3(-sign(p.x)*e.x*6.*sock+p.x*22.*exp(-pow(p.x*80.,2.))*smoothstep(.01,-.02,p.y),-e.y*10.*sock,0.));
  vec3 l=normalize(uBeam-(q+c)); float nl=max(dot(n,l),0.);
  return skin*(lit*(nl*.95+.03)+amb*(1.-.5*sock));
}
void main(){
  vanish(vP);
  vec3 V=normalize(uCam-vP), G=normalize(vN);
  vec3 base=texture(uColor,vUv).rgb; vec3 orm=texture(uOrm,vUv).rgb;
#ifdef BARE
  orm.r=1.;
#endif
  // 洋红换成识别色，青色是玻璃
  float hi=max(base.r,max(base.g,base.b))+.02;
  float tint=smoothstep(.22,.5,(min(base.r,base.b)-base.g)/hi)*smoothstep(.03,.09,hi);
  float glass=smoothstep(.25,.6,(min(base.g,base.b)-base.r)/hi)*smoothstep(.1,.25,hi);
  // 法线贴图：不带切线，拿屏幕上的变化率现推
  vec3 nt=texture(uBump,vUv).xyz*2.-1.; vec3 q0=dFdx(vP), q1=dFdy(vP); vec2 s0=dFdx(vUv), s1=dFdy(vUv);
  vec3 p1=cross(q1,G), p0=cross(G,q0); vec3 T=p1*s0.x+p0*s1.x, B=p1*s0.y+p0*s1.y; float det=max(dot(T,T),dot(B,B));
  float k0=det>0.?inversesqrt(det):0.; vec3 N=normalize(T*nt.x*k0*1.5-B*nt.y*k0*1.5+G*nt.z);
  if(dot(N,V)<0.) N=normalize(N-V*dot(N,V)*1.02);

  float ao=mix(1.,orm.r,.92); float gloss=clamp(1.-orm.g,0.,1.);
  vec3 band=uTint*clamp(max(base.r,base.b)*2.9,.45,1.15); base=mix(base,band,tint); 
  // 布料：压掉新衣服的鲜亮，旧痕加深；它是涂了胶的，有一层钝钝的光
  float lum=dot(base,vec3(.3,.55,.15)); float cloth=smoothstep(.12,.3,base.r-base.b)*(1.-tint);
  base=mix(base,mix(vec3(lum),base,.90)*vec3(.80,.755,.80)*mix(.78,1.05,smoothstep(.15,.5,lum)),cloth); gloss=mix(gloss,max(gloss,.38),cloth);
  // 用旧了：灰、裤脚和靴子上的泥
  float g1=vnoise(vR.xy*3.1+vR.z*2.7+31.,256.)*.7+vnoise(vR.zy*9.+7.,256.)*.3;
  base*=1.-.18*smoothstep(.7,.25,g1)*(1.-.5*tint); base=mix(base,vec3(.11,.092,.062),smoothstep(.5,.02,vR.y)*(.12+.5*smoothstep(.35,.75,g1)));
  gloss*=1.-.5*smoothstep(.5,.0,vR.y);

  float dk=eaterDark(vP);
  vec3 E=bodyLight(vP,N)*ao*dk; 
  vec3 sp; vec3 fl=flashLight(vP,N,V,gloss,sp)*(.35+.65*ao)*.9;
  float nv=max(dot(N,V),0.), fr=.035+.6*pow(1.-nv,5.);
  vec3 room=uRoom.w>0.?vec3(1.,.94,.8)*uRoom.w*.5:uLampTint*lampGloss(vP,N,V,2.7);
  vec3 col=base*(E+fl*(.3+.7*dk))+(sp*(.1+.4*gloss)+room*dk*fr*(.35+2.6*gloss)*ao);
  col+=vec3(4.5,3.95,2.9)*mateGlint(vP,reflect(-V,N),mix(6.,60.,gloss))*gloss*.22*ao;
  // 识别色带子掺了反光粉：谁拿手电照，就朝谁亮
  if(tint>.01){ vec3 s2; vec3 back=ownLight(vP,V,V,0.,s2); col+=tint*(back*.55+vec3(.02)*dot(E,vec3(.33)))*(uTint+.04)*(.7+.6*vnoise(vR.xy*260.+vR.z*190.,8192.))*(.4+.6*dk); }
  // 布料边缘透一点光，把人从墙上分出来
  col+=E*pow(1.-nv,3.)*.09;

  if(glass>.01){
    // 网格上的玻璃不够圆，反光会碎；法线按一块真正弧面的面罩来
    vec3 q=vR-uFace.xyz; G=normalize(mix(G,normalize(uHead*(q/vec3(.0066,.0078,.0066))),.9));
    vec3 R=reflect(-V,G); float gv=max(dot(G,V),0.), F=.045+.955*pow(1.-gv,5.);
    vec2 g=uRoom.w>0.?vec2(0.):gridCoord(vP.xz+R.xz*.9); 
    vec3 env=uRoom.w>0.?vec3(1.,.94,.8)*uRoom.w*(.12+1.2*smoothstep(.55,.95,R.y)):bounceAt(g)*uBounceTint*mix(.35,.8,smoothstep(-.5,.4,R.y))+uAmbient+uLampTint*panels(vP,R)*9.;
    env*=dk;
    vec3 L=normalize(uFlashPos-vP); vec3 s2; vec3 beam=ownLight(vP,G,V,0.,s2); vec3 raw=ownLight(vP,L,V,0.,s2);
    float rl=max(dot(R,L),0.); vec3 hot=raw*(pow(rl,1400.)*26.+pow(rl,160.)*1.1+pow(rl,18.)*.05);
    hot+=vec3(4.5,3.95,2.9)*(mateGlint(vP,R,900.)*14.+mateGlint(vP,R,40.)*.4);
    // 玻璃上的灰和指印，只有手电斜着打上去才看得见；下沿一圈呼出来的雾
    float dirt=smoothstep(.35,.8,vnoise(vR.xy*52.+3.,1024.)*.55+vnoise(vR.xy*vec2(190.,140.),4096.)*.45);
    float breath=.5+.5*sin(uTime*1.55+uFace.w*9.); float fog=smoothstep(uFace.y-.012+.012*breath,uFace.y-.062,vR.y+.012*vnoise(vR.xy*70.,1024.))*(.55+.45*breath);
    float hit; vec3 behind=face(vR,raw*.55+fl*.0,E*.10,hit); behind=mix(vec3(.004),behind,hit)*(1.-F)*.8;
    vec3 film=vec3(.75,.8,.8)*(raw*.09+E*.22);
    vec3 pane=mix(behind,film,clamp(fog*.55+dirt*.05,0.,1.))+env*(F*1.15+.045)+hot*(1.-.4*dirt);
    col=mix(col,pane,glass);
  }
  o=vec4(clamp(col*smoothstep(.35,1.,uFade),0.,60.),0.);
}`,
  });
}

/** 手里和身上的东西：手电、粉笔、胸前的摄像机。三样合成一块，各有各的位置 */
export function gearMaterial(shared: Uniforms, own: Uniforms): RawShaderMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    defines: crewDefines(shared),
    uniforms: { ...shared, ...own },
    vertexShader: `${HEAD}
in vec3 position; in vec3 normal; in vec4 aLook; in float aPart;
uniform mat4 viewMatrix, projectionMatrix; uniform mat4 uPart[3];
out vec3 vP; out vec3 vN; out vec4 vC; out float vK;
void main(){ mat4 m=uPart[int(aPart+.5)]; vec4 w=m*vec4(position,1.); vP=w.xyz; vN=mat3(m)*normal; vC=aLook; vK=aPart; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${HEAD}${NOISE}${LIGHT}${ON_BODY}
in vec3 vP; in vec3 vN; in vec4 vC; in float vK; out vec4 o; uniform vec4 uLens; uniform vec3 uTint;
void main(){
  vanish(vP);
  vec3 V=normalize(uCam-vP), N=normalize(vN); vec3 base=vC.rgb*vC.rgb; float gloss=abs(vC.a);
  if(vK>.5&&vK<1.5) base=uTint;
  float dk=eaterDark(vP); vec3 E=bodyLight(vP,N)*dk; vec3 sp; vec3 fl=flashLight(vP,N,V,gloss,sp);
  float fr=.04+.6*pow(1.-max(dot(N,V),0.),5.); vec3 room=uRoom.w>0.?vec3(uRoom.w*.5):uLampTint*lampGloss(vP,N,V,2.7);
  vec3 col=base*(E+fl*(.3+.7*dk))+sp*(.1+gloss)+room*dk*fr*3.*gloss;
  // 手电的玻璃
  float lens=step(vC.a,-.5); col+=lens*uLens.rgb*uLens.w;
  o=vec4(clamp(col*smoothstep(.35,1.,uFade),0.,60.),lens*min(uLens.w,1.)*.8);
}`,
  });
}
