import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { addText, readText } from '../src/io/png.js';
import { putLook, getLook, describeLook, presetOf } from '../src/state/look.js';
import { DEFAULTS } from '../src/state/project.js';
import { PRESETS, COMBOS, LOOK_KEYS } from '../src/state/settings.js';

const icon = new Blob([readFileSync(new URL('../assets/icon-32.png', import.meta.url))]);
const bytes = async (b) => new Uint8Array(await b.arrayBuffer());
// Chunk list and decompressed pixels, read from the format rather than from the code it checks.
async function open(blob) {
  const b = Buffer.from(await blob.arrayBuffer()), types = [], idat = [];
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i), t = b.toString('latin1', i + 4, i + 8); types.push(t); if (t === 'IDAT') idat.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  return { types, pixels: inflateSync(Buffer.concat(idat)) };
}

test('a look goes into a PNG and comes back, and the picture is untouched', async () => {
  const S = { ...DEFAULTS, ...COMBOS.Handheld, engine: 'chain', bg: '#123456', customPal: ['#ff00aa', '#001122'], floor: 'checker' };
  const png = await putLook(icon, S), look = await getLook(png);
  for (const k of LOOK_KEYS) assert.deepEqual(look[k], S[k], k);
  const before = await open(icon), after = await open(png);
  assert.deepEqual(after.types, ['IHDR', 'iTXt', ...before.types.slice(1)]);
  assert.deepEqual(after.pixels, before.pixels);
  for (const [n, p] of Object.entries(PRESETS)) assert.equal(presetOf(await getLook(await putLook(icon, { ...DEFAULTS, ...p }))), n);
  assert.equal(presetOf(S), 'custom');
});

test('only the look is written: nothing about the model, its place or its files', () => {
  const { look } = JSON.parse(describeLook({ ...DEFAULTS, posX: 5, projectName: 'secret', anim: 3 }));
  assert.deepEqual(Object.keys(look).sort(), [...LOOK_KEYS].sort());
  for (const k of ['posX', 'anim', 'framing', 'projectName']) assert.ok(!(k in look), k);
});

test('ordinary, damaged and hostile pictures are handled', async () => {
  assert.equal(await getLook(icon), null);
  assert.equal(await getLook(new Blob(['not a picture'])), null);
  assert.equal(await getLook(new Blob([])), null);
  const good = await bytes(await putLook(icon, DEFAULTS));
  const bent = good.slice(); bent[90] ^= 1;
  assert.equal(await getLook(new Blob([bent])), null, 'a damaged note is ignored');
  for (const n of [40, 60, 200]) assert.equal(await getLook(new Blob([good.slice(0, n)])), null, 'cut short at ' + n);
  const huge = good.slice(); new DataView(huge.buffer).setUint32(33, 0xFFFFFFF0);
  assert.equal(await getLook(new Blob([huge])), null);
  for (const t of ['{', 'null', '7', '{"format":1}', '{"format":1,"look":null}']) assert.equal(await getLook(await addText(icon, 'DreamWave_Studio', t)), null, t);
  const odd = await getLook(await addText(icon, 'DreamWave_Studio', '{"format":1,"look":{"pixel":1e9,"bg":"url(x)","posX":9,"machine":"nope"}}'));
  assert.equal(odd.pixel, 14); assert.equal(odd.bg, DEFAULTS.bg); assert.equal(odd.machine, DEFAULTS.machine); assert.ok(!('posX' in odd));
  await assert.rejects(getLook(await addText(icon, 'DreamWave_Studio', '{"format":2,"look":{}}')), /newer version/);
});

test('text keeps every character, and other notes in the file are left alone', async () => {
  const two = await addText(await addText(icon, 'Comment', 'é ☂ 猫'), 'DreamWave', 'near miss');
  assert.equal(await readText(two, 'Comment'), 'é ☂ 猫');
  assert.equal(await getLook(two), null);
  await assert.rejects(addText(new Blob(['x']), 'Comment', 'y'), /Not a PNG/);
});
