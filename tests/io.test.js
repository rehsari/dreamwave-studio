import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GifWriter, quantize } from '../src/io/gif.js';
import { muxMp4 } from '../src/io/mp4.js';
import { h264Level, videoBitrate, pickVideoConfig } from '../src/io/video.js';
import { packGLTF, toGLB, baseName, extOf } from '../src/io/gltf-pack.js';
import { parsePaletteText, hexToRGB } from '../src/io/palette.js';

/* ---------- GIF ---------- */
// A plain GIF reader, written from the format rather than from the writer it checks.
function readGif(u8) {
  const u16 = (i) => u8[i] | u8[i + 1] << 8, frames = [];
  assert.equal(String.fromCharCode(...u8.subarray(0, 6)), 'GIF89a');
  let i = 13, delay = 0;
  while (u8[i] !== 0x3B) {
    if (u8[i] === 0x21) {
      if (u8[i + 1] === 0xF9) delay = u16(i + 4);
      i += 2; while (u8[i]) i += u8[i] + 1; i++;
      continue;
    }
    assert.equal(u8[i], 0x2C);
    const w = u16(i + 5), h = u16(i + 7), pal = u8.subarray(i + 10, i + 10 + 768); i += 778;
    const min = u8[i++], data = [];
    while (u8[i]) { data.push(...u8.subarray(i + 1, i + 1 + u8[i])); i += u8[i] + 1; } i++;
    const clear = 1 << min, px = []; let size = min + 1, dict = [], prev = null, acc = 0, bits = 0, p = 0;
    const reset = () => { dict = Array.from({ length: clear + 2 }, (_, k) => [k]); size = min + 1; prev = null; };
    for (;;) {
      while (bits < size) { acc |= data[p++] << bits; bits += 8; }
      const code = acc & ((1 << size) - 1); acc >>>= size; bits -= size;
      if (code === clear) { reset(); continue; }
      if (code === clear + 1) break;
      const entry = code < dict.length ? dict[code] : [...prev, prev[0]];
      for (const v of entry) px.push(v);
      if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
      if (dict.length === 1 << size && size < 12) size++;
      prev = entry;
    }
    frames.push({ w, h, delay, rgb: px.map(v => [...pal.subarray(v * 3, v * 3 + 3)]) });
  }
  return frames;
}
const image = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) d.set([...f(i % w, i / w | 0), 255], i * 4); return d; };

test('GIF frames decode to the pixels and delays that went in', () => {
  const colors = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 0, 255]];
  const gif = new GifWriter(40, 30), at = (x, y) => colors[(x >> 2) + (y >> 2) & 3];
  gif.addFrame(image(40, 30, at), 7); gif.addFrame(image(40, 30, (x, y) => at(x + 4, y)), 6);
  const f = readGif(gif.finish());
  assert.deepEqual(f.map(x => [x.w, x.h, x.delay]), [[40, 30, 7], [40, 30, 6]]);
  f[0].rgb.forEach((c, i) => assert.deepEqual(c, at(i % 40, i / 40 | 0)));
});

test('GIF survives noise, which fills and resets the code table', () => {
  let s = 1; const rnd = () => (s = s * 16807 % 2147483647) & 255;
  const src = image(160, 120, () => [rnd(), rnd(), rnd()]), gif = new GifWriter(160, 120);
  gif.addFrame(src, 5);
  const [f] = readGif(gif.finish()), { palette, indices } = quantize(src);
  assert.equal(f.rgb.length, 160 * 120);
  f.rgb.forEach((c, i) => assert.deepEqual(c, [...palette.subarray(indices[i] * 3, indices[i] * 3 + 3)]));
});

/* ---------- MP4 ---------- */
function boxes(u8, from = 0, to = u8.length) {
  const v = new DataView(u8.buffer, u8.byteOffset), out = {};
  for (let i = from; i < to;) {
    const size = v.getUint32(i), type = String.fromCharCode(...u8.subarray(i + 4, i + 8));
    assert.ok(size >= 8 && i + size <= to, `box ${type} fits its parent`);
    out[type] = { at: i, start: i + 8, end: i + size };
    if (['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl'].includes(type)) Object.assign(out[type], boxes(u8, i + 8, i + size));
    i += size;
  }
  return out;
}

test('MP4 index points at the frames, and comes before them', async () => {
  const samples = [5, 3, 9, 4].map((n, i) => ({ data: new Uint8Array(n).fill(i + 1), key: i === 0 || i === 2 }));
  const u8 = new Uint8Array(await muxMp4({ width: 864, height: 1080, fps: 30, avcC: new Uint8Array([1, 100, 0, 40]), samples }).arrayBuffer());
  const b = boxes(u8), v = new DataView(u8.buffer), stbl = b.moov.trak.mdia.minf.stbl;
  assert.ok(b.moov.at < b.mdat.at);
  assert.equal(v.getUint32(stbl.stco.start + 8), b.mdat.start);
  assert.equal(b.mdat.end - b.mdat.start, 21);
  assert.deepEqual([0, 1, 2, 3].map(i => v.getUint32(stbl.stsz.start + 12 + i * 4)), [5, 3, 9, 4]);
  assert.deepEqual([v.getUint32(stbl.stss.start + 4), v.getUint32(stbl.stss.start + 8), v.getUint32(stbl.stss.start + 12)], [2, 1, 3]);
  const mdhd = b.moov.trak.mdia.mdhd.start;
  assert.equal(v.getUint32(mdhd + 16) / v.getUint32(mdhd + 12), 4 / 30, 'four frames at 30 fps');
  assert.throws(() => muxMp4({ width: 2, height: 2, fps: 30, avcC: null, samples }), /describe/);
  assert.throws(() => muxMp4({ width: 2, height: 2, fps: 30, avcC: new Uint8Array(4), samples: [] }), /No frames/);
});

test('video settings suit the size, and a browser without WebCodecs gets null', async () => {
  assert.equal(h264Level(1280, 720), '1f');
  assert.equal(h264Level(1920, 1080), '28');
  assert.equal(h264Level(3640, 2048), '33');
  assert.ok(videoBitrate(1080, 1080, 30) > videoBitrate(720, 720, 30));
  assert.equal(await pickVideoConfig(720, 720, 30), null);
});

/* ---------- glTF ---------- */
const chunk = (glb) => { const v = new DataView(glb), n = v.getUint32(12, true); return { json: JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, n))), bin: new Uint8Array(glb, 28 + n), v }; };

test('separate .bin files are packed into one aligned GLB', () => {
  const json = { asset: { version: '2.0' }, buffers: [{ uri: 'a.bin', byteLength: 5 }, { uri: 'Sub%20dir/B.bin', byteLength: 3 }],
    bufferViews: [{ buffer: 0, byteOffset: 1, byteLength: 4 }, { buffer: 1, byteLength: 3 }] };
  const glb = packGLTF(json, new Map([['a.bin', new Uint8Array([1, 2, 3, 4, 5])], ['b.bin', new Uint8Array([7, 8, 9])]]));
  const { json: out, bin, v } = chunk(glb);
  assert.equal(v.getUint32(0, true), 0x46546C67); assert.equal(v.getUint32(8, true), glb.byteLength); assert.equal(glb.byteLength % 4, 0);
  assert.equal(out.buffers.length, 1);
  const read = (b) => [...bin.subarray(b.byteOffset || 0, (b.byteOffset || 0) + b.byteLength)];
  assert.deepEqual(out.bufferViews.map(read), [[2, 3, 4, 5], [7, 8, 9]]);
  assert.throws(() => packGLTF({ buffers: [{ uri: 'gone.bin' }] }, new Map()), /Missing file "gone.bin"/);
});

test('embedded data becomes a GLB, and a GLB is left alone', () => {
  const src = new TextEncoder().encode(JSON.stringify({ buffers: [{ uri: 'data:;base64,' + btoa('abcde'), byteLength: 5 }] })).buffer;
  const { json, bin } = chunk(toGLB(src));
  assert.equal(json.buffers[0].uri, undefined);
  assert.equal(new TextDecoder().decode(bin.subarray(0, 5)), 'abcde');
  const glb = toGLB(src); assert.equal(toGLB(glb), glb);
});

test('file names match however the system spells them', () => {
  assert.equal(baseName('C:\\tex\\Materi\u0061\u0301l.PNG'), baseName('tex/Materi%C3%A1l.png?v=2'));
  assert.equal(baseName('100%.png'), '100%.png');
  assert.equal(extOf('Model.Final.GLB'), 'glb');
});

/* ---------- palettes ---------- */
test('palettes parse from hex lists and GIMP files', () => {
  assert.deepEqual(parsePaletteText('#FF0000\n00ff00\n00ff00'), ['#ff0000', '#00ff00']);
  assert.deepEqual(parsePaletteText('GIMP Palette\nName: x\n#\n255   0  16 red\n  0 128 255 blue'), ['#ff0010', '#0080ff']);
  assert.deepEqual(parsePaletteText('JASC-PAL\r\n0100\r\n2\r\n255 0 16\r\n0 128 255\r\n'), ['#ff0010', '#0080ff']);
  assert.deepEqual(parsePaletteText(';paint.net Palette File\n;Palette Name: Decade\n;Colors: 2\nFFff0010\nFF0080ff'), ['#ff0010', '#0080ff']);
  assert.equal(parsePaletteText(Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(6, '0')).join('\n')).length, 50);
  assert.deepEqual(hexToRGB('#ff0000'), [1, 0, 0]);
});
