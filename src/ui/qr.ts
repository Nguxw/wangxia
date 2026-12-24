/** 二维码：画出来，和用摄像头扫回来。两个库都是用到才下载 */

export async function drawQr(text: string): Promise<string> {
  const { renderSVG } = await import('uqr');
  return renderSVG(text, { ecc: 'L', border: 2, blackColor: '#14130f', whiteColor: '#e9e0c4' });
}

interface Detector {
  detect(src: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = { new (o: { formats: string[] }): Detector; getSupportedFormats?(): Promise<string[]> };

export const canScan = (): boolean => !!navigator.mediaDevices?.getUserMedia;

/** 打开摄像头找二维码。hit 返回 true 就收工；返回一个关掉摄像头的函数 */
export async function scan(video: HTMLVideoElement, hit: (text: string) => boolean): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
  let on = true;
  const stop = () => {
    on = false;
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play().catch(() => {});

  const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  const native = Ctor && (await Ctor.getSupportedFormats?.().catch((): string[] => []))?.includes('qr_code') ? new Ctor({ formats: ['qr_code'] }) : null;
  const canvas = document.createElement('canvas');
  const look = async (): Promise<string[]> => {
    if (!video.videoWidth) return [];
    if (native) return (await native.detect(video)).map((r) => r.rawValue);
    const { default: jsQR } = await import('jsqr');
    const k = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * k);
    canvas.height = Math.round(video.videoHeight * k);
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    c.drawImage(video, 0, 0, canvas.width, canvas.height);
    const d = c.getImageData(0, 0, canvas.width, canvas.height);
    const r = jsQR(d.data, d.width, d.height);
    return r ? [r.data] : [];
  };
  const loop = async (): Promise<void> => {
    if (!on) return;
    for (const t of await look().catch(() => [] as string[])) {
      if (on && hit(t)) return stop();
    }
    if (on) window.setTimeout(() => void loop(), 160);
  };
  void loop();
  return stop;
}
