import { BufferAttribute, BufferGeometry, Camera, GLSL3, Mesh, RawShaderMaterial, Scene, type IUniform, type WebGLRenderTarget, type WebGLRenderer } from 'three';
import { FULLSCREEN_VERT } from './glsl';

const cam = new Camera();
const tri = new BufferGeometry();
tri.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
tri.setDrawRange(0, 3);

export const HEAD = /* glsl */ `precision highp float; precision highp int; precision highp sampler2D;\n`;

/** 一次全屏绘制 */
export class Pass {
  readonly material: RawShaderMaterial;
  private readonly scene = new Scene();

  constructor(
    frag: string,
    readonly uniforms: Record<string, IUniform>,
    defines: Record<string, string | number> = {},
  ) {
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: HEAD + FULLSCREEN_VERT,
      fragmentShader: `${HEAD}in vec2 vUv;\n${frag}`,
      uniforms,
      defines,
      depthTest: false,
      depthWrite: false,
    });
    const m = new Mesh(tri, this.material);
    m.frustumCulled = false;
    this.scene.add(m);
  }

  render(r: WebGLRenderer, target: WebGLRenderTarget | null): void {
    r.setRenderTarget(target);
    r.render(this.scene, cam);
  }

  dispose(): void {
    this.material.dispose();
  }
}
