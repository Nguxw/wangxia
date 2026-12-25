// 图标：从一张截图里裁出手轮。node client/tools/icon.mjs <截图.png>（用本机 Chrome 的无头画布）
import { createRequire } from 'node:module'; import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('../../package.json', import.meta.url)), { chromium } = require('playwright-core');
const b = await chromium.launch({ channel: 'chrome', headless: true }), p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
const img = readFileSync(process.argv[2]).toString('base64');
await p.setContent(`<body style="margin:0;background:transparent"><canvas id=c width=1024 height=1024></canvas>`);
await p.evaluate(async (s) => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const g = document.getElementById('c').getContext('2d');
  g.beginPath(); g.roundRect(100, 100, 824, 824, 186); g.clip(); g.drawImage(i, 760, 372, 430, 430, 100, 100, 824, 824);
  const r = g.createRadialGradient(512, 512, 220, 512, 512, 620); r.addColorStop(0, 'rgba(0,0,0,0)'); r.addColorStop(1, 'rgba(0,0,0,.72)'); g.fillStyle = r; g.fillRect(0, 0, 1024, 1024); }, img);
writeFileSync(new URL('../assets/ui/icon.png', import.meta.url), await p.locator('#c').screenshot({ omitBackground: true })); await b.close();
