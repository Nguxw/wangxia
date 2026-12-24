/**
 * 所有贴图都是进游戏时在显卡上画出来的，不下载图片。
 * 每种材质给出 height(uv) 和 albedo(uv, h)，法线由高度差求出。
 */
import { LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { NOISE } from './glsl';
import { Pass } from './pass';

export interface Surface {
  /** rgb 反照率（线性开方存），a 粗糙度 */
  color: Texture;
  /** xy 法线，z 高度，a 凹处遮蔽 */
  normal: Texture;
  dispose(): void;
}

const WALLPAPER = /* glsl */ `
// 一张 1.05 米见方。竖条纹之间夹着一列小叶子，印得有点糊
float leaf(vec2 p){ // p 以花心为原点，单位约等于花的大小
  p.x=abs(p.x);
  float stem=smoothstep(.05,.02,p.x)*step(-.9,p.y)*step(p.y,.75);
  vec2 q=p-vec2(.0,.1); float a=atan(q.x,q.y); float r=length(q);
  float l=0.;
  for(int i=0;i<3;i++){ vec2 c=vec2(.26,.42-float(i)*.42); vec2 d=p-c; d=mat2(.76,-.64,.64,.76)*d; l=max(l,smoothstep(1.,.8,length(d/vec2(.32,.13)))); }
  float tip=smoothstep(1.,.75,length((p-vec2(0.,.8))/vec2(.13,.26)));
  return max(max(stem,l),tip);
}
float motif(vec2 uv){
  vec2 g=uv*vec2(7.,7.); float col=floor(g.x); g.y+=mod(col,2.)*.5;
  vec2 f=fract(g)-.5; f+= (hash22(vec2(col,mod(floor(g.y),7.)))-.5)*.02;
  float m=leaf(f*vec2(2.9,2.3));
  float x=fract(uv.x*7.);
  float s=max(smoothstep(.018,.008,abs(x-.035)),smoothstep(.018,.008,abs(x-.965)))*.9;
  s=max(s,smoothstep(.008,.004,abs(x-.075))*.5); s=max(s,smoothstep(.008,.004,abs(x-.925))*.5);
  float wear=.62+.5*fbm(uv*9.,9.,4);
  return max(m,s)*clamp(wear,0.,1.);
}
float seam(vec2 uv){ float x=fract(uv.x*2.+.02); return smoothstep(.006,.001,min(x,1.-x)); }
float height(vec2 uv){
  float fib=fbm(uv*vec2(260.,40.),260.,2)*.35+vnoise(uv*340.,340.)*.35;
  float bub=smoothstep(.62,.85,fbm(uv*5.+3.,5.,3))*.7;
  return .4+fib*.22+motif(uv)*.16+bub*.5-seam(uv)*.8;
}
vec4 albedo(vec2 uv, float h){
  vec3 base=vec3(.735,.615,.285);
  vec3 ink=vec3(.565,.435,.165);
  float m=motif(uv);
  vec3 c=mix(base,ink,m*.95);
  c*=.93+.14*fbm(uv*6.,6.,4);
  c*=1.-.45*seam(uv);
  c*=.95+.1*vnoise(uv*300.,300.);
  return vec4(c,.72+.12*m);
}`;

const CARPET = /* glsl */ `
float height(vec2 uv){
  vec2 w=uv+ (vec2(vnoise(uv*30.,30.),vnoise(uv*30.+9.,30.))-.5)*.012;
  vec2 c=cell(w*120.,120.); float loop=1.-smoothstep(0.,.75,c.x);
  float clump=fbm(uv*16.,16.,3);
  return loop*.65+clump*.45+vnoise(uv*260.,260.)*.18;
}
vec4 albedo(vec2 uv, float h){
  vec2 w=uv+ (vec2(vnoise(uv*30.,30.),vnoise(uv*30.+9.,30.))-.5)*.012;
  float id=hash12(mod(floor(w*120.),120.)+3.);
  vec3 c=mix(vec3(.335,.255,.105),vec3(.505,.405,.19),clamp(h*.85,0.,1.));
  c*=.8+.4*id;
  c*=.9+.2*fbm(uv*5.+5.,5.,4);
  return vec4(c,.93);
}`;

const CEILING = /* glsl */ `
// 一张就是一块 0.6 米的矿棉板，板缝在材质里另画
float holes(vec2 uv){
  vec2 a=cell(uv*46.,46.); float s=smoothstep(.2,.1,a.x)*step(.35,hash12(mod(floor(uv*46.),46.)));
  vec2 p=uv*vec2(17.,17.); p+=(vec2(fbm(uv*12.,12.,3),fbm(uv*12.+4.,12.,3))-.5)*1.9;
  vec2 b=cell(p*vec2(1.,2.4),17.*1.); float crack=smoothstep(.085,.02,b.y-b.x)*smoothstep(.48,.62,fbm(uv*7.+2.,7.,3));
  return max(s*.8,crack);
}
float height(vec2 uv){ return .8-holes(uv)*.7+vnoise(uv*190.,190.)*.1+fbm(uv*14.,14.,3)*.14; }
vec4 albedo(vec2 uv, float h){
  vec3 c=vec3(.74,.685,.51);
  c*=1.-.62*holes(uv); c*=.93+.13*fbm(uv*8.,8.,4);
  return vec4(c,.95);
}`;

/** 低频噪声，给世界里的水渍、脏污、磨损用。四个通道是四种尺度 */
const MACRO = /* glsl */ `
out vec4 o;
void main(){
  vec2 u=vUv;
  float a=fbm(u*4.,4.,6);
  float b=fbm(u*8.+vec2(3.1,7.7),8.,6);
  vec2 w=u+(vec2(fbm(u*4.+1.,4.,4),fbm(u*4.+5.,4.,4))-.5)*.35;
  float c=fbm(w*5.,5.,6);
  float d=fbm(u*vec2(24.,3.),24.,5);
  o=vec4(a,b,c,d);
}`;

function bake(r: WebGLRenderer, body: string, size: number, relief: number, aniso: number): Surface {
  const make = () => {
    const t = new WebGLRenderTarget(size, size, {
      format: RGBAFormat,
      type: UnsignedByteType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      anisotropy: aniso,
    });
    return t;
  };
  const a = make();
  const b = make();
  const pa = new Pass(`${NOISE}${body}\nout vec4 o; void main(){ vec4 c=albedo(vUv,height(vUv)); o=vec4(sqrt(c.rgb),c.a); }`, {});
  const pb = new Pass(
    `${NOISE}${body}\nout vec4 o; void main(){ float e=1./${size.toFixed(1)}; float h=height(vUv);
     float x=height(fract(vUv+vec2(e,0.)))-height(fract(vUv-vec2(e,0.))); float y=height(fract(vUv+vec2(0.,e)))-height(fract(vUv-vec2(0.,e)));
     vec3 n=normalize(vec3(-x*${relief.toFixed(2)},-y*${relief.toFixed(2)},1.)); o=vec4(n.xy*.5+.5,h,clamp(.45+h*.75,0.,1.)); }`,
    {},
  );
  pa.render(r, a);
  pb.render(r, b);
  pa.dispose();
  pb.dispose();
  return {
    color: a.texture,
    normal: b.texture,
    dispose: () => {
      a.dispose();
      b.dispose();
    },
  };
}

export interface TextureSet {
  wall: Surface;
  floor: Surface;
  ceiling: Surface;
  macro: Texture;
  dispose(): void;
}

export function bakeTextures(r: WebGLRenderer, size: number): TextureSet {
  const aniso = Math.min(8, r.capabilities.getMaxAnisotropy());
  const wall = bake(r, WALLPAPER, size, 3.2, aniso);
  const floor = bake(r, CARPET, size, 4.5, aniso);
  const ceiling = bake(r, CEILING, size / 2, 3.5, aniso);
  const macro = new WebGLRenderTarget(512, 512, { depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping });
  const p = new Pass(`${NOISE}${MACRO}`, {});
  p.render(r, macro);
  p.dispose();
  r.setRenderTarget(null);
  return {
    wall,
    floor,
    ceiling,
    macro: macro.texture,
    dispose: () => {
      wall.dispose();
      floor.dispose();
      ceiling.dispose();
      macro.dispose();
    },
  };
}
