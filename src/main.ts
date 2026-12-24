import { Level1Sim, idleInput } from './sim/sim';
import { View } from './render/view';

import { loadFonts } from './ui/fonts';
await loadFonts();
const canvas = document.createElement('canvas');
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
document.body.style.margin = '0';
document.body.append(canvas);
const view = new View(canvas, { tape: 2, quality: 'high', touch: false });
const sim = new Level1Sim(20081114);
const bake = view.load(sim);
while (bake() < 1);
view.fade = 0;
Object.assign(window, { sim, view, idleInput });
let yaw = 0;
let pitch = 0;
Object.assign(window, {
  shot(x: number, z: number, y: number, p: number, secs = 0.5) {
    sim.player.x = x;
    sim.player.z = z;
    yaw = y;
    pitch = p;
    view.resize(innerWidth, innerHeight, devicePixelRatio);
    for (let t = 0; t < secs; t += 1 / 30) view.render(sim, { yaw, pitch, back: 0 }, { x: sim.player.x, z: sim.player.z, eye: sim.player.eye }, 1 / 30);
    return view.drawInfo;
  },
});
