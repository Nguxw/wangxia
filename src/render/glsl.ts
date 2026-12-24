/** 所有世界材质共用的 GLSL：噪声、灯光格、手电、雾、曝光。 */

export const NOISE = /* glsl */ `
float hash11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
// 可平铺的值噪声
float vnoise(vec2 p, float per){
  vec2 i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  vec2 a=mod(i,per), b=mod(i+1.,per);
  return mix(mix(hash12(a),hash12(vec2(b.x,a.y)),f.x),mix(hash12(vec2(a.x,b.y)),hash12(b),f.x),f.y);
}
float fbm(vec2 p, float per, int oct){
  float s=0., a=.5;
  for(int i=0;i<oct;i++){ s+=a*vnoise(p,per); p*=2.; per*=2.; a*=.5; }
  return s;
}
// 可平铺的细胞噪声：x 最近距离，y 次近
vec2 cell(vec2 p, float per){
  vec2 i=floor(p), f=fract(p); vec2 d=vec2(8.);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y); vec2 o=hash22(mod(i+g,per)); float r=length(g+o-f);
    if(r<d.x){ d.y=d.x; d.x=r; } else if(r<d.y) d.y=r;
  }
  return d;
}
`;

/** 灯光格采样。墙、地、顶、摆件都从这里取光。 */
export const LIGHT = /* glsl */ `
uniform sampler2D uDirect;   // 四层横排：地面 / 墙低 / 墙中 / 墙高
uniform sampler2D uBounce;   // 反弹光
uniform sampler2D uFlow;     // 每个光照格四个方向通不通
uniform sampler2D uAO;       // 离墙远近
uniform vec4 uGridDim;       // 宽、高（格）、每格几米、层数
uniform vec3 uLampTint;
uniform vec3 uBounceTint;
uniform float uAmbient;
uniform vec4 uEater;         // xz、半径、强度
uniform vec3 uFlashPos;
uniform vec3 uFlashDir;
uniform vec3 uFlashColor;    // 已乘亮度
uniform vec3 uCam;

vec2 gridCoord(vec2 xz){
  vec2 g=xz/uGridDim.z;
  g=clamp(g,vec2(.5),uGridDim.xy-.5);
  vec2 c=floor(g); vec4 o=texelFetch(uFlow,ivec2(c),0); vec2 f=g-c-.5;
  if(f.x>0.&&o.x<.3) f.x=0.; if(f.x<0.&&o.y<.3) f.x=0.;
  if(f.y>0.&&o.z<.3) f.y=0.; if(f.y<0.&&o.w<.3) f.y=0.;
  return c+.5+f;
}
vec4 directAt(vec2 g, float layer){ return texture(uDirect,vec2((g.x+layer*uGridDim.x)/(uGridDim.x*uGridDim.w),g.y/uGridDim.y)); }
float bounceAt(vec2 g){ return texture(uBounce,g/uGridDim.xy).r; }

// 墙面照度：由三个高度的方向光重建
float wallLight(vec2 g, float y, vec3 n){
  float t=clamp((y-.15)/1.2,0.,2.);
  vec4 s=t<1.?mix(directAt(g,1.),directAt(g,2.),t):mix(directAt(g,2.),directAt(g,3.),t-1.);
  float L0=s.a; if(L0<1e-5) return 0.;
  vec2 d=s.xy/L0; float R=min(length(d),1.);
  float q=.5+.5*dot(normalize(d+1e-6),normalize(n.xz+1e-6));
  float p=1.+2.*R; float a=(1.-R)/(1.+R);
  return L0*(a+(1.-a)*(p+1.)*pow(max(q,1e-4),p))*.55;
}
float eaterDark(vec3 P){
  if(uEater.w<=0.) return 1.;
  vec2 d=P.xz-uEater.xy; float r=length(d);
  return 1.-uEater.w*(1.-smoothstep(uEater.z*.12,uEater.z,r));
}
// 任意朝向的面（摆件用）
vec3 gridLight(vec3 P, vec3 n){
  vec2 g=gridCoord(P.xz+n.xz*.2);
  float up=max(n.y,0.), side=length(n.xz);
  float e=up*directAt(g,0.).r*mix(1.,1.7,clamp(P.y/2.,0.,1.))+(side>.05?wallLight(g,P.y,n)*side:0.);
  float b=bounceAt(g);
  return (e*uLampTint+b*uBounceTint*(.75+.25*n.y))+uAmbient;
}
vec3 flashLight(vec3 P, vec3 N, vec3 V, float gloss, out vec3 spec){
  spec=vec3(0.);
  vec3 L=uFlashPos-P; float d2=dot(L,L); float d=sqrt(d2); L/=d;
  float c=dot(-L,uFlashDir);
  if(c<.6||uFlashColor.r<=0.) return vec3(0.);
  float ang=acos(clamp(c,-1.,1.));
  // 手电的光斑：中心亮、一圈暗环、外面一层散光
  float hot=exp(-ang*ang*95.);
  float ring=exp(-pow((ang-.235)*17.,2.))*.2;
  float spill=smoothstep(.62,.12,ang)*.16;
  float edge=smoothstep(.36,.27,ang)*.34;
  float m=(hot+ring+spill+edge)/(.55+d2*.17);
  float nl=max(dot(N,L),0.);
  vec3 H=normalize(L+V);
  spec=uFlashColor*m*pow(max(dot(N,H),0.),mix(8.,90.,gloss))*gloss*1.6;
  return uFlashColor*m*(nl*.92+.08);
}
// 输出线性的高动态范围颜色；曝光、空气、曲线都在后期做
vec3 finish(vec3 c, vec3 P, float glow, out float mask){ mask=glow; return clamp(c,0.,60.); }
float wallOff(){ return uGridDim.z*.5-.095; }
// 半光面上的顶灯反光：把视线反射到天花板那个高度，看那儿有没有灯
float lampGloss(vec3 P, vec3 N, vec3 V, float H){
  vec3 R=reflect(-V,N); if(R.y<.03) return 0.;
  vec2 h=P.xz+R.xz*min((H-P.y)/R.y,14.); vec2 g=clamp(h/uGridDim.z,vec2(.5),uGridDim.xy-.5);
  float a=directAt(g,3.).a; return a*a/(a+.6);
}
`;

export const FULLSCREEN_VERT = /* glsl */ `
out vec2 vUv;
void main(){ vUv=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(vUv*2.-1.,0.,1.); }
`;
