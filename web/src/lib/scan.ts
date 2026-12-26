/* Read the text of a QR code from a picture the person picks (a photo or screenshot of their printed QRIS).
   Everything happens in this tab: the browser's own BarcodeDetector when it has one, otherwise jsQR, loaded only
   when this is used. Returns '' when no QR code is found. */

const MAX_SIDE = 1600; // a phone photo is scaled down first: faster, and jsQR does not need more

export async function readQrFromFile(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  try {
    const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(s: ImageBitmap): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (BD) {
      try {
        const found = await new BD({ formats: ['qr_code'] }).detect(bmp);
        if (found[0]?.rawValue) return found[0].rawValue;
      } catch {
        /* not supported for this picture or format: fall through to jsQR */
      }
    }
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return '';
    g.drawImage(bmp, 0, 0, w, h);
    const { default: jsQR } = await import('jsqr');
    return jsQR(g.getImageData(0, 0, w, h).data, w, h)?.data ?? '';
  } finally {
    bmp.close();
  }
}
