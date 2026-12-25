import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { connect as tls } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadCert, makeCert } from './cert.ts';
import { createLan, type Lan } from './lan.ts';
import { addresses, vpnOn } from './net.ts';
import { Post } from './post.ts';

const DAY = 86_400_000;
const tmp = mkdtempSync(join(tmpdir(), 'wangxia-lan-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('证书', () => {
  const now = Date.UTC(2026, 11, 25);

  it('写明这台电脑的每个地址，自己签自己，有效期在苹果认的范围里', () => {
    const c = makeCert(['192.168.1.23', '10.0.0.200'], now);
    const x = new X509Certificate(c.cert);
    expect(x.checkIP('192.168.1.23')).toBe('192.168.1.23');
    expect(x.checkIP('10.0.0.200')).toBe('10.0.0.200');
    expect(x.checkIP('10.0.0.201')).toBeUndefined();
    expect(x.checkHost('localhost')).toBe('localhost');
    expect(x.verify(x.publicKey)).toBe(true);
    expect(x.ca).toBe(false);
    const span = Date.parse(x.validTo) - Date.parse(x.validFrom);
    expect(span).toBeLessThan(398 * DAY);
    expect(Date.parse(x.validFrom)).toBeLessThan(now);
  });

  it('重启接着用同一张；换了地址、快到期、文件坏了才重做', () => {
    const dir = join(tmp, 'keep');
    const a = loadCert(dir, ['192.168.1.23'], now);
    expect(loadCert(dir, ['192.168.1.23'], now + 30 * DAY)).toEqual(a);
    expect(loadCert(dir, [], now)).toEqual(a);
    const b = loadCert(dir, ['192.168.1.24'], now);
    expect(b.cert).not.toBe(a.cert);
    const c = loadCert(dir, ['192.168.1.24'], now + 386 * DAY);
    expect(c.cert).not.toBe(b.cert);
    writeFileSync(join(dir, 'key.pem'), '坏了');
    expect(loadCert(dir, ['192.168.1.24'], now + 386 * DAY).cert).not.toBe(c.cert);
  });
});

describe('这台电脑的地址', () => {
  const at = (address: string, internal = false): NetworkInterfaceInfo[] => [{ address, netmask: '255.255.255.0', family: 'IPv4', mac: '', internal, cidr: null }];

  it('只报别人连得到的，Wi-Fi 和网线排前面', () => {
    const all = { lo0: at('127.0.0.1', true), utun4: at('10.10.9.1'), bridge100: at('192.168.64.1'), docker0: at('172.17.0.1'), other: at('192.168.9.9'), en5: at('169.254.3.3'), en0: at('192.168.1.23') };
    expect(addresses(all)).toEqual(['192.168.1.23', '192.168.9.9']);
    expect(addresses({ 'vEthernet (WSL)': at('172.20.0.1'), WLAN: at('192.168.1.5') })).toEqual(['192.168.1.5']);
    expect(addresses({ lo0: at('127.0.0.1', true) })).toEqual([]);
  });

  it('认得出开着 VPN', () => {
    expect(vpnOn({ en0: at('192.168.1.23'), utun4: at('10.10.9.1') })).toBe(true);
    expect(vpnOn({ en0: at('192.168.1.23'), utun0: [] })).toBe(false);
  });
});

describe('捎话', () => {
  const stay = new AbortController().signal;

  it('刚来的立刻回一次；之后有信才回，回过的不再给', async () => {
    const p = new Post(60);
    expect(p.say('a', { body: '早了', ip: [] })).toBe(false);
    expect(await p.hear('a', -1, stay)).toEqual({ n: 0, mail: [] });
    const later = p.hear('a', 0, stay);
    expect(p.say('a', { body: '一', ip: ['192.168.1.9'] })).toBe(true);
    expect(await later).toEqual({ n: 1, mail: [{ body: '一', ip: ['192.168.1.9'] }] });
    // 没说收到了，就再给一遍
    expect((await p.hear('a', 0, stay))!.mail.length).toBe(1);
    expect(await p.hear('a', 1, stay)).toEqual({ n: 1, mail: [] });
  });

  it('主机重启过，编号对不上也收得到；同一个人再来，旧的那个先放走', async () => {
    const p = new Post(5000);
    const old = p.hear('a', 57, stay);
    const fresh = p.hear('a', 0, stay);
    expect(await old).toEqual({ n: 0, mail: [] });
    p.say('a', { body: '一', ip: [] });
    expect((await fresh)!.mail.length).toBe(1);
  });

  it('信箱开不完', async () => {
    const p = new Post(10);
    for (let i = 0; i < 200; i++) await p.hear(`w${i}`, -1, stay);
    expect(await p.hear('w200', -1, stay)).toBeNull();
  });
});

describe('局域网主机', () => {
  let lan: Lan;
  let port = 0;
  let home = false;
  const dir = join(tmp, 'site');

  beforeAll(async () => {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<html><head></head><body>游戏</body></html>');
    writeFileSync(join(dir, 'assets/a.js'), 'let a');
    writeFileSync(join(tmp, 'secret.txt'), '不给看');
    const ips = ['192.168.1.23'];
    lan = createLan({ dir, port: 4173, cert: makeCert(ips), ips: () => ips, isHome: () => home, hold: 3000 });
    await new Promise<void>((ok) => lan.server.listen(0, '127.0.0.1', ok));
    port = (lan.server.address() as AddressInfo).port;
  });
  afterAll(() => lan.close());

  type Got = { status: number; head: IncomingHttpHeaders; body: string };
  const ask = (kind: 'http' | 'https', path: string, body?: string) =>
    new Promise<Got>((ok, no) => {
      const o = { host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', rejectUnauthorized: false, agent: false as const };
      const r = (kind === 'https' ? httpsRequest : httpRequest)(o, (res) => {
        let s = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (s += d));
        res.on('end', () => ok({ status: res.statusCode!, head: res.headers, body: s }));
      });
      r.on('error', no);
      r.end(body);
    });

  it('同一个端口：http 先给说明页，https 和本机直接给游戏', async () => {
    const door = await ask('http', '/');
    expect(door.body).toContain('进去');
    expect(door.body).not.toContain('wangxia-lan');
    const game = '<meta name="wangxia-lan" content="http://192.168.1.23:4173/" />';
    expect((await ask('https', '/')).body).toContain(game);
    expect((await ask('https', '/index.html?debug')).body).toContain(game);
    expect((await ask('http', '/?plain')).body).toContain(game);
    home = true;
    expect((await ask('http', '/')).body).toContain(game);
    home = false;
  });

  it('只给打包目录里的文件', async () => {
    const a = await ask('http', '/assets/a.js');
    expect([a.status, a.body, a.head['content-type']]).toEqual([200, 'let a', 'text/javascript; charset=utf-8']);
    for (const p of ['/../secret.txt', '/..%2fsecret.txt', '/assets/../../secret.txt', '/assets', '/没有', '/%00', '/%zz']) {
      const r = await ask('http', encodeURI(p).replace(/%25/g, '%'));
      expect(r.status, p).toBeGreaterThanOrEqual(400);
      expect(r.body).not.toContain('不给看');
    }
  });

  it('一边走 http、一边走 https，话也捎得到；房主在本机，寄出去的是局域网地址', async () => {
    const box = '/lan/hear?room=123456&who=host';
    expect((await ask('http', '/lan/say?room=123456&who=host', '早了')).body).toBe('{"here":false}');
    expect(JSON.parse((await ask('http', `${box}&after=-1`)).body)).toEqual({ n: 0, mail: [] });
    const wait = ask('http', `${box}&after=0`);
    expect((await ask('https', '/lan/say?room=123456&who=host', '你好')).body).toBe('{"here":true}');
    expect(JSON.parse((await wait).body)).toEqual({ n: 1, mail: [{ body: '你好', ip: ['192.168.1.23'] }] });
    // 别的房间听不见
    expect((await ask('http', '/lan/say?room=123457&who=host', '你好')).body).toBe('{"here":false}');
  });

  it('乱来的不理', async () => {
    for (const q of ['', '?room=12345&who=host', '?room=123456&who=../x', '?room=123456&who=host&after=x']) expect((await ask('http', `/lan/hear${q}`)).status).toBe(400);
    expect((await ask('http', '/lan/say?room=123456&who=host', 'x'.repeat(7000)).catch(() => ({ status: 413 }))).status).toBe(413);
    expect((await ask('http', '/', '')).status).toBe(405);
    expect((await ask('http', '/lan/ping')).status).toBe(204);
  });

  it('换了 Wi-Fi，证书当场换成新地址的，不用重启', async () => {
    const shown = () =>
      new Promise<X509Certificate>((ok, no) => {
        const s = tls({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
          ok(s.getPeerX509Certificate()!);
          s.end();
        }).on('error', no);
      });
    expect((await shown()).checkIP('192.168.1.23')).toBeTruthy();
    lan.recert(makeCert(['10.0.0.7']));
    expect((await shown()).checkIP('10.0.0.7')).toBeTruthy();
    expect((await ask('https', '/lan/ping')).status).toBe(204);
  });

  it('来路不明的字节弄不垮它', async () => {
    for (const bytes of [Buffer.from([22, 3, 1, 0, 5, 1, 2, 3]), Buffer.from('乱七八糟\r\n\r\n')])
      await new Promise<void>((done) => {
        const s = connect(port, '127.0.0.1', () => s.end(bytes));
        s.on('close', () => done()).on('error', () => {}).resume();
      });
    expect((await ask('https', '/lan/ping')).status).toBe(204);
  });
});
