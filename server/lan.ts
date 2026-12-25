/**
 * 局域网主机：把打包好的游戏发给同一个 Wi-Fi 下的设备，顺便替他们捎话。
 *
 * 一个端口两种协议：https 直接给游戏；http 先给一页说明，告诉人浏览器会拦一下、该点哪儿，
 * 再转到 https。在这台电脑上用 localhost 打开不用绕，浏览器本来就信任它。
 */
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { createServer, type Server, type Socket } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import type { TLSSocket } from 'node:tls';
import type { Cert } from './cert.ts';
import { Post } from './post.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.webp': 'image/webp',
};
const LETTER = 6000;
const DOOR = readFileSync(new URL('./door.html', import.meta.url), 'utf8');

export interface LanOptions {
  /** 打包好的目录 */
  dir: string;
  port: number;
  cert: Cert;
  /** 现在的局域网地址，随时可能变 */
  ips: () => string[];
  /** 测试用：哪些来访者算本机 */
  isHome?: (ip: string) => boolean;
  hold?: number;
}

export interface Lan {
  server: Server;
  /** 换了网络，证书要跟着换 */
  recert(c: Cert): void;
  close(): void;
}

const loopback = (ip: string) => ip === '::1' || ip.startsWith('127.');

export function createLan(o: LanOptions): Lan {
  const root = resolve(o.dir);
  const post = new Post(o.hold);
  const isHome = o.isHome ?? loopback;

  const send = (res: ServerResponse, code: number, type: string, body: string) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(body);
  };

  const mail = async (req: IncomingMessage, res: ServerResponse, url: URL, ip: string): Promise<void> => {
    if (url.pathname === '/lan/ping') return void res.writeHead(204, { 'cache-control': 'no-store' }).end();
    const q = (k: string) => url.searchParams.get(k) ?? '';
    const [room, who] = [q('room'), q('who')];
    if (!/^\d{6}$/.test(room) || !/^[a-z0-9]{1,16}$/.test(who)) return send(res, 400, 'text/plain', '');
    const box = `${room}/${who}`;
    if (url.pathname === '/lan/hear' && req.method === 'GET') {
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      const after = Number(q('after') || -1);
      if (!Number.isInteger(after)) return send(res, 400, 'text/plain', '');
      const got = await post.hear(box, after, gone.signal);
      if (gone.signal.aborted) return;
      return got ? send(res, 200, TYPES['.json']!, JSON.stringify(got)) : send(res, 503, 'text/plain', '');
    }
    if (url.pathname === '/lan/say' && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        body += part as string;
        if (body.length > LETTER) return send(res, 413, 'text/plain', '');
      }
      // 房主多半就在这台电脑上，别人眼里他的地址是局域网那个
      return send(res, 200, TYPES['.json']!, JSON.stringify({ here: post.say(box, { body, ip: loopback(ip) ? o.ips() : [ip] }) }));
    }
    send(res, 404, 'text/plain', '');
  };

  const page = (res: ServerResponse) => {
    const base = `http://${o.ips()[0] ?? 'localhost'}:${o.port}/`;
    send(res, 200, TYPES['.html']!, readFileSync(join(root, 'index.html'), 'utf8').replace('</head>', `<meta name="wangxia-lan" content="${base}" /></head>`));
  };

  const file = (req: IncomingMessage, res: ServerResponse, path: string) => {
    const at = resolve(root, `.${path}`);
    const st = at.startsWith(root + sep) ? statSync(at, { throwIfNoEntry: false }) : undefined;
    if (!st?.isFile()) return send(res, 404, 'text/plain; charset=utf-8', '没有这个文件');
    res.writeHead(200, {
      'content-type': TYPES[extname(at)] ?? 'application/octet-stream',
      'content-length': st.size,
      // 打包出来的文件名里带着内容的指纹
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(at).on('error', () => res.destroy()).pipe(res);
  };

  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://lan');
    const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    if (url.pathname.startsWith('/lan/')) return mail(req, res, url, ip);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', '');
    if (url.pathname !== '/' && url.pathname !== '/index.html') return file(req, res, decodeURIComponent(url.pathname));
    const safe = !!(req.socket as TLSSocket).encrypted || isHome(ip);
    if (safe || url.searchParams.has('plain')) return page(res);
    send(res, 200, TYPES['.html']!, DOOR);
  };
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    serve(req, res).catch(() => {
      if (!res.headersSent) send(res, 400, 'text/plain', '');
      else res.destroy();
    });
  };

  const http = createHttp(handle);
  const https = createHttps({ cert: o.cert.cert, key: o.cert.key, minVersion: 'TLSv1.2' }, handle);
  // 证书警告那一下，浏览器会先把线掐断，不算出错
  https.on('tlsClientError', (_, s) => s.destroy());

  const open = new Set<Socket>();
  const server = createServer((s) => {
    open.add(s);
    s.on('close', () => open.delete(s));
    s.on('error', () => s.destroy());
    // 第一个字节是 22 就是来谈 https 的
    s.once('data', (first) => {
      s.setTimeout(0);
      s.pause();
      s.unshift(first);
      (first[0] === 22 ? https : http).emit('connection', s);
      process.nextTick(() => s.resume());
    });
    // 连上来一句话不说的，不陪他耗着
    s.setTimeout(15_000, () => {
      if (!s.bytesRead) s.destroy();
    });
  });
  return {
    server,
    recert: (c) => https.setSecureContext({ cert: c.cert, key: c.key, minVersion: 'TLSv1.2' }),
    close: () => {
      server.close();
      for (const s of open) s.destroy();
    },
  };
}
