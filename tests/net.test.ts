import { describe, expect, it } from 'vitest';
import { cleanName, isCode, newCode, pickSeat, type Seat } from '../src/net/room';
import { packCard, readCard, unpackCard, widen, writeSdp, type Card } from '../src/net/rtc';
import { decodeInputs, decodeSnap, encodeInputs, encodeSnap, quantize, type Snap } from '../src/net/wire';

const card: Card = {
  kind: 'offer',
  ufrag: 'aB3+',
  pwd: 'kJ8sd/f7Hq2+LmNoPqRsTuVw',
  print: Uint8Array.from({ length: 32 }, (_, i) => (i * 37) % 256),
  spots: [
    { type: 'host', addr: '2d4b4401-db2a-4198-811d-aaa304e2ce44.local', port: 58281 },
    { type: 'host', addr: '192.168.1.23', port: 50001 },
    { type: 'srflx', addr: '2408:84f3:0:0:1:0:0:9', port: 41000 },
    { type: 'srflx', addr: '101.80.3.4', port: 9 },
  ],
};

describe('连接码', () => {
  it('压短再展开，一个字都不差', () => {
    const code = packCard(card);
    expect(code).toMatch(/^[\w-]+$/);
    expect(code.length).toBeLessThan(180);
    const back = unpackCard(code)!;
    const by = (c: Card) => [...c.spots].map((s) => `${s.type} ${s.addr} ${s.port}`).sort();
    expect({ ...back, spots: by(back), print: [...back.print] }).toEqual({ ...card, spots: by(card), print: [...card.print] });
  });

  it('写成浏览器要的格式再读回来也一样', () => {
    const back = readCard('offer', writeSdp(card));
    expect({ ...back, print: [...back.print] }).toEqual({ ...card, print: [...card.print] });
  });

  it('多复制了空格、换行、整条链接都认；残缺的、乱写的不认', () => {
    const code = packCard(card);
    expect(unpackCard(`https://nguxw.github.io/wangxia/#j=${code}`)?.pwd).toBe(card.pwd);
    expect(unpackCard(` ${code.slice(0, 40)}\n${code.slice(40)} `)?.pwd).toBe(card.pwd);
    for (const bad of ['', '你好', '123456', code.slice(0, 70), 'A'.repeat(120)]) expect(unpackCard(bad)).toBeNull();
  });

  it('回执上记着答的是哪一张', () => {
    expect(unpackCard(packCard({ ...card, kind: 'answer', to: 'aB' }))?.to).toBe('aB');
    expect(unpackCard(packCard(card))?.to).toBeUndefined();
  });
});

describe('局域网主机认得的地址', () => {
  it('浏览器藏起来的地址补上真的，端口照旧；已经有的不重复', () => {
    const wide = widen({ ...card, spots: card.spots.slice(0, 2) }, ['192.168.1.23', '192.168.1.40']);
    const at = wide.spots.map((s) => `${s.addr}:${s.port}`);
    expect(at).toContain('192.168.1.40:58281');
    expect(at).toContain('192.168.1.23:58281');
    expect(at).toContain('2d4b4401-db2a-4198-811d-aaa304e2ce44.local:58281');
    expect(new Set(at).size).toBe(at.length);
    expect(widen(card, undefined)).toEqual(card);
  });
});

describe('座位', () => {
  const seats = (...s: [token: string, name: string, online: boolean, leftAt?: number][]): Seat[] => s.map(([token, name, online, leftAt = 0], slot) => ({ slot, token, name, online, leftAt }));

  it('掉线的人回到原来的位置：先认口令，换了窗口的认名字', () => {
    const s = seats(['host', '小王', true], ['a', '阿远', false, 5], ['b', '老陈', true], ['', '', false]);
    expect(pickSeat(s, 'a', '改了名')).toBe(1);
    expect(pickSeat(s, 'zzz', '阿远')).toBe(1);
    expect(pickSeat(s, 'zzz', '新来的')).toBe(3);
  });

  it('没有空位时给走得最久的人让位；都在线就是满了；谁也坐不了房主的位置', () => {
    const s = seats(['host', '小王', true], ['a', '阿远', false, 9], ['b', '老陈', false, 4], ['c', '小满', true]);
    expect(pickSeat(s, 'n', '新来的')).toBe(2);
    for (const k of s) k.online = true;
    expect(pickSeat(s, 'n', '新来的')).toBe(-1);
    expect(pickSeat(s, 'host', '小王')).toBe(-1);
  });

  it('房间号是六位数字；名字去掉怪字符、截到八个字', () => {
    for (let i = 0; i < 50; i++) expect(isCode(newCode())).toBe(true);
    expect(cleanName(' 小\u0000王\u202e ')).toBe('小王');
    expect([...cleanName('一二三四五六七八九十')].length).toBe(8);
    expect(cleanName({})).toBe('');
  });
});

describe('线上的格式', () => {
  it('走路的输入：压过再展开，和自己这边算的用的是同一份', () => {
    const list = [0, 1, 2].map((k) => quantize({ seq: 100 + k, forward: 0.713, strafe: -0.33, yaw: 2.123456 + k, pitch: -0.4, run: k === 1, crouch: k === 2, light: true, back: k === 0 }));
    const back = decodeInputs(encodeInputs(list));
    expect(back.map(({ pitch: _, ...r }) => r)).toEqual(list.map(({ pitch: _, ...r }) => r));
    expect(decodeInputs(new Uint8Array([2, 0, 0]))).toEqual([]);
  });

  it('快照：位置差不到半厘米，坏包不会炸', () => {
    const s: Snap = {
      time: 123.4567,
      ack: 77,
      down: false,
      you: [12.345678, 90.1, 0.5, -0.5, 0.75, 0, 0.1, 0.2, 321.5],
      battery: 0.42,
      crew: [{ slot: 2, x: 33.333, z: 44.444, yaw: 1.5, pitch: -0.3, crouch: 0.5, stride: 40.25, speed: 2.2, running: true, light: true, back: true, down: false }],
      eater: { state: 'chase', x: 10, z: 20, steps: 9, prey: 2 },
      lifts: [
        { door: 1, lamp: 0.7, motion: 0, travel: 3 },
        { door: 0, lamp: 0, motion: 0.5, travel: 0 },
      ],
    };
    const b = encodeSnap(s);
    expect(b.length).toBeLessThan(140);
    const r = decodeSnap(b)!;
    expect(r.you[0]).toBe(s.you[0]);
    expect(r.eater).toMatchObject({ state: 'chase', prey: 2, steps: 9 });
    expect(Math.abs(r.crew[0]!.x - 33.333)).toBeLessThan(0.005);
    expect(r.crew[0]).toMatchObject({ slot: 2, running: true, light: true, back: true, down: false });
    expect(decodeSnap(b.slice(0, 20))).toBeNull();
    expect(decodeSnap(new Uint8Array(0))).toBeNull();
  });
});
