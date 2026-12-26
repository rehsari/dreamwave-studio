/* ---------- GIF encoder (GIF89a, per-frame median-cut palette, LZW) ---------- */
// Growable byte buffer. Writing the file into a Uint8Array instead of a plain array keeps peak
// memory near the finished GIF's size rather than one boxed array slot per byte.
class ByteSink {
  constructor(capacity) { this.buf = new Uint8Array(Math.max(1 << 16, capacity | 0)); this.len = 0; }
  room(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap); next.set(this.buf.subarray(0, this.len)); this.buf = next;
  }
  u8(v) { this.room(1); this.buf[this.len++] = v & 255; }
  u16(v) { this.room(2); this.buf[this.len++] = v & 255; this.buf[this.len++] = (v >> 8) & 255; }
  bytes(src, from = 0, to = src.length) { this.room(to - from); this.buf.set(src.subarray(from, to), this.len); this.len += to - from; }
  ascii(s) { this.room(s.length); for (let i = 0; i < s.length; i++) this.buf[this.len++] = s.charCodeAt(i); }
  toUint8Array() { return this.buf.slice(0, this.len); }
}
export class GifWriter {
  constructor(w, h) {
    this.w = w; this.h = h;
    const o = this.out = new ByteSink(w * h);
    o.ascii('GIF89a'); o.u16(w); o.u16(h); o.u8(0x00); o.u8(0); o.u8(0);         // no global color table
    o.u8(0x21); o.u8(0xFF); o.u8(0x0B); o.ascii('NETSCAPE2.0');
    o.u8(0x03); o.u8(0x01); o.u16(0); o.u8(0x00);                               // loop forever
  }
  addFrame(rgba, delayCs) {
    const { palette, indices } = quantize(rgba);
    const o = this.out;
    o.u8(0x21); o.u8(0xF9); o.u8(0x04); o.u8(0x04); o.u16(delayCs); o.u8(0); o.u8(0x00);  // graphic control: no disposal
    o.u8(0x2C); o.u16(0); o.u16(0); o.u16(this.w); o.u16(this.h); o.u8(0x87);   // local table, 256 colors
    o.bytes(palette);                                                           // zero-filled to 768 bytes
    lzw(indices, 8, o);
  }
  finish() { this.out.u8(0x3B); return this.out.toUint8Array(); }
}
export function quantize(rgba) {
  // 15-bit histogram, median cut to <=256 boxes, then map every pixel to its box color
  const n = rgba.length / 4, hist = new Uint32Array(32768), key = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const k = ((rgba[i * 4] >> 3) << 10) | ((rgba[i * 4 + 1] >> 3) << 5) | (rgba[i * 4 + 2] >> 3);
    key[i] = k; hist[k]++;
  }
  const used = []; for (let k = 0; k < 32768; k++) if (hist[k]) used.push(k);
  const ch = (k, c) => c === 0 ? (k >> 10) & 31 : c === 1 ? (k >> 5) & 31 : k & 31;
  let boxes = [used];
  while (boxes.length < 256) {
    let bi = -1, best = 0, bc = 0;
    boxes.forEach((bx, i) => {
      if (bx.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 31, hi = 0; for (const k of bx) { const v = ch(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
        const score = (hi - lo) * Math.log2(bx.length + 1);
        if (hi > lo && score > best) { best = score; bi = i; bc = c; }
      }
    });
    if (bi < 0) break;
    const bx = boxes[bi].sort((a, b) => ch(a, bc) - ch(b, bc));
    let total = 0; for (const k of bx) total += hist[k];
    let acc = 0, cut = 1; for (let i = 0; i < bx.length - 1; i++) { acc += hist[bx[i]]; if (acc >= total / 2) { cut = i + 1; break; } cut = i + 1; }
    boxes.splice(bi, 1, bx.slice(0, cut), bx.slice(cut));
  }
  const palette = new Uint8Array(768), lut = new Uint8Array(32768);
  boxes.forEach((bx, i) => {
    let r = 0, g = 0, bl = 0, t = 0;
    for (const k of bx) { const wgt = hist[k]; r += ch(k, 0) * wgt; g += ch(k, 1) * wgt; bl += ch(k, 2) * wgt; t += wgt; lut[k] = i; }
    palette[i * 3] = Math.round(r / t * 255 / 31); palette[i * 3 + 1] = Math.round(g / t * 255 / 31); palette[i * 3 + 2] = Math.round(bl / t * 255 / 31);
  });
  const indices = new Uint8Array(n); for (let i = 0; i < n; i++) indices[i] = lut[key[i]];
  return { palette, indices };
}
function lzw(indices, minSize, out) {
  out.u8(minSize);
  const clear = 1 << minSize, eoi = clear + 1;
  let size = minSize + 1, next = eoi + 1, table = new Map();
  const block = new Uint8Array(255); let blockLen = 0, acc = 0, bits = 0;
  const flush = () => { out.u8(blockLen); out.bytes(block, 0, blockLen); blockLen = 0; };
  const emit = (code) => {
    acc |= code << bits; bits += size;
    while (bits >= 8) { block[blockLen++] = acc & 255; acc >>>= 8; bits -= 8; if (blockLen === 255) flush(); }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k, code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); table = new Map(); next = eoi + 1; size = minSize + 1; }
    else { if (next >= (1 << size)) size++; table.set(key, next++); }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bits > 0) { block[blockLen++] = acc & 255; if (blockLen === 255) flush(); }
  if (blockLen) flush();
  out.u8(0);
}
