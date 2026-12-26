// Reads and writes a note inside a PNG. The format has a place for text (an iTXt chunk) that every
// viewer skips, so the picture itself is not changed in any way.
import { crc32 } from './zip.js';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_TEXT = 65536;
const isPng = (u8) => u8.length > 33 && SIGNATURE.every((b, i) => u8[i] === b);
const latin = (u8) => String.fromCharCode(...u8);

export async function addText(blob, key, text) {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  if (!isPng(u8)) throw new Error('Not a PNG');
  // key, end of key, not compressed, method, no language, no translated key, then the text as UTF-8
  const body = new TextEncoder().encode('iTXt' + key + '\0\0\0\0\0' + text);
  const chunk = new Uint8Array(body.length + 8), v = new DataView(chunk.buffer);
  v.setUint32(0, body.length - 4); chunk.set(body, 4); v.setUint32(body.length + 4, crc32(body));
  const at = 8 + 25;   // straight after the header, which always comes first and is always this long
  return new Blob([u8.subarray(0, at), chunk, u8.subarray(at)], { type: 'image/png' });
}

// The text stored under key, or null when there is none, it is damaged, or the file is no PNG.
export async function readText(blob, key) {
  if (!isPng(new Uint8Array(await blob.slice(0, 64).arrayBuffer()))) return null;
  const u8 = new Uint8Array(await blob.arrayBuffer()), v = new DataView(u8.buffer);
  for (let i = 8; i + 12 <= u8.length;) {
    const length = v.getUint32(i), type = latin(u8.subarray(i + 4, i + 8)), end = i + 8 + length;
    if (end + 4 > u8.length || type === 'IEND') return null;
    if (type === 'iTXt' && length <= MAX_TEXT && latin(u8.subarray(i + 8, i + 9 + key.length)) === key + '\0') {
      if (crc32(u8.subarray(i + 4, end)) !== v.getUint32(end) || u8[i + 9 + key.length] !== 0) return null;
      let p = i + 11 + key.length;                                  // past the two compression bytes
      for (let ends = 0; ends < 2 && p < end; p++) if (!u8[p]) ends++;   // past language and translated key
      return new TextDecoder().decode(u8.subarray(p, end));
    }
    i = end + 4;
  }
  return null;
}
