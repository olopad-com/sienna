/** How large a picture is, from its first bytes, so that a gallery can be laid out before anything is loaded. */
import fsp from 'node:fs/promises';

export interface Size {
  width: number;
  height: number;
}

const HEAD = 64 << 10;

export async function imageSize(file: string): Promise<Size | null> {
  let handle: fsp.FileHandle | null = null;
  try {
    handle = await fsp.open(file);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD), 0, HEAD, 0);
    const found = sizeIn(buffer.subarray(0, bytesRead));
    return found && found.width > 0 && found.height > 0 ? found : null;
  } catch {
    return null; // Cut short, or gone.
  } finally {
    await handle?.close();
  }
}

function sizeIn(head: Buffer): Size | null {
  if (head.length < 12) return null;
  const word = (at: number, length: number): string => head.toString('latin1', at, at + length);
  if (word(1, 3) === 'PNG') return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  if (word(0, 3) === 'GIF') return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
  if (word(0, 2) === 'BM') return { width: head.readInt32LE(18), height: Math.abs(head.readInt32LE(22)) };
  if (word(0, 4) === 'RIFF' && word(8, 4) === 'WEBP') return webp(head, word(12, 4));
  if (head.readUInt16BE(0) === 0xffd8) return jpeg(head);
  return svg(head.toString('utf8', 0, 4000));
}

function webp(head: Buffer, type: string): Size | null {
  if (type === 'VP8 ') return { width: head.readUInt16LE(26) & 0x3fff, height: head.readUInt16LE(28) & 0x3fff };
  if (type === 'VP8L') {
    const bits = head.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return type === 'VP8X' ? { width: head.readUIntLE(24, 3) + 1, height: head.readUIntLE(27, 3) + 1 } : null;
}

function jpeg(head: Buffer): Size | null {
  let turned = false;
  for (let at = 2; at + 9 < head.length; ) {
    if (head[at] !== 0xff) return null;
    const marker = head[at + 1] ?? 0;
    const length = head.readUInt16BE(at + 2);
    // Start of frame, in any of its kinds; c4, c8 and cc are something else.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const [height, width] = [head.readUInt16BE(at + 5), head.readUInt16BE(at + 7)];
      return turned ? { width: height, height: width } : { width, height };
    }
    if (marker === 0xe1) turned = liesOnItsSide(head.subarray(at + 4, at + 2 + length));
    at += 2 + length;
  }
  return null;
}

/** Phones store a picture as the sensor saw it, and a note on how to turn it. */
function liesOnItsSide(exif: Buffer): boolean {
  if (exif.toString('latin1', 0, 4) !== 'Exif') return false;
  const tiff = exif.subarray(6);
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const short = (at: number): number => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < short(start); i++) if (short(start + 2 + i * 12) === 0x0112) return short(start + 10 + i * 12) >= 5;
  return false;
}

function svg(text: string): Size | null {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!tag) return null;
  const box = /\bviewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(tag);
  if (box) return { width: Number(box[1]), height: Number(box[2]) };
  const side = (name: string): number => Number(new RegExp(`\\b${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`, 'i').exec(tag)?.[1] ?? 0);
  return { width: side('width'), height: side('height') };
}
