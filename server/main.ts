/** npm run lan：在这台电脑上开一局，同一个 Wi-Fi 下的设备都能进来 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encode } from 'uqr';
import { loadCert } from './cert.ts';
import { createLan } from './lan.ts';
import { addresses, vpnOn } from './net.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const dir = here('../dist');
const keep = here('../.lan');
const args = process.argv.slice(2).join(' ');
const port = Number(/--port[ =](\d+)/.exec(args)?.[1] ?? process.env.PORT ?? 4173);

/** 浏览器自己拉黑的端口（Fetch 标准里的名单，1024 以上的部分），开在上面谁也打不开 */
const BANNED = [1719, 1720, 1723, 2049, 3659, 4045, 4160, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080];

const tty = process.stdout.isTTY;
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const red = (s: string) => (tty ? `\x1b[38;5;203m${s}\x1b[0m` : s);

/** 一个字放上下两格，颜色写死黑白，深色浅色的终端都扫得出来 */
function qr(text: string): string {
  const m = encode(text, { ecc: 'L', border: 2 }).data;
  const out: string[] = [];
  for (let y = 0; y < m.length; y += 2)
    out.push(`  ${m[y]!.map((top, x) => `\x1b[38;5;${top ? 16 : 231};48;5;${m[y + 1]?.[x] ? 16 : 231}m▀`).join('')}\x1b[0m`);
  return out.join('\n');
}

/** macOS 防火墙开着的时候，第一次会弹窗问要不要放行 */
function firewall(): Promise<string> {
  if (process.platform === 'win32') return Promise.resolve('Windows 第一次会问要不要允许 Node.js 访问网络，勾上“专用网络”，点允许。');
  if (process.platform !== 'darwin') return Promise.resolve('');
  return new Promise((done) => {
    const ask = (flag: string, then: (out: string) => void) => execFile('/usr/libexec/ApplicationFirewall/socketfilterfw', [flag], (_, out) => then(String(out)));
    ask('--getglobalstate', (on) => {
      if (!/State = [12]/.test(on)) return done('');
      ask('--getblockall', (all) =>
        done(
          /State = 2/.test(on) || /block all.*enabled/i.test(all)
            ? '这台 Mac 的防火墙设成了“阻止所有传入连接”，别人进不来。到 系统设置 → 网络 → 防火墙 → 选项 里关掉这一项。'
            : '这台 Mac 开着防火墙。弹窗问“要不要允许 node 接受传入网络连接”时点允许；点错了就到 系统设置 → 网络 → 防火墙 → 选项 里，把 node 改成“允许传入连接”。',
        ),
      );
    });
  });
}

async function hello(ips: readonly string[]): Promise<void> {
  const say = (s = '') => console.log(s);
  say();
  say(`  ${red(bold('往下'))}　局域网主机`);
  say();
  say(`  这台电脑打开　${bold(`http://localhost:${port}`)}`);
  if (!ips.length) {
    say();
    say('  这台电脑现在没连上 Wi-Fi 或网线，别的设备进不来。连上以后这里会自己更新。');
    return;
  }
  const url = `http://${ips[0]!}:${port}`;
  say(`  别的设备打开　${bold(url)}`);
  if (ips.length > 1) say(dim(`  打不开就换这个　${ips.slice(1).map((ip) => `http://${ip}:${port}`).join('　')}`));
  if (tty) {
    say();
    say(qr(`${url}/`));
  }
  say();
  say('  别的设备要和这台电脑在同一个 Wi-Fi 里。扫码或输地址，照页面上写的点两下就进去。');
  say('  这台电脑点“开房间”，别人点“加入房间”，输房间号。');
  for (const w of [await firewall(), vpnOn() ? '这台电脑开着 VPN。别人连不上时，先把 VPN 关掉再试。' : '']) if (w) say(`  ${w}`);
  say(dim('  这个窗口别关。要停就按 Ctrl+C。'));
  say();
}

if (!existsSync(`${dir}/index.html`)) {
  console.error('还没打包。用 npm run lan 启动，它会先打包。');
  process.exit(1);
}

if (BANNED.includes(port)) {
  console.error(`浏览器不许打开 ${port} 这个端口。换一个：npm run lan -- --port 4173`);
  process.exit(1);
}

let ips = addresses();
const lan = createLan({ dir, port, cert: loadCert(keep, ips), ips: () => ips });
lan.server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 已经有人在用。换一个：npm run lan -- --port ${port + 1}` : e.message);
  process.exit(1);
});
lan.server.listen(port, '0.0.0.0', () => void hello(ips));

// 换了 Wi-Fi，地址就变了：证书跟着换，重新报一遍
setInterval(() => {
  const now = addresses();
  if (now.join() === ips.join()) return;
  ips = now;
  lan.recert(loadCert(keep, ips));
  void hello(ips);
}, 5000);
