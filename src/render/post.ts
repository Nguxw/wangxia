/**
 * 成像：场景是线性高动态范围的，这里负责空气、反光、辉光、曝光、胶片曲线、调色，
 * 最后才是一层可以关掉的录像带质感。
 *
 *   场景 + 深度 → 体积光与接触阴影（低分辨率）→ 合成（反光、黑雾）→ 辉光 → 成片
 */
import { DepthTexture, HalfFloatType, LinearFilter, Matrix4, NearestFilter, RGBAFormat, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget, type IUniform, type PerspectiveCamera, type Texture, type WebGLRenderer } from 'three';
import { LIGHT, NOISE } from './glsl';
import { crewDefines, type Uniforms } from './materials';
import { Pass } from './pass';

export interface PostState {
  time: number;
  dt: number;
  exposure: number;
  /** 录像带强度 0..1 */
  tape: number;
  /** 画面错位 0..1：它靠近时、被抓时 */
  glitch: number;
  /** 摄像机增益，越暗噪点越多 */
  gain: number;
  /** 0 正常 1 全黑 */
  fade: number;
}

const DEPTH = /* glsl */ `
uniform sampler2D uDepth; uniform mat4 uInvVP; uniform vec2 uNF;
vec3 worldAt(vec2 uv, float d){ vec4 p=uInvVP*vec4(vec3(uv,d)*2.-1.,1.); return p.xyz/p.w; }
float lin(float d){ return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;

const LEVELS = 5;

export class Post {
  scene!: WebGLRenderTarget;
  private air!: WebGLRenderTarget;
  private airB!: WebGLRenderTarget;
  private lit!: WebGLRenderTarget;
  private mips: WebGLRenderTarget[] = [];
  private ups: WebGLRenderTarget[] = [];
  private volume: Pass | null = null;
  private smooth: Pass | null = null;
  private combine: Pass | null = null;
  private readonly down: Pass;
  private readonly up: Pass;
  private readonly out: Pass;
  private readonly invVP: IUniform<Matrix4> = { value: new Matrix4() };
  private readonly prevVP = new Matrix4();
  private readonly vp = new Matrix4();
  private readonly nf = { value: new Vector2(0.05, 90) };
  private readonly depth: IUniform = { value: null };
  private fresh = true;

  constructor(osd: Texture) {
    this.down = new Pass(
      /* glsl */ `uniform sampler2D uTex; uniform vec2 uPx; uniform float uFirst; uniform float uExp; out vec4 o;
vec3 t(vec2 d){ vec3 c=min(texture(uTex,vUv+d*uPx).rgb,vec3(40.)); if(uFirst>.5){ c*=uExp; float l=max(c.r,max(c.g,c.b)); c*=1./(1.+l*.12); } return c; }
void main(){
  // 13 点降采样，亮点不会闪
  vec3 a=t(vec2(-1.,-1.))+t(vec2(1.,-1.))+t(vec2(-1.,1.))+t(vec2(1.,1.));
  vec3 b=t(vec2(-2.,0.))+t(vec2(2.,0.))+t(vec2(0.,-2.))+t(vec2(0.,2.));
  vec3 c=t(vec2(-2.,-2.))+t(vec2(2.,-2.))+t(vec2(-2.,2.))+t(vec2(2.,2.));
  o=vec4(a*.125+t(vec2(0.))*.125+b*.0625+c*.03125,1.);
}`,
      { uTex: { value: null }, uPx: { value: new Vector2() }, uFirst: { value: 1 }, uExp: { value: 1 } },
    );
    this.up = new Pass(
      /* glsl */ `uniform sampler2D uTex, uBase; uniform vec2 uPx; uniform float uK; out vec4 o;
void main(){
  vec3 c=texture(uTex,vUv).rgb*4.;
  c+=(texture(uTex,vUv+vec2(uPx.x,0.)).rgb+texture(uTex,vUv-vec2(uPx.x,0.)).rgb+texture(uTex,vUv+vec2(0.,uPx.y)).rgb+texture(uTex,vUv-vec2(0.,uPx.y)).rgb)*2.;
  c+=texture(uTex,vUv+uPx).rgb+texture(uTex,vUv-uPx).rgb+texture(uTex,vUv+vec2(uPx.x,-uPx.y)).rgb+texture(uTex,vUv+vec2(-uPx.x,uPx.y)).rgb;
  o=vec4(mix(texture(uBase,vUv).rgb,c/16.,uK),1.);
}`,
      { uTex: { value: null }, uBase: { value: null }, uPx: { value: new Vector2() }, uK: { value: 0.6 } },
    );
    this.out = new Pass(
      /* glsl */ `${NOISE}${DEPTH}
uniform sampler2D uScene, uBloom, uBloomWide, uOsd; uniform vec2 uSrc, uDst; uniform mat4 uPrevVP;
uniform float uTime, uTape, uGlitch, uGain, uFade, uExp, uShutter; out vec4 o;
// 胶片曲线（ACES 拟合），高光带一点去饱和
vec3 film(vec3 x){
  const mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777);
  const mat3 b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081); return clamp(b*x,0.,1.);
}
vec3 at(vec2 u){ return min(texture(uScene,u).rgb*uExp,vec3(30.)); }
void main(){
  float T=uTape; vec2 uv=vUv; vec2 c=uv-.5; float asp=uDst.x/uDst.y; vec2 ca=c*vec2(asp,1.); float r2=dot(ca,ca);
  uv=.5+c*(1.-.03+.05*r2);
  float LN=288.; float ln=floor(uv.y*LN); float fr=floor(uTime*25.);
  float jit=(hash12(vec2(ln,fr))-.5)*.00028*T;
  // 走带不稳：偶尔有一条很淡的横带往上爬
  float roll=fract(uTime*.043); float band=exp(-pow((uv.y-roll*1.3+.15)*26.,2.))*step(.7,hash11(floor(uTime*.043)+3.));
  jit+=band*(hash12(vec2(ln,fr+9.))-.35)*.003*T;
  float g=uGlitch;
  if(g>.002){
    float blk=floor(uv.y*mix(9.,26.,hash11(fr))); float h=hash12(vec2(blk,fr*.5));
    jit+=step(1.-g*.6,h)*(hash12(vec2(blk+4.,fr))-.5)*.16*g*(.35+.65*T);
    jit+=(vnoise(vec2(uv.y*40.,uTime*30.),512.)-.5)*.022*g*g;
  }
  vec2 q=vec2(uv.x+jit,uv.y);
  // 转头和跑动时的运动模糊
  float dz=texture(uDepth,q).r; vec3 P=worldAt(q,dz); vec4 pv=uPrevVP*vec4(P,1.); vec2 vel=(q-(pv.xy/pv.w*.5+.5))*uShutter;
  float vl=length(vel*vec2(asp,1.)); vel*=min(1.,.045/max(vl,1e-5));
  // 镜头边缘的色散
  vec2 fringe=c*r2*.0032*(1.+T); vec3 col=vec3(0.); float n0=ign(gl_FragCoord.xy+fr*5.3)-.5;
  if(vl>.0012){ float w=0.; for(int i=0;i<9;i++){ vec2 s=q+vel*((float(i)+n0)/8.-.5); col+=vec3(at(s+fringe).r,at(s).g,at(s-fringe).b); w+=1.; } col/=w; }
  else col=vec3(at(q+fringe).r,at(q).g,at(q-fringe).b);
  vec3 bl=texture(uBloom,q).rgb, bw=texture(uBloomWide,q).rgb;
  // 辉光：近处一圈暖的，远处一层薄的，再加很淡的横向拉丝
  vec3 streak=vec3(0.); for(int i=-3;i<=3;i++){ float k=float(i); streak+=texture(uBloomWide,q+vec2(k*.045,0.)).rgb*exp(-k*k*.18); }
  col=mix(col,bl,.16)+bw*vec3(.10,.086,.058)+streak*vec3(.010,.0105,.011);
  col*=mix(1.,smoothstep(1.35,.22,length(c*vec2(asp*.66,1.05))),.74);
  // 颗粒加在曝光之后、曲线之前，像胶片一样中间调最明显
  vec2 gp=vUv*uDst/max(1.,uDst.y/760.); float gr=(hash12(floor(gp)+fr*vec2(13.7,7.3))+hash12(floor(gp*.61)+fr*vec2(3.1,17.9))-1.);
  col*=1.+gr*(.10+.16*uGain); col+=gr*.0035*(1.+4.*uGain);
  col=film(max(col,0.)*.98);
  // 调色：暗部偏冷绿，亮部偏象牙白，整体收一点饱和
  float Y=dot(col,vec3(.2126,.7152,.0722)); col=mix(vec3(Y),col,1.04);
  col*=mix(vec3(.80,1.,1.),vec3(1.04,1.,.93),smoothstep(.015,.4,Y));
  col=pow(clamp(col,0.,1.),vec3(1./2.2)); col=mix(col,col*col*(3.-2.*col),.48);
  // —— 录像带：颜色糊一点、亮度带一点重影、很淡的扫描线 ——
  if(T>.01){
    vec2 px=vec2(1.7/uSrc.x*(uSrc.y/540.),0.); vec3 l=film(at(q-px)*.92), r=film(at(q+px)*.92); vec3 cm=film(max(col*0.+(at(q-px*2.6)+at(q-px*1.3)+at(q)+at(q+px*1.6))*.25,0.)*.92);
    float Yc=dot(col,vec3(.299,.587,.114)); float yl=pow(dot(l,vec3(.299,.587,.114)),.4545), yr=pow(dot(r,vec3(.299,.587,.114)),.4545), y0=pow(dot(film(at(q)*.92),vec3(.299,.587,.114)),.4545);
    vec3 cr=pow(cm,vec3(.4545)); vec3 chroma=cr-dot(cr,vec3(.299,.587,.114));
    vec3 own=col-Yc; col=vec3(Yc+(y0-.5*(yl+yr))*.32*T)+mix(own,mix(own,chroma,.6),T);
    vec2 cg=vec2(floor(vUv.x*uDst.x/9.),floor(vUv.y*LN/2.)); vec2 cn=hash22(cg+fr*3.1)-.5; float dk=1.-smoothstep(.0,.5,Yc);
    col+=vec3(cn.x,-.3*(cn.x+cn.y),cn.y)*.045*uGain*dk*T;
    float dr=step(.99985-.004*g,hash12(vec2(ln*1.7,fr)))*step(hash12(vec2(ln,fr+2.)),vUv.x)*step(vUv.x,hash12(vec2(ln,fr+2.))+.05+.1*g); col+=dr*.35*T;
    float sc=.5+.5*cos(vUv.y*LN*6.28318); col*=1.-.045*T*sc*smoothstep(420.,700.,uDst.y);
    col=col*(1.-.01*T)+vec3(.005,.0055,.005)*T;
  }
  col+=(hash12(gl_FragCoord.xy+fr)-.5)/255.;
  col*=1.-uFade;
  vec2 ou=vec2(vUv.x+jit*1.5,vUv.y); float od=.0004*T; vec4 oc=texture(uOsd,ou); float orr=texture(uOsd,ou-vec2(od,0.)).a, ob=texture(uOsd,ou+vec2(od,0.)).a;
  vec3 ot=oc.a>.01?oc.rgb/max(oc.a,.01):vec3(1.); col=mix(col,ot*.9,vec3(orr,oc.a,ob)*.82);
  o=vec4(clamp(col,0.,1.),1.);
}`,
      {
        uScene: { value: null },
        uBloom: { value: null },
        uBloomWide: { value: null },
        uOsd: { value: osd },
        uSrc: { value: new Vector2() },
        uDst: { value: new Vector2() },
        uDepth: this.depth,
        uInvVP: this.invVP,
        uPrevVP: { value: new Matrix4() },
        uNF: this.nf,
        uTime: { value: 0 },
        uTape: { value: 1 },
        uGlitch: { value: 0 },
        uGain: { value: 0 },
        uFade: { value: 0 },
        uExp: { value: 1 },
        uShutter: { value: 0.5 },
      },
    );
  }

  /** 换关卡时重接灯光格的贴图 */
  attach(shared: Uniforms, low: boolean): void {
    this.volume?.dispose();
    this.smooth?.dispose();
    this.combine?.dispose();
    const depth = { uDepth: this.depth, uInvVP: this.invVP, uNF: this.nf };
    this.volume = new Pass(
      /* glsl */ `${NOISE}${LIGHT}${DEPTH}
uniform vec2 uSize; uniform float uTime, uAspect, uTanF; uniform mat4 uView; out vec4 o;
vec3 viewAt(vec2 uv){ float z=lin(texture(uDepth,uv).r); return vec3((uv*2.-1.)*vec2(uAspect,1.)*uTanF*z,z); }
void main(){
  float d=texture(uDepth,vUv).r; vec3 P=worldAt(vUv,d); vec3 V=P-uCam; float len=length(V); vec3 dir=V/len;
  float n=ign(gl_FragCoord.xy);
  // —— 空气里的光：沿视线走一遍，每一步问灯光格“这儿有多亮”——
  float far=min(len,34.); vec3 s=vec3(0.); float prev=0.;
  for(int i=0;i<STEPS;i++){
    float k=(float(i)+n)/float(STEPS); float t=far*k*k*.75+far*k*.25; float dt=t-prev; prev=t; if(i==0) dt=t;
    vec3 p=uCam+dir*t; vec2 g=clamp(p.xz/uGridDim.z,vec2(.5),uGridDim.xy-.5);
    float h=clamp((p.y-.15)/1.2,0.,2.);
    float a=h<1.?mix(directAt(g,1.).a,directAt(g,2.).a,h):mix(directAt(g,2.).a,directAt(g,3.).a,h-1.);
    float under=directAt(g,0.).r; 
    float dust=.72+.56*vnoise(p.xz*.55+vec2(uTime*.035,p.y*.8-uTime*.02),512.);
    float pool=under*under; vec3 e=(a*.3+pool*.62)*uLampTint+bounceAt(g)*uBounceTint*.22;
    float dk=eaterDark(p); e*=dk*dk;
    // 手电的光柱
    vec3 fl=p-uFlashPos; float fd=length(fl); float an=acos(clamp(dot(fl/max(fd,.01),uFlashDir),-1.,1.));
    e+=uFlashColor*(exp(-an*an*85.)*.55+smoothstep(.36,.2,an)*.13)/(.7+fd*fd*.17)*smoothstep(.1,.7,fd)*.62;
#ifdef CREW
    for(int j=0;j<uMateN;j++){
      vec3 ml=p-uMatePos[j].xyz; float md=length(ml); float mc=dot(ml/max(md,.01),uMateDir[j].xyz); if(mc<.9) continue;
      float ma=acos(min(mc,1.)); float mo=mateOpen(j,ml.xz,length(ml.xz)); if(mo<=0.) continue;
      e+=MATE_TINT*uMatePos[j].w*mo*(exp(-ma*ma*85.)*.55+smoothstep(.36,.2,ma)*.13)/(.7+md*md*.17)*smoothstep(.1,.7,md)*.62;
    }
#endif
    s+=e*dust*dt*exp(-t*.036);
  }
  // —— 接触阴影 ——
  float ao=1.; float z=lin(d);
  if(z<40.){
    vec3 c=viewAt(vUv); vec2 e=1./uSize;
    vec3 dx1=viewAt(vUv+vec2(e.x,0.))-c, dx2=c-viewAt(vUv-vec2(e.x,0.)), dy1=viewAt(vUv+vec2(0.,e.y))-c, dy2=c-viewAt(vUv-vec2(0.,e.y));
    vec3 N=normalize(cross(abs(dx1.z)<abs(dx2.z)?dx1:dx2,abs(dy1.z)<abs(dy2.z)?dy1:dy2)); if(N.z>0.) N=-N;
    float occ=0.; float R=.42/(uTanF*c.z)*.5; float rot=n*6.283;
    for(int i=0;i<TAPS;i++){
      float fi=float(i); float r=sqrt((fi+.5)/float(TAPS)); float th=rot+fi*2.39996; vec2 u=vUv+vec2(cos(th)/uAspect,sin(th))*r*min(R,.12);
      vec3 q=viewAt(u)-c; float l2=dot(q,q); occ+=max(dot(q,N)-.012*c.z,0.)/(l2+.015)*smoothstep(.75,.0,sqrt(l2))*.42;
    }
    ao=clamp(1.-occ*1.9/float(TAPS),0.,1.);
  }
  o=vec4(s*vec3(.026,.0245,.0215),ao);
}`,
      { ...shared, ...depth, uSize: { value: new Vector2() }, uAspect: { value: 1 }, uTanF: { value: 1 } },
      { STEPS: low ? 9 : 18, TAPS: low ? 6 : 12, ...crewDefines(shared) },
    );
    this.smooth = new Pass(
      /* glsl */ `${DEPTH}
uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
void main(){
  float z=lin(texture(uDepth,vUv).r); vec4 s=vec4(0.); float w=0.;
  for(int i=-3;i<=3;i++){ vec2 u=vUv+uDir*float(i); float zz=lin(texture(uDepth,u).r); float k=exp(-float(i*i)*.13)*exp(-abs(zz-z)/(.05*z+.08)); s+=texture(uTex,u)*k; w+=k; }
  o=s/w;
}`,
      { ...depth, uTex: { value: null }, uDir: { value: new Vector2() } },
    );
    this.combine = new Pass(
      /* glsl */ `${NOISE}${LIGHT}${DEPTH}
uniform sampler2D uScene, uAir, uMacro; uniform mat4 uVP; uniform float uTime; uniform vec2 uSize; out vec4 o;
void main(){
  vec4 c=texture(uScene,vUv); float d=texture(uDepth,vUv).r; vec3 P=worldAt(vUv,d); vec3 V=P-uCam; float len=length(V); vec3 dir=V/len;
  vec4 air=texture(uAir,vUv);
  float ao=mix(air.a,1.,clamp(c.a,0.,1.)); vec3 col=c.rgb*mix(vec3(ao),vec3(1.),vec3(.10,.06,.0)*ao);
#ifdef REFLECT
  // 湿地毯：沿镜面方向在屏幕里找，找到什么就映出什么
  if(P.y<.012&&P.y>-.05&&len<22.){
    vec4 m=texture(uMacro,P.xz*.043), m2=texture(uMacro,P.xz*.17+.31); float wm=m.b*.8+m2.g*.2; float wet=smoothstep(.585,.66,wm);
    if(wet>.02){
      vec2 rp=vec2(vnoise(P.xz*7.,4096.),vnoise(P.xz*7.+40.,4096.))-.5; rp+=(vec2(vnoise(P.xz*41.,4096.),vnoise(P.xz*41.+9.,4096.))-.5)*.1*(1.-wet); vec3 N=normalize(vec3(rp.x*.022,1.,rp.y*.022)); vec3 R=reflect(dir,N);
      float n=ign(gl_FragCoord.xy); vec3 hit=vec3(0.); float ok=0.; float st=.12;
      for(int i=0;i<26;i++){
        st*=1.17; vec3 q=P+R*(st+st*.17*n); bool roof=q.y>2.69; if(roof) q=P+R*((2.694-P.y)/max(R.y,.01));
        vec4 s=uVP*vec4(q,1.); vec2 u=s.xy/s.w*.5+.5; if(s.w<=0.||u.x<0.||u.x>1.||u.y<0.||u.y>1.) break;
        float zs=lin(texture(uDepth,u).r); float zq=lin(s.z/s.w*.5+.5);
        if(roof){ if(abs(zq-zs)<.25+zq*.04){ vec2 e=smoothstep(0.,.1,min(u,1.-u)); vec2 w2=vec2(.0035,.011); hit=vec3(0.); for(int k=0;k<9;k++) hit+=min(texture(uScene,u+(vec2(k%3,k/3)-1.)*w2).rgb,vec3(7.))/9.; hit*=smoothstep(.3,.95,wet); ok=e.x*e.y; } break; }
        if(zq>zs-.02&&zq<zs+.35+zq*.06){ vec2 e=smoothstep(0.,.12,min(u,1.-u)); hit=min(texture(uScene,u).rgb,vec3(9.)); ok=e.x*e.y; break; }
      }
      // 反光是后加的，它挡在前面的地方要扣掉
      float infront=1.; if(uEater.w>0.){ vec2 a=uCam.xz-uEater.xy; float bb=max(dot(dir.xz,dir.xz),1e-4); float tm=-dot(a,dir.xz)/bb; if(tm>0.&&tm<len) infront=smoothstep(.16,.62,length(a+dir.xz*tm)); }
      float fr=.045+.75*pow(1.-max(-dir.y,0.),4.5); vec3 back=uBounceTint*bounceAt(clamp(P.xz/uGridDim.z,vec2(.5),uGridDim.xy-.5))*.35;
      col=col*(1.-.45*wet)+mix(back,hit,ok)*(fr*1.25+.02)*wet*eaterDark(P)*infront;
    }
  }
#endif
  col=col*exp(-len*.022)+air.rgb;
  // 它周围的黑：沿视线对一根竖着的黑雾柱求积分
  if(uEater.w>0.){
    vec2 a=uCam.xz-uEater.xy; vec2 b=dir.xz; float bb=max(dot(b,b),1e-4); float tm=clamp(-dot(a,b)/bb,0.,len);
    vec2 near=a+b*tm; float wob=vnoise(vec2(atan(near.y,near.x)*1.5+3.,uTime*.25),512.); float rr=.72+.3*wob;
    float off=dot(near,near)/(rr*rr); float th=clamp((len-tm)/1.3+.5,0.,1.);
    float od=exp(-off)*1.15*th+exp(-dot(near,near)/7.)*.55*th;
    col*=exp(-od*uEater.w);
  }
  o=vec4(col,c.a);
}`,
      { ...shared, ...depth, uScene: { value: null }, uAir: { value: null }, uVP: { value: this.vp }, uSize: { value: new Vector2() } },
      { ...(low ? {} : { REFLECT: 1 }), ...crewDefines(shared) },
    );
    this.fresh = true;
  }

  resize(r: WebGLRenderer, w: number, h: number, dw: number, dh: number, samples: number, low: boolean): void {
    this.disposeTargets();
    const gl = r.getContext() as WebGL2RenderingContext;
    const ok = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
    const max = ok && ok.length ? Math.max(...ok) : 0;
    const depthTexture = new DepthTexture(w, h, UnsignedIntType);
    depthTexture.minFilter = depthTexture.magFilter = NearestFilter;
    this.scene = new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples: Math.min(samples, max), depthBuffer: true, depthTexture });
    this.depth.value = depthTexture;
    const t = (tw: number, th: number) => new WebGLRenderTarget(Math.max(2, Math.round(tw)), Math.max(2, Math.round(th)), { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    const k = low ? 3 : 2;
    this.air = t(w / k, h / k);
    this.airB = t(w / k, h / k);
    this.lit = t(w, h);
    this.mips = [];
    this.ups = [];
    for (let i = 0; i < LEVELS; i++) {
      this.mips.push(t(w / 2 ** (i + 1), h / 2 ** (i + 1)));
      if (i < LEVELS - 1) this.ups.push(t(w / 2 ** (i + 1), h / 2 ** (i + 1)));
    }
    (this.out.uniforms.uSrc!.value as Vector2).set(w, h);
    (this.out.uniforms.uDst!.value as Vector2).set(dw, dh);
    this.fresh = true;
  }

  render(r: WebGLRenderer, cam: PerspectiveCamera, s: PostState): void {
    if (!this.volume || !this.smooth || !this.combine) return;
    this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.invVP.value.copy(this.vp).invert();
    this.nf.value.set(cam.near, cam.far);
    if (this.fresh) this.prevVP.copy(this.vp);
    this.fresh = false;

    const v = this.volume.uniforms;
    (v.uSize!.value as Vector2).set(this.air.width, this.air.height);
    v.uAspect!.value = cam.aspect;
    v.uTanF!.value = Math.tan((cam.fov * Math.PI) / 360);
    this.volume.render(r, this.air);
    const b = this.smooth.uniforms;
    b.uTex!.value = this.air.texture;
    (b.uDir!.value as Vector2).set(1.35 / this.air.width, 0);
    this.smooth.render(r, this.airB);
    b.uTex!.value = this.airB.texture;
    (b.uDir!.value as Vector2).set(0, 1.35 / this.air.height);
    this.smooth.render(r, this.air);

    const c = this.combine.uniforms;
    c.uScene!.value = this.scene.texture;
    c.uAir!.value = this.air.texture;
    this.combine.render(r, this.lit);

    const d = this.down.uniforms;
    let src = this.lit;
    d.uExp!.value = s.exposure;
    for (let i = 0; i < LEVELS; i++) {
      d.uTex!.value = src.texture;
      (d.uPx!.value as Vector2).set(1 / src.width, 1 / src.height);
      d.uFirst!.value = i === 0 ? 1 : 0;
      this.down.render(r, this.mips[i]!);
      src = this.mips[i]!;
    }
    const p = this.up.uniforms;
    for (let i = LEVELS - 2; i >= 0; i--) {
      p.uTex!.value = src.texture;
      p.uBase!.value = this.mips[i]!.texture;
      (p.uPx!.value as Vector2).set(1.1 / src.width, 1.1 / src.height);
      p.uK!.value = 0.62;
      this.up.render(r, this.ups[i]!);
      src = this.ups[i]!;
    }

    const u = this.out.uniforms;
    u.uScene!.value = this.lit.texture;
    u.uBloom!.value = this.ups[0]!.texture;
    u.uBloomWide!.value = this.ups[Math.min(2, this.ups.length - 1)]!.texture;
    (u.uPrevVP!.value as Matrix4).copy(this.prevVP);
    u.uTime!.value = s.time % 3600;
    u.uTape!.value = s.tape;
    u.uGlitch!.value = s.glitch;
    u.uGain!.value = s.gain;
    u.uFade!.value = s.fade;
    u.uExp!.value = s.exposure;
    // 快门约 1/45 秒，和帧率无关
    u.uShutter!.value = Math.min(1.1, 1 / 45 / Math.max(s.dt, 1 / 240));
    this.out.render(r, null);
    this.prevVP.copy(this.vp);
  }

  private disposeTargets(): void {
    this.scene?.depthTexture?.dispose();
    for (const t of [this.scene, this.air, this.airB, this.lit, ...this.mips, ...this.ups]) t?.dispose();
  }

  dispose(): void {
    this.disposeTargets();
    for (const p of [this.volume, this.smooth, this.combine, this.down, this.up, this.out]) p?.dispose();
  }
}

export const zero = () => new Vector3();
