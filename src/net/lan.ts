/**
 * 这个页面是不是从“局域网主机”（npm run lan）打开的。是的话，牵线走那台电脑自己，不碰外网。
 * 主机发首页时会多写一行 meta；线上的页面没有这一行，一切照旧。
 */
const said = typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name="wangxia-lan"]')?.content;

/** 别的设备该打开的地址，斜杠结尾 */
export const LAN: string | null = said || null;

/** 浏览器只在 https 和本机地址上给加密用；没有它，就不能把话交给公共中转去捎 */
export const canMeet = !!LAN || !!globalThis.crypto?.subtle;
