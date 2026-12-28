import qrcode from 'qrcode-generator';
import { graphemes } from './text.js';
import { HopPayError } from './pay/hop-pay.js';

/** What the largest QR code holds at error correction M. A long name and message in emoji can be more than that. */
export const QR_MAX_BYTES = 2331;

export interface Qr {
  n: number;
  svg: string;
  isDark(r: number, c: number): boolean;
}

/** One QR as an inline SVG string (white card with a 4-module quiet zone, merged horizontal runs). */
export function makeQr(text: string, label = 'QR code'): Qr {
  if (new TextEncoder().encode(text).length > QR_MAX_BYTES) throw new HopPayError('too_long', 'more than a QR code holds', null);
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (qr.isDark(r, c)) {
        const s = c;
        while (c < n && qr.isDark(r, c)) c++;
        d += `M${s + 4} ${r + 4}h${c - s}v1h-${c - s}z`;
      } else c++;
    }
  }
  const t = n + 8;
  const safe = label.replace(/[<>&"]/g, '');
  const svg = `<svg viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges" role="img" aria-label="${safe}"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  return { n, svg, isDark: (r, c) => qr.isDark(r, c) };
}

export interface PngText {
  name: string;
  amount: string;
  scheme: string;
  made: string;
  check: string;
  /** set for a sample: the marker printed across the top of the picture, in the reader's language */
  sample?: string;
}

/** `s` broken into lines that fit: at spaces, and a word wider than the picture (Japanese and Chinese have no spaces) per character. Nothing is dropped. */
export function wrapLines(s: string, fits: (x: string) => boolean): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + w : w;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) {
      out.push(line);
      line = '';
    }
    if (fits(w)) {
      line = w;
      continue;
    }
    for (const g of graphemes(w)) {
      if (!line || fits(line + g)) line += g;
      else {
        out.push(line);
        line = g;
      }
    }
  }
  if (line) out.push(line);
  return out;
}

/** `parts` with a dot between them, on as few lines as they fit on. A line ends between two parts; one that is wider than the picture by itself is broken like any text. */
export function joinLines(parts: string[], fits: (x: string) => boolean): string[] {
  const out: string[] = [];
  let line = '';
  for (const p of parts.filter(Boolean)) {
    const next = line ? line + '  ·  ' + p : p;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) out.push(line);
    const own = fits(p) ? [p] : wrapLines(p, fits);
    line = own.pop() ?? '';
    out.push(...own);
  }
  if (line) out.push(line);
  return out;
}

const FACE = 'px Inter, system-ui, sans-serif';

const toPng = (cv: HTMLCanvasElement): Promise<Blob> => new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'));

/** The PNG people share: the code, then the receiver name and amount PRINTED under it. */
export function qrPng(text: string, t: PngText): Promise<Blob> {
  return toPng(qrCanvas(text, t));
}

/**
 * One PNG with several codes under each other (Split a bill: every person's code in one picture to send to the group),
 * each with its own name and amount printed under it, and a title line on top.
 */
export function qrSheetPng(title: string, cards: { text: string; t: PngText }[]): Promise<Blob> {
  const parts = cards.map((c) => qrCanvas(c.text, c.t));
  // ten under each other, then the next column: a browser gives no picture at all when a canvas gets too tall
  const ROWS = 10, gap = 16, cols = Math.max(1, Math.ceil(parts.length / ROWS));
  const colW = Math.max(380, ...parts.map((p) => p.width)), W = cols * colW;
  const colH = (c: number) => parts.slice(c * ROWS, (c + 1) * ROWS).reduce((h, p) => h + p.height + gap, 0);
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d')!;
  g.font = '700 22' + FACE;
  const lines = wrapLines(title, (s: string) => g.measureText(s).width <= W - 32);
  const head = 28 + lines.length * 28;
  cv.width = W;
  cv.height = head + Math.max(0, ...Array.from({ length: cols }, (_, c) => colH(c)));
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cv.width, cv.height);
  g.textAlign = 'center';
  g.fillStyle = '#12141a';
  g.font = '700 22' + FACE;
  lines.forEach((l, i) => g.fillText(l, W / 2, 36 + i * 28));
  let y = head;
  parts.forEach((p, i) => {
    if (i % ROWS === 0) y = head;
    g.drawImage(p, Math.floor(i / ROWS) * colW + Math.round((colW - p.width) / 2), y);
    y += p.height + gap;
  });
  return toPng(cv);
}

function qrCanvas(text: string, t: PngText): HTMLCanvasElement {
  const q = makeQr(text);
  const cell = 8,
    pad = 4 * cell,
    side = q.n * cell + pad * 2,
    W = Math.max(side, 380);
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d')!;
  const fits = (s: string) => g.measureText(s).width <= W - 32;
  // a sample carries its marker in a band above the code, wrapped to the width
  g.font = '700 18' + FACE;
  const band = t.sample ? wrapLines(t.sample, fits) : [];
  // The lines under the code. Whoever gets the picture reads there who and how much, so nothing is cut: what does not
  // fit on one line goes on the next, and the picture grows.
  g.font = '700 24' + FACE;
  const name = wrapLines(t.name, fits);
  g.font = '500 17' + FACE;
  const small = [joinLines([t.amount, t.scheme, t.made], fits), wrapLines(t.check, fits)];
  const capH = 26 + (name.length - 1) * 30 + small.reduce((h, ls) => h + 6 + ls.length * 24, 0) + 24;
  const bandH = band.length ? band.length * 24 + 20 : 0,
    H = bandH + side + capH;
  cv.width = W;
  cv.height = H;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.textAlign = 'center';
  if (band.length) {
    g.fillStyle = '#b91c1c';
    g.fillRect(0, 0, W, bandH);
    g.fillStyle = '#fff';
    g.font = '700 18' + FACE;
    band.forEach((line, i) => g.fillText(line, W / 2, 10 + 18 + i * 24));
  }
  g.fillStyle = '#000';
  const ox = Math.round((W - side) / 2) + pad;
  const oy = bandH + pad;
  for (let r = 0; r < q.n; r++) for (let c = 0; c < q.n; c++) if (q.isDark(r, c)) g.fillRect(ox + c * cell, oy + r * cell, cell, cell);
  let y = bandH + side + 26;
  g.fillStyle = '#12141a';
  g.font = '700 24' + FACE;
  name.forEach((l, i) => g.fillText(l, W / 2, y + i * 30));
  y += (name.length - 1) * 30;
  g.fillStyle = '#566074';
  g.font = '500 17' + FACE;
  for (const ls of small) {
    y += 6;
    for (const l of ls) g.fillText(l, W / 2, (y += 24));
  }
  return cv;
}
