/** 世界里的几种材质。灯光全部来自 LightGrid，这里只管“这种东西长什么样”。 */
import { CustomBlending, DoubleSide, GLSL3, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, SrcAlphaFactor, Vector3, Vector4, ZeroFactor, type IUniform, type Texture } from 'three';
import { LIGHT, NOISE } from './glsl';
import type { LightGrid } from './lightgrid';
import { HEAD } from './pass';
import type { TextureSet } from './textures';

export type Uniforms = Record<string, IUniform>;

/** 联机才编译同伴那部分；单人的着色器一个字都不变 */
export const crewDefines = (u: Uniforms): Record<string, number> => (u.uMateN ? { CREW: 1, ...(u.uShadows ? { SHADOWS: 1 } : {}) } : {});

/** 所有材质共享同一批 uniform 对象，每帧只改一处 */
export function sharedUniforms(grid: LightGrid, tex: TextureSet, crew: Uniforms = {}): Uniforms {
  return {
    ...crew,
    uDirect: { value: grid.direct.texture },
    uBounce: { value: grid.bounce },
    uFlow: { value: grid.flow },
    uAO: { value: grid.ao },
    uGridDim: { value: grid.dim },
    uLampTint: { value: new Vector3(1.16, 1.08, 0.86) },
    uBounceTint: { value: new Vector3(0.66, 0.51, 0.26) },
    uAmbient: { value: 0.014 },
    uEater: { value: new Vector4(0, 0, 3, 0) },
    uFlashPos: { value: new Vector3() },
    uFlashDir: { value: new Vector3(0, 0, -1) },
    uFlashColor: { value: new Vector3() },
    uCam: { value: new Vector3() },
    uMacro: { value: tex.macro },
    uTime: { value: 0 },
  };
}

const VERT = /* glsl */ `${HEAD}
in vec3 position; in vec3 normal; in vec2 uv;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vP; out vec3 vN; out vec2 vUv;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vUv=uv; gl_Position=projectionMatrix*viewMatrix*w; }
`;

function make(frag: string, shared: Uniforms, own: Uniforms, extra: Partial<{ vert: string; transparent: boolean; polygonOffset: boolean; side: typeof DoubleSide }> = {}): RawShaderMaterial {
  const m = new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: extra.vert ?? VERT,
    fragmentShader: `${HEAD}${NOISE}${LIGHT}\n${frag}`,
    uniforms: { ...shared, ...own },
    defines: crewDefines(shared),
    transparent: extra.transparent ?? false,
    depthWrite: !(extra.transparent ?? false),
  });
  if (extra.transparent) keepMask(m);
  if (extra.side) m.side = extra.side;
  if (extra.polygonOffset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
  }
  return m;
}

/** 画面的 alpha 通道存的是辉光掩码，半透明的东西不许改它 */
export function keepMask(m: RawShaderMaterial, additive = false): void {
  m.blending = CustomBlending;
  m.blendSrc = additive ? OneFactor : SrcAlphaFactor;
  m.blendDst = additive ? OneFactor : OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = ZeroFactor;
  m.blendDstAlpha = OneFactor;
}

export function wallMaterial(shared: Uniforms, map: Texture, nmap: Texture): RawShaderMaterial {
  return make(
    /* glsl */ `
in vec3 vP; in vec3 vN; in vec2 vUv; out vec4 o;
uniform sampler2D uMap, uNor, uMacro;
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCam-vP);
  float y=vUv.y;
  vec2 t=vUv/1.05;
  vec4 c=texture(uMap,t); vec4 nn=texture(uNor,t);
  vec3 alb=c.rgb*c.rgb; float rough=c.a;
  // 脏：每面墙各不相同
  vec2 wu=vec2(vUv.x+dot(N.xz,vec2(17.3,5.9)),y);
  vec4 m=texture(uMacro,wu*vec2(.09,.13)); vec4 m2=texture(uMacro,wu*vec2(.31,.07)+.37);
  float drip=smoothstep(.5,.78,m2.a)*smoothstep(.9,2.7,y)*smoothstep(.42,.66,m.r);
  float blot=smoothstep(.5,.72,m.b+(m2.g-.5)*.25); float rim=smoothstep(.045,.0,abs(m.b+(m2.g-.5)*.25-.6))*smoothstep(.45,.65,m.g);
  float low=smoothstep(.75,.05,y+.35*(m.g-.5)); 
  alb*=1.-.34*drip; alb*=1.-.2*blot; alb*=mix(vec3(1.),vec3(.72,.62,.44),rim*.55);
  alb*=mix(vec3(1.),vec3(.66,.6,.5),low*.55);
  alb*=.92+.16*m.r;
  // 起皮：从接缝往两边翘，露出底下的灰泥
  float sx=abs(fract(vUv.x/.525+.01)-.5)*2.; float pm=texture(uMacro,wu*vec2(.19,.11)+.61).b*.75+texture(uMacro,wu*vec2(.9,.55)).g*.25;
  float pw=pm+smoothstep(.72,1.,sx)*.11+smoothstep(1.2,2.7,y)*.05; float peel=smoothstep(.700,.708,pw); float lipd=smoothstep(.708,.70,pw)*smoothstep(.672,.70,pw);
  vec3 plaster=vec3(.42,.37,.27)*(.75+.5*m2.r); alb=mix(alb,plaster,peel); alb*=1.+.35*lipd; alb*=1.-.55*peel*smoothstep(.732,.702,pw);
  // 踢脚线：刷过漆的木条
  float bb=0.;
  vec3 T=vec3(N.z,0.,-N.x);
  vec2 nx=(nn.xy*2.-1.)*(1.-.7*peel); nx.x+=lipd*.8*sign(fract(vUv.x/.525+.01)-.5);
  vec3 n=normalize(N+T*nx.x*.9+vec3(0.,1.,0.)*nx.y*.9);

  vec2 g=gridCoord(vP.xz+N.xz*wallOff());
  float e=wallLight(g,vP.y,n)*(1.+nx.y*.35);
  // 贴着顶棚的一条暗边、墙根的暗角
  float ao=smoothstep(-.12,.28,y)*.35+.65; ao*=1.-.42*exp(-(2.7-vP.y)*9.); ao*=mix(1.,nn.a,.35);
  float corner=texture(uAO,(vP.xz+N.xz*.16)/(uGridDim.xy*uGridDim.z)).r;
  ao*=1.-.75*smoothstep(.36,.8,corner);
  float b=bounceAt(g)*(1.05-.2*smoothstep(0.,2.7,vP.y));
  vec3 E=(e*uLampTint+b*uBounceTint)*ao+uAmbient;
  vec3 sp; vec3 fl=flashLight(vP,n,V,.12,sp);
  float k=eaterDark(vP);
  float fr=.03+.5*pow(1.-max(dot(n,V),0.),4.); vec3 gl=lampGloss(vP,normalize(mix(N,n,.35)),V,2.7)*uLampTint*fr*(1.-peel)*(1.-.5*blot)*ao;
  vec3 col=alb*(E*k+fl*(.3+.7*k))+sp*.05+gl*k*.55;
  float mask; o.rgb=finish(col,vP,0.,mask); o.a=mask;
}`,
    shared,
    { uMap: { value: map }, uNor: { value: nmap } },
  );
}

export function floorMaterial(shared: Uniforms, map: Texture, nmap: Texture, glowMap: Uniforms): RawShaderMaterial {
  return make(
    /* glsl */ `
in vec3 vP; in vec3 vN; in vec2 vUv; out vec4 o;
uniform sampler2D uMap, uNor, uMacro;
void main(){
  vec3 V=normalize(uCam-vP); vec2 t=vP.xz/1.0;
  vec4 c=texture(uMap,t); vec4 nn=texture(uNor,t);
  // 换个角度再叠一层，打散重复
  vec2 t2=mat2(.8,.6,-.6,.8)*vP.xz/1.73; vec4 c2=texture(uMap,t2);
  vec3 alb=c.rgb*c.rgb*mix(.75,1.25,c2.g);
  vec4 m=texture(uMacro,vP.xz*.043); vec4 m2=texture(uMacro,vP.xz*.17+.31);
  float wm=m.b*.8+m2.g*.2; float wet=smoothstep(.50,.66,wm);
  alb*=.93+.16*m2.r;
  alb*=mix(vec3(1.),vec3(.46,.43,.38),wet);
  // 水印干了以后留下一圈深边
  alb*=mix(vec3(1.),vec3(.86,.8,.68),smoothstep(.03,.0,abs(wm-.49))*.5);
  vec2 nx=(nn.xy*2.-1.)*mix(1.,.45,wet);
  vec3 n=normalize(vec3(nx.x*.8,1.,nx.y*.8));
  vec2 g=gridCoord(vP.xz);
  vec4 mid=directAt(g,1.);
  float e=directAt(g,0.).r*(1.+dot(nx,mid.xy)*1.2/(mid.a+.15));
  float a=texture(uAO,vP.xz/(uGridDim.xy*uGridDim.z)).r;
  float ao=(1.-.72*smoothstep(.02,.62,a))*mix(1.,nn.a,.55);
  vec3 E=(e*uLampTint+bounceAt(g)*uBounceTint)*ao+uAmbient;
#ifdef CREW
  E*=underfoot(vP.xz);
#endif
  vec3 sp; vec3 fl=flashLight(vP,n,V,wet*.6,sp);
  float k=eaterDark(vP);
  float fuzz=pow(1.-max(V.y,0.),3.)*.35*(1.-wet);
  vec3 col=alb*(E*k+fl*(.3+.7*k))*(1.+fuzz)+sp*wet*.35;
  float mask; o.rgb=finish(col,vP,0.,mask); o.a=mask;
}`,
    shared,
    { uMap: { value: map }, uNor: { value: nmap }, ...glowMap },
  );
}

export function ceilingMaterial(shared: Uniforms, map: Texture, nmap: Texture): RawShaderMaterial {
  return make(
    /* glsl */ `
in vec3 vP; in vec3 vN; in vec2 vUv; out vec4 o;
uniform sampler2D uMap, uNor, uMacro;
void main(){
  vec3 V=normalize(uCam-vP); vec2 q=vP.xz/.6; vec2 id=floor(q); vec2 f=q-id;
  float h=hash12(id*1.37+11.); float h2=hash12(id*3.1+71.);
  vec2 rf=h>.5?f:f.yx; if(h2>.5) rf=1.-rf;
  vec4 c=texture(uMap,rf); vec4 nn=texture(uNor,rf);
  vec3 alb=c.rgb*c.rgb*(.84+.24*h);
  vec4 m=texture(uMacro,vP.xz*.061+.2); vec4 m3=texture(uMacro,vP.xz*.23+.7);
  // 漏水留下的黄圈
  float st=m.b*.7+m3.g*.3+h2*.05; float core=smoothstep(.56,.68,st); float ring=smoothstep(.035,.0,abs(st-.585));
  alb*=mix(vec3(1.),vec3(.74,.62,.4),core*.75); alb*=mix(vec3(1.),vec3(.55,.4,.2),ring*.6*smoothstep(.45,.6,m3.r));
  // T 形龙骨
  vec2 w=fwidth(q); vec2 e2=min(f,1.-f); float bar=1.-smoothstep(.02,.02+max(w.x,w.y),min(e2.x,e2.y));
  float lip=1.-smoothstep(.02,.055,min(e2.x,e2.y));
  alb=mix(alb,vec3(.62,.56,.4)*(.8+.3*m3.r),bar);
  // 少数板子掉了，露出黑洞
  float gone=step(.991,h2)*(1.-bar); 
  float sag=(h>.93?1.:0.);
  vec2 g=gridCoord(vP.xz); float b=bounceAt(g); vec4 hi=directAt(g,3.);
  vec2 nx=(nn.xy*2.-1.);
  float graze=hi.a*.055*(1.+dot(nx,hi.xy/(hi.a+.02))*1.5);
  float ao=mix(1.,.55,lip*(1.-bar))*mix(1.,nn.a,.5);
  float a=texture(uAO,vP.xz/(uGridDim.xy*uGridDim.z)).r; ao*=1.-.6*smoothstep(.02,.62,a);
  ao*=1.-sag*.25*(1.-f.x);
  vec3 E=(b*1.25*uBounceTint*vec3(.98,1.02,1.12)+graze*uLampTint)*ao+uAmbient;
  vec3 sp; vec3 fl=flashLight(vP,normalize(vec3(nx.x*.6,-1.,nx.y*.6)),V,.05,sp);
  float k=eaterDark(vP);
  vec3 col=alb*(E*k+fl*(.3+.7*k)); col*=1.-gone*.97;
  float mask; o.rgb=finish(col,vP,0.,mask); o.a=mask;
}`,
    shared,
    { uMap: { value: map }, uNor: { value: nmap } },
  );
}

/** 灯盘：每盏一个实例，亮度每帧更新 */
export function lampMaterial(shared: Uniforms): RawShaderMaterial {
  return make(
    /* glsl */ `
in vec3 vP; in vec2 vUv; flat in float vI; flat in float vS; out vec4 o;
uniform float uTime;
void main(){
  vec2 p=vUv; // x 0..1 宽 0.6 米，y 0..1 长 1.2 米
  vec2 m=vec2(p.x*.6,p.y*1.2); vec2 e=min(m,vec2(.6,1.2)-m); float edge=min(e.x,e.y);
  float frame=1.-smoothstep(.024,.027,edge);
  float recess=smoothstep(.026,.07,edge);
  // 三根灯管透过磨砂罩
  float x=m.x-.3; float tubes=exp(-pow((x+.17)*17.,2.))+exp(-pow(x*17.,2.))+exp(-pow((x-.17)*17.,2.));
  float ends=smoothstep(.0,.16,min(m.y,1.2-m.y)); 
  float dieEnd=mix(1.,smoothstep(.02,.4,min(m.y,1.2-m.y)),smoothstep(.75,.45,vS));
  vec2 pr=fract(m*62.); float prism=.86+.28*pr.x*pr.y+.08*sin(m.x*390.)*sin(m.y*390.);
  float glow=(.5+.75*tubes)*mix(.45,1.,ends)*dieEnd*prism;
  vec2 g=gridCoord(vP.xz); float b=bounceAt(g);
  float bug=smoothstep(.62,.7,vnoise(m*vec2(16.,9.)+vS*40.,400.))*.35*smoothstep(.2,.02,min(m.y,1.2-m.y));
  vec3 off=vec3(.42,.4,.3)*(b*uBounceTint*.9+uAmbient)*(.6+.4*recess);
  vec3 V=normalize(uCam-vP); vec3 sp; vec3 fl=flashLight(vP,vec3(0.,-1.,0.),V,.7,sp);
  off+=vec3(.4,.38,.3)*fl+sp*.6;
  float I=vI*eaterDark(vP);
  vec3 lit=mix(vec3(1.,.55,.22),vec3(1.,.95,.76),smoothstep(.0,.25,I))*glow*I*(6.+9.*I)*mix(.6,1.,recess)*(1.-bug);
  // 灯灭之后只剩两头发红
  float ember=smoothstep(.13,.02,abs(min(m.y,1.2-m.y)-.07))*tubes*step(I,.13)*smoothstep(.0,.1,I);
  lit=I<.13?vec3(1.,.28,.07)*ember*I*5.:lit;
  vec3 col=mix(off+lit,vec3(.5,.47,.34)*(b*uBounceTint+fl+uAmbient)+lit*.05,frame);
  float mask; o.rgb=finish(col,vP,clamp(I*1.2,0.,1.)*(1.-frame),mask); o.a=mask;
}`,
    shared,
    {},
    {
      vert: /* glsl */ `${HEAD}
in vec3 position; in vec2 uv; in vec4 aPos; in float aInt; in float aSeed;
uniform mat4 viewMatrix, projectionMatrix; out vec3 vP; out vec2 vUv; flat out float vI; flat out float vS;
void main(){ vec2 q=(uv-.5)*vec2(.6,1.2); if(aPos.w>.5) q=vec2(q.y,-q.x); vP=vec3(aPos.x+q.x,aPos.y,aPos.z+q.y); vUv=uv; vI=aInt; vS=aSeed; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`,
    },
  );
}

/** 摆件：顶点色 + 光泽 + 自发光。cab=1 的部分用轿厢自己的灯 */
export function propMaterial(shared: Uniforms, own: Uniforms = {}, map?: Texture): RawShaderMaterial {
  return make(
    /* glsl */ `
in vec3 vP; in vec3 vN; in vec2 vUv; in vec3 vC; in vec3 vK; in vec3 vL; out vec4 o;
uniform sampler2D uMacro; ${map ? 'uniform sampler2D uMap;' : ''}
uniform vec4 uCab; // 轿厢灯亮度、门开多少、门缝里扫过的光、是否轿厢
uniform vec3 uCabTint; uniform vec3 uDoorPos; uniform vec3 uDoorIn; uniform vec3 uEmit;
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCam-vP); if(dot(N,V)<0.&&!gl_FrontFacing) N=-N;
  vec3 alb=vC*vC; float gloss=vK.x; float emit=vK.y; float cab=vK.z;
  ${map ? 'vec4 t=texture(uMap,vUv); if(t.a<.35) discard; alb*=t.rgb*t.rgb;' : ''}
  vec4 m=texture(uMacro,vP.xy*.37+vP.z*.29); vec4 m2=texture(uMacro,vec2(vP.x+vP.z,vP.y)*1.3);
  alb*=.88+.24*m.r; alb*=1.-.12*smoothstep(.4,.8,m2.g); alb*=1.-.3*smoothstep(.45,.0,vP.y)*m2.r;
  vec3 E; vec3 refl=vec3(0.);
  if(cab>.5){
    // 轿厢里：一盏顶灯，加上从门口漏进来的光。vL 是局部坐标
    vec3 Lp=vec3(0.,2.3,1.08); vec3 d=Lp-vL; float r2=dot(d,d); vec3 l=d/sqrt(r2);
    vec3 nl=vec3(dot(N,cross(vec3(0.,1.,0.),uDoorIn)),N.y,dot(N,uDoorIn));
    float direct=max(dot(nl,l),0.)*max(l.y*.8+.2,0.)/(.35+r2*.55);
    float fill=.2+.12*nl.y;
    float ao=smoothstep(0.,.35,vL.y)*.4+.6;
    E=uCabTint*uCab.x*(direct*1.5+fill)*ao;
    vec2 g=gridCoord(uDoorPos.xz-uDoorIn.xz*.7);
    float spill=(directAt(g,0.).r*.9+bounceAt(g))*uCab.y;
    float into=max(vL.z,0.); float cone=smoothstep(1.35,.2,abs(vL.x)-into*.25);
    E+=uLampTint*spill*cone*(max(-nl.z,0.)*.55+max(nl.y,0.)*.6*exp(-into*.9)+.12)*mix(1.,.45,vL.y/2.4);
    E+=uCabTint*uCab.z*smoothstep(.5,.0,abs(vL.x))*exp(-into*2.2)*.6;
    vec3 R=reflect(-V,N); vec3 rl=vec3(dot(R,cross(vec3(0.,1.,0.),uDoorIn)),R.y,dot(R,uDoorIn));
    vec3 h=vL+rl*max((2.33-vL.y)/max(rl.y,.02),0.); refl=uCabTint*uCab.x*smoothstep(.62,.2,abs(h.x))*smoothstep(.55,.15,abs(h.z-1.08))*step(.02,rl.y)*gloss*(.9*pow(1.-max(dot(N,V),0.),2.)+.12);
    E+=uAmbient*2.;
  } else {
    E=gridLight(vP,N);
    float a=texture(uAO,vP.xz/(uGridDim.xy*uGridDim.z)).r; E*=1.-.35*smoothstep(.1,.6,a)*(1.-smoothstep(0.,1.2,vP.y));
    E*=.72+.28*smoothstep(0.,.22,vP.y);
  }
  vec3 sp; vec3 fl=flashLight(vP,N,V,gloss,sp);
  float k=eaterDark(vP);
  vec3 col=alb*(E*k+fl*(.3+.7*k))+sp*(gloss*.6+.05)+refl*k;
  col+=alb*emit*uEmit;
  float mask; o.rgb=finish(col,vP,clamp(emit*.5,0.,1.),mask); o.a=mask;
}`,
    shared,
    {
      uCab: { value: new Vector4(0, 0, 0, 0) },
      uCabTint: { value: new Vector3(1, 0.94, 0.8) },
      uDoorPos: { value: new Vector3() },
      uDoorIn: { value: new Vector3(0, 0, 1) },
      uEmit: { value: new Vector3(1, 1, 1) },
      ...(map ? { uMap: { value: map } } : {}),
      ...own,
    },
    {
      side: DoubleSide,
      vert: /* glsl */ `${HEAD}
in vec3 position; in vec3 normal; in vec2 uv; in vec3 color; in vec3 aKind;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vP; out vec3 vN; out vec2 vUv; out vec3 vC; out vec3 vK; out vec3 vL;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vL=position; vN=normalize(mat3(modelMatrix)*normal); vUv=uv; vC=color; vK=aKind; gl_Position=projectionMatrix*viewMatrix*w; }`,
    },
  );
}

/** 粉笔：贴着墙面的细带子，边缘掉粉 */
export function chalkMaterial(shared: Uniforms, tint: [number, number, number], fade: number): RawShaderMaterial {
  return make(
    /* glsl */ `
in vec3 vP; in vec3 vN; in vec2 vUv; out vec4 o; uniform vec3 uTint; uniform float uFade;
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCam-vP);
  vec2 s=vec2(dot(vP.xz,vec2(N.z,-N.x)),vP.y)*420.;
  float grain=vnoise(s,4096.)*.6+vnoise(s*.31+7.,4096.)*.55;
  float edge=1.-abs(vUv.y*2.-1.);
  float a=smoothstep(.30,.72,grain*(.45+edge*1.05))*uFade; 
  if(a<.03) discard;
  vec2 g=gridCoord(vP.xz+N.xz*wallOff());
  vec3 E=wallLight(g,vP.y,N)*uLampTint+bounceAt(g)*uBounceTint+uAmbient;
  vec3 sp; vec3 fl=flashLight(vP,N,V,.0,sp); float k=eaterDark(vP);
  vec3 col=uTint*(E*k*1.25+fl*1.15*(.3+.7*k)); float mask; o.rgb=finish(col,vP,0.,mask); o.a=a;
}`,
    shared,
    { uTint: { value: new Vector3(...tint) }, uFade: { value: fade } },
    { transparent: true, polygonOffset: true, side: DoubleSide },
  );
}

/** 一团光晕，不受灯光影响 */
export function glowMaterial(): RawShaderMaterial {
  const m = new RawShaderMaterial({
    glslVersion: GLSL3,
    transparent: true,
    depthWrite: false,
    uniforms: { uColor: { value: new Vector3() } },
    vertexShader: VERT,
    fragmentShader: `${HEAD}in vec2 vUv; out vec4 o; uniform vec3 uColor; void main(){ float r=length(vUv-.5)*2.; float g=pow(max(1.-r,0.),3.)*.55+exp(-r*r*260.)*1.4; o=vec4(uColor*g,0.); }`,
  });
  keepMask(m, true);
  return m;
}
