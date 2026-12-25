/**
 * 给局域网主机做一张自签证书。
 *
 * 浏览器只在 https 页面里开放加密和摄像头；局域网地址拿不到正式证书，只能自己签，
 * 所以别的设备第一次打开会有一道警告，点过去就好，不用往设备里装任何东西。
 * 证书只有一层结构，直接按 DER 拼，不为这点事多装一个库。
 */
import { X509Certificate, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Cert {
  cert: string;
  key: string;
}

const DAY = 86_400_000;
/** 苹果不认超过 398 天的 */
const DAYS = 390;

function der(tag: number, ...parts: Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  const n = body.length;
  return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body]);
}
const seq = (...parts: Uint8Array[]) => der(0x30, ...parts);
const text = (tag: number, s: string) => der(tag, Buffer.from(s, 'utf8'));

function oid(s: string): Buffer {
  const [a, b, ...rest] = s.split('.').map(Number) as [number, number, ...number[]];
  const out = [a * 40 + b];
  for (const v of rest) {
    const seven = [v & 127];
    for (let n = v >>> 7; n; n >>>= 7) seven.unshift((n & 127) | 128);
    out.push(...seven);
  }
  return der(0x06, Buffer.from(out));
}

const utc = (ms: number) => text(0x17, `${new Date(ms).toISOString().replace(/\.\d+Z$/, '').replace(/[-:T]/g, '').slice(2)}Z`);
const extension = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [der(0x01, Buffer.from([0xff]))] : []), der(0x04, value));

export function makeCert(ips: readonly string[], now = Date.now()): Cert {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const algorithm = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const name = seq(der(0x31, seq(oid('2.5.4.3'), text(0x0c, 'wangxia lan'))));
  const serial = randomBytes(12);
  serial[0] = (serial[0]! & 0x3f) | 0x40;
  const body = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // v3
    der(0x02, serial),
    algorithm,
    name,
    seq(utc(now - DAY), utc(now + DAYS * DAY)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(
      0xa3,
      seq(
        extension('2.5.29.19', true, seq()), // 不是用来签别人的
        extension('2.5.29.15', true, der(0x03, Buffer.from([7, 0x80]))),
        extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),
        extension('2.5.29.17', false, seq(text(0x82, 'localhost'), ...ips.map((ip) => der(0x87, Buffer.from(ip.split('.').map(Number)))))),
      ),
    ),
  );
  const whole = seq(body, algorithm, der(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  const lines = whole.toString('base64').match(/.{1,64}/g)!.join('\n');
  return { cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
}

function good(c: Cert, ips: readonly string[], now: number): boolean {
  try {
    const x = new X509Certificate(c.cert);
    return x.checkPrivateKey(createPrivateKey(c.key)) && Date.parse(x.validTo) > now + 7 * DAY && ips.every((ip) => x.checkIP(ip));
  } catch {
    return false;
  }
}

/** 上次那张还能用就接着用：换一张，每台设备都得重新点一遍警告 */
export function loadCert(dir: string, ips: readonly string[], now = Date.now()): Cert {
  const [certAt, keyAt] = [join(dir, 'cert.pem'), join(dir, 'key.pem')];
  try {
    const old = { cert: readFileSync(certAt, 'utf8'), key: readFileSync(keyAt, 'utf8') };
    if (good(old, ips, now)) return old;
  } catch {
    /* 第一次 */
  }
  const c = makeCert(ips, now);
  mkdirSync(dir, { recursive: true });
  writeFileSync(certAt, c.cert);
  writeFileSync(keyAt, c.key, { mode: 0o600 });
  return c;
}
