import { readFileSync } from 'node:fs';
import { Quaternion, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { torchOf } from '../src/render/crewlight';
import { LOOKS } from '../src/render/looks';
import { Body, TORCH_LENS, type Pose, type Rig } from '../src/render/rig';
import { readFigure } from '../src/render/suit';
import { buildLevel1 } from '../src/sim/level1';
import type { Mate } from '../src/sim/stage';

/** 只要骨架和网格，贴图在 node 里解不开，先摘掉 */
async function open(): Promise<Object3D> {
  const b = readFileSync('src/render/models/suit.glb');
  const n = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + n).toString()) as Record<string, unknown> & { extensionsUsed: string[]; extensionsRequired: string[] };
  for (const k of ['images', 'textures', 'samplers', 'materials']) delete json[k];
  json.extensionsUsed = json.extensionsRequired = ['KHR_mesh_quantization'];
  for (const m of json.meshes as { primitives: { material?: number }[] }[]) for (const p of m.primitives) delete p.material;
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  b.copy(head, 0, 0, 20);
  head.writeUInt32LE(b.length - n + text.length, 8);
  head.writeUInt32LE(text.length, 12);
  const file = Buffer.concat([head, text, b.subarray(20 + n)]);
  const { scene } = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, '');
  return scene;
}

const level = buildLevel1(11);
const still: Pose = { x: 20, z: 76.5, yaw: 0.4, pitch: -0.05, crouch: 0, stride: 0, speed: 0, lit: 1, lens: new Vector3(), wall: null, back: 0, caught: -1, rise: 1 };
const mate = (p: Pose): Mate => ({ slot: 1, name: '', x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch, crouch: p.crouch, stride: p.stride, speed: p.speed, running: false, light: true, back: false, down: false, online: true });

/** 人自己的坐标搬到世界 */
const world = (p: Pose, v: Vector3) => v.clone().applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), p.yaw + Math.PI)).add(new Vector3(p.x, 0, p.z));

function walk(body: Body, p: Pose, speed: number, step: number, seconds: number, each?: (p: Pose, k: number) => void): void {
  for (let k = 0; k < seconds * 60; k++) {
    p.speed = speed;
    p.x -= (Math.sin(p.yaw) * speed) / 60;
    p.z -= (Math.cos(p.yaw) * speed) / 60;
    p.stride += speed / 60 / step;
    torchOf(mate(p), { raycast: () => 9 } as never, p.lens, new Vector3());
    body.update(p, 1 / 60);
    each?.(p, k);
  }
}

describe('自带的防护服', () => {
  let rig: Rig;
  let scene: Object3D;
  beforeAll(async () => {
    scene = await open();
  });

  it('身高、脚底、面数、骨头都对得上', () => {
    const f = readFigure(scene, LOOKS.mate.height, 0);
    ({ rig } = f);
    f.geometry.computeBoundingBox();
    const b = f.geometry.boundingBox!;
    expect(b.min.y).toBeCloseTo(0, 3);
    expect(b.max.y).toBeCloseTo(LOOKS.mate.height, 3);
    expect(f.geometry.index!.count / 3).toBeLessThanOrEqual(20000);
    expect(rig.hands.map((h) => h.fingers.length)).toEqual([15, 15]);
    // 左手在 +x，脚尖朝 +z
    expect(rig.rest[rig.arms[0].c]!.x).toBeGreaterThan(0.2);
    expect(rig.toeZ[0]).toBeGreaterThan(0.05);
    expect(Math.max(...(f.geometry.attributes.aBone!.array as Uint8Array))).toBeLessThan(rig.names.length);
  });

  it('换一套骨头名字照样认得，缺了骨头说得出缺哪根', () => {
    scene.traverse((o) => (o.name = o.name.replace('mixamorig', '')));
    expect(readFigure(scene, 1.7, Math.PI).rig.names).toEqual(rig.names);
    scene.traverse((o) => {
      if (o.name === 'LeftForeArm') o.name = 'x';
    });
    expect(() => readFigure(scene, 1.7, 0)).toThrow('leftforearm');
  });

  it.each([
    ['走', 2.7, 1.18],
    ['跑', 5.05, 1.62],
    ['蹲着走', 1.35, 0.8],
  ])('%s：踩着的脚一动不动', (name, speed, step) => {
    const body = new Body(rig);
    const p = { ...still, crouch: name === '蹲着走' ? 1 : 0, lens: new Vector3() };
    walk(body, p, speed, step, 1);
    const last = [0, 1].map((s) => ({ ...body.foot(s as 0 | 1) }));
    let steps = 0;
    let worst = 0;
    let drift = 0;
    const ground: [Vector3 | null, Vector3 | null] = [null, null];
    walk(body, p, speed, step, 3, () => {
      for (const s of [0, 1] as const) {
        const f = { ...body.foot(s) };
        const was = last[s]!;
        if (f.u < 0 && was.u < 0) worst = Math.max(worst, Math.hypot(f.x - was.x, f.z - was.z));
        if (f.u < 0 && was.u >= 0) steps++;
        last[s] = f;
        // 真正画出来的前脚掌：从整只脚踩平到脚尖离地，钉在原处
        const ball = world(p, body.pos[rig.toes[s]]!);
        if (f.u >= 0 || f.pitch > 0.01) ground[s] = null;
        else if (!ground[s]) ground[s] = ball;
        else drift = Math.max(drift, Math.hypot(ball.x - ground[s]!.x, ball.z - ground[s]!.z));
      }
    });
    expect(worst).toBe(0);
    expect(drift).toBeLessThan(0.02);
    expect(steps).toBeGreaterThanOrEqual(Math.floor((3 * speed) / step) - 1);
  });

  it('光从手里的手电出来：灯头和光的起点对得上，走、跑、蹲、抬头低头都一样', () => {
    for (const [speed, crouch, pitch] of [[0, 0, 0], [2.7, 0, -0.5], [5.05, 0, 0.2], [1.35, 1, -0.2], [0, 0, 0.6]] as const) {
      const body = new Body(rig);
      const p = { ...still, crouch, pitch, lens: new Vector3() };
      let worst = 0;
      walk(body, p, speed, speed > 4 ? 1.62 : crouch ? 0.8 : 1.18, 2, (_, k) => {
        if (k > 40) worst = Math.max(worst, world(p, body.torch.pos.clone().addScaledVector(body.torch.dir, TORCH_LENS)).distanceTo(p.lens));
      });
      expect(worst).toBeLessThan(0.03);
    }
  });

  it('画记号时左手够到墙上', () => {
    const body = new Body(rig);
    const p = { ...still, lens: new Vector3(), wall: world(still, new Vector3(0.15, 1.5, 0.6)) };
    walk(body, p, 0, 1, 1);
    expect(body.drawing).toBeGreaterThan(0.95);
    expect(world(p, body.chalk.pos).distanceTo(p.wall)).toBeLessThan(0.02);
  });

  it('怎么折腾都不出坏数：瞬移、掉帧、被抓、醒来', () => {
    const body = new Body(rig);
    const p = { ...still, lens: new Vector3() };
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 3000; k++) {
      if (r() < 0.01) p.x += r() * 40 - 20;
      const v = r() < 0.5 ? r() * 5 : 0;
      p.speed = v;
      p.x += v / 60;
      p.stride += r() < 0.01 ? -500 : v / 80;
      p.yaw += r() < 0.05 ? r() * 6 - 3 : 0;
      p.pitch = r() * 2.6 - 1.3;
      p.crouch = r();
      p.back = r();
      p.caught = r() < 0.3 ? r() : -1;
      p.rise = r();
      p.wall = r() < 0.2 ? new Vector3(p.x + r(), r() * 2, p.z + r()) : null;
      torchOf(mate(p), level.occ, p.lens, new Vector3());
      body.update(p, r() < 0.02 ? 0 : r() * 0.2);
      expect(body.dual.every(Number.isFinite)).toBe(true);
    }
  });
});
