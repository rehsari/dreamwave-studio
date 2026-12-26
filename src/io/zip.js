// A small zip reader and writer, enough for project files. Everything is stored uncompressed: models
// and images barely shrink, and any unzip tool can take the original files back out by hand.
const LIMIT = 0xFFFFFFFF;   // sizes and offsets are 32-bit in a plain zip
const DATE = 33;            // 1 January 1980, the zip format's zero: the same project gives the same file
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', json: 'application/json' };

const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
export function crc32(u8) {
  let c = ~0;
  for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

// entries: Map of path -> Blob
export async function writeZip(entries, type = 'application/zip') {
  const parts = [], central = [];
  let offset = 0;
  for (const [path, blob] of entries) {
    const name = new TextEncoder().encode(path), crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    // The fields both headers share: version, flags (UTF-8 names), method, time, date, crc, sizes, name length.
    const common = (v, i) => {
      v.setUint16(i, 20, true); v.setUint16(i + 2, 0x0800, true); v.setUint16(i + 8, DATE, true); v.setUint32(i + 10, crc, true);
      v.setUint32(i + 14, blob.size, true); v.setUint32(i + 18, blob.size, true); v.setUint16(i + 22, name.length, true);
    };
    const local = new DataView(new ArrayBuffer(30)); local.setUint32(0, 0x04034B50, true); common(local, 4);
    const dir = new DataView(new ArrayBuffer(46)); dir.setUint32(0, 0x02014B50, true); dir.setUint16(4, 20, true); common(dir, 6); dir.setUint32(42, offset, true);
    parts.push(local.buffer, name, blob); central.push(dir.buffer, name);
    offset += 30 + name.length + blob.size;
    if (offset > LIMIT) throw new Error('This project is over 4 GB, too large for one file');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true); end.setUint16(8, entries.size, true); end.setUint16(10, entries.size, true);
  end.setUint32(12, central.reduce((n, p) => n + p.byteLength, 0), true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type });
}

// Returns a Map of path -> File. Every file is checked against its checksum, so a damaged download is
// reported here instead of turning up later as a broken model.
export async function readZip(blob) {
  const broken = () => new Error('The file is damaged or incomplete');
  const tailAt = Math.max(0, blob.size - 65557), tail = new DataView(await blob.slice(tailAt).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054B50) e--;
  if (e < 0) throw broken();
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
  if (at + size > tailAt + e) throw broken();
  const dir = new DataView(await blob.slice(at, at + size).arrayBuffer()), out = new Map();
  for (let i = 0, n = 0; n < count; n++) {
    if (i + 46 > size || dir.getUint32(i, true) !== 0x02014B50) throw broken();
    const method = dir.getUint16(i + 10, true), crc = dir.getUint32(i + 16, true), length = dir.getUint32(i + 24, true);
    const nameLen = dir.getUint16(i + 28, true), start = dir.getUint32(i + 42, true);
    if (i + 46 + nameLen > size) throw broken();
    const path = new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, nameLen));
    i += 46 + nameLen + dir.getUint16(i + 30, true) + dir.getUint16(i + 32, true);
    if (path.endsWith('/')) continue;
    if (method !== 0) throw new Error('This project was zipped again by another program. Open the original file instead');
    const head = new DataView(await blob.slice(start, start + 30).arrayBuffer());
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034B50) throw broken();
    const from = start + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = await blob.slice(from, from + length).arrayBuffer();
    if (data.byteLength !== length || crc32(new Uint8Array(data)) !== crc) throw broken();
    const name = path.split('/').pop();
    out.set(path, new File([data], name, { type: TYPES[name.split('.').pop().toLowerCase()] || '' }));
  }
  return out;
}
