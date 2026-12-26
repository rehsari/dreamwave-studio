// Reading file names and packing .gltf parts into one in-memory GLB. No DOM, no three.js.

// Turn a .gltf JSON whose main buffer is an embedded data: URI into an in-memory GLB,
// so nothing is fetched through data:/blob: URLs (some hosts block those).
export function toGLB(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0x67 && u8[1] === 0x6C && u8[2] === 0x54 && u8[3] === 0x46) return buf; // already "glTF" binary
  const json = JSON.parse(new TextDecoder().decode(u8));
  let bin = null;
  const b0 = json.buffers && json.buffers[0];
  if (b0 && typeof b0.uri === 'string' && b0.uri.startsWith('data:')) {
    const s = atob(b0.uri.slice(b0.uri.indexOf(',') + 1));
    bin = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
    delete b0.uri; b0.byteLength = bin.length;
  }
  let jb = new TextEncoder().encode(JSON.stringify(json));
  const jPad = (4 - (jb.length % 4)) % 4;
  const bPad = bin ? (4 - (bin.length % 4)) % 4 : 0;
  const jLen = jb.length + jPad, bLen = bin ? bin.length + bPad : 0;
  const total = 12 + 8 + jLen + (bin ? 8 + bLen : 0);
  const out = new ArrayBuffer(total), dv = new DataView(out), o8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jLen, true); dv.setUint32(16, 0x4E4F534A, true);
  o8.set(jb, 20); o8.fill(0x20, 20 + jb.length, 20 + jLen);
  if (bin) { const p = 20 + jLen; dv.setUint32(p, bLen, true); dv.setUint32(p + 4, 0x004E4942, true); o8.set(bin, p + 8); }
  return out;
}

export const extOf = (n) => (n.split('.').pop() || '').toLowerCase();
// Both sides of the dropped-file lookup go through this, so a reference and a file name only have
// to agree on the base name. NFC matters on macOS, which hands over file names in NFD: an accented
// "Materiál.png" would otherwise never match the NFC spelling inside the model.
export const baseName = (u) => {
  let n = String(u).split(/[\\/]/).pop().split('?')[0];
  try { n = decodeURIComponent(n); } catch { /* a literal % in the name is not an escape */ }
  return n.toLowerCase().normalize('NFC');
};

// Pack a .gltf (JSON) and its separate .bin files into one in-memory GLB, so nothing is fetched by URL.
export function packGLTF(json, fileBytes) {
  const parts = [], offsets = [];
  let total = 0;
  (json.buffers || []).forEach((b, i) => {
    let bytes;
    if (typeof b.uri === 'string' && b.uri.startsWith('data:')) {
      const s = atob(b.uri.slice(b.uri.indexOf(',') + 1)); bytes = new Uint8Array(s.length);
      for (let k = 0; k < s.length; k++) bytes[k] = s.charCodeAt(k);
    } else if (typeof b.uri === 'string') {
      bytes = fileBytes.get(baseName(b.uri));
      if (!bytes) throw new Error(`Missing file "${b.uri}". Drop it together with the .gltf.`);
    } else throw new Error('This .gltf has a buffer with no file.');
    total = Math.ceil(total / 4) * 4; offsets[i] = total; parts.push([total, bytes]); total += bytes.length;
  });
  const bin = new Uint8Array(Math.ceil(total / 4) * 4);
  for (const [off, bytes] of parts) bin.set(bytes, off);
  (json.bufferViews || []).forEach(v => { v.byteOffset = (v.byteOffset || 0) + offsets[v.buffer]; v.buffer = 0; });
  json.buffers = json.buffers && json.buffers.length ? [{ byteLength: bin.length }] : [];
  let jb = new TextEncoder().encode(JSON.stringify(json));
  const jLen = Math.ceil(jb.length / 4) * 4, hasBin = json.buffers.length > 0;
  const out = new ArrayBuffer(12 + 8 + jLen + (hasBin ? 8 + bin.length : 0)), dv = new DataView(out), o8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jLen, true); dv.setUint32(16, 0x4E4F534A, true); o8.set(jb, 20); o8.fill(0x20, 20 + jb.length, 20 + jLen);
  if (hasBin) { const p = 20 + jLen; dv.setUint32(p, bin.length, true); dv.setUint32(p + 4, 0x004E4942, true); o8.set(bin, p + 8); }
  return out;
}
