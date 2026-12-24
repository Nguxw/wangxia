import hand from './fonts/hand.woff2?url';
import pixel from './fonts/pixel.woff2?url';

/** 两个字体都是子集，加起来几十 KB */
export async function loadFonts(): Promise<void> {
  const list = [new FontFace('WxPixel', `url(${pixel})`), new FontFace('WxHand', `url(${hand})`)];
  await Promise.allSettled(
    list.map(async (f) => {
      document.fonts.add(await f.load());
    }),
  );
}
