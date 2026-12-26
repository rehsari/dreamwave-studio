// A small MP4 writer: one H.264 track, constant frame rate, frames in display order. The index goes
// before the picture data, so the file starts playing without being read to the end.

const u16 = (v) => [(v >> 8) & 255, v & 255];
const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const str = (s) => [...s].map(c => c.charCodeAt(0));
const zeros = (n) => new Array(n).fill(0);
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

function box(type, ...parts) {
  const size = parts.reduce((n, p) => n + p.length, 8), out = new Uint8Array(size);
  out.set(u32(size), 0); out.set(str(type), 4);
  let at = 8;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);   // version 0

// samples: [{ data: Uint8Array, key: boolean }]. avcC: the encoder's own description of the stream.
export function muxMp4({ width, height, fps, avcC, samples }) {
  if (!samples.length) throw new Error('No frames to write');
  if (!avcC || !avcC.length) throw new Error('The encoder did not describe its stream');
  const tick = 512, scale = fps * tick, duration = samples.length * tick;
  const bytes = samples.reduce((n, s) => n + s.data.length, 0);
  if (bytes > 0xFFFFFF00) throw new Error('Video is too large for this writer');

  const sizes = new Uint8Array(samples.length * 4), view = new DataView(sizes.buffer);
  samples.forEach((s, i) => view.setUint32(i * 4, s.data.length));
  const keys = samples.flatMap((s, i) => s.key ? [i + 1] : []);

  const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000),
    u32(0), u16(1), zeros(32), u16(24), u16(0xFFFF),
    box('avcC', avcC), box('colr', str('nclx'), u16(1), u16(1), u16(1), [0]));   // BT.709, video range

  const moov = (offset) => box('moov',
    full('mvhd', 0, u32(0), u32(0), u32(scale), u32(duration), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
    box('trak',
      full('tkhd', 3, u32(0), u32(0), u32(1), u32(0), u32(duration), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
      box('mdia',
        full('mdhd', 0, u32(0), u32(0), u32(scale), u32(duration), u16(0x55C4), u16(0)),
        full('hdlr', 0, u32(0), str('vide'), zeros(12), str('VideoHandler\0')),
        box('minf',
          full('vmhd', 1, zeros(8)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), avc1),
            full('stts', 0, u32(1), u32(samples.length), u32(tick)),
            full('stss', 0, u32(keys.length), keys.flatMap(u32)),
            full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),   // everything in one chunk
            full('stsz', 0, u32(0), u32(samples.length), sizes),
            full('stco', 0, u32(1), u32(offset)))))));

  const ftyp = box('ftyp', str('isom'), u32(0x200), str('isomiso2avc1mp41'));
  const head = ftyp.length + moov(0).length + 8;   // the offset is fixed-width, so the size is stable
  return new Blob([ftyp, moov(head), new Uint8Array([...u32(bytes + 8), ...str('mdat')]), ...samples.map(s => s.data)], { type: 'video/mp4' });
}
