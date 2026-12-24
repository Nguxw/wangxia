import { Game } from './game';
import { UI } from './story/text';
import { loadFonts } from './ui/fonts';
import './ui/style.css';

const host = document.getElementById('app')!;

function sorry(): void {
  host.innerHTML = '';
  const p = document.createElement('p');
  p.textContent = UI.noWebgl;
  p.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;margin:0;padding:24px;text-align:center;line-height:1.8';
  host.append(p);
}

// 字体慢也不挡着进游戏，但屏幕上的字要用它画，先等一小会儿
await Promise.race([loadFonts(), new Promise((r) => setTimeout(r, 2500))]);

if (!document.createElement('canvas').getContext('webgl2')) sorry();
else {
  try {
    const game = new Game(host).listen();
    // 自动化试玩用：地址后面加 ?debug 才有
    if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { __wx: game });
  } catch (e) {
    console.error(e);
    sorry();
  }
}
