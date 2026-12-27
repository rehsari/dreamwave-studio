import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eyesAt, changed } from '../src/engine/eyes.js';
import { describe, resolve, cleanSettings, DEFAULTS } from '../src/state/project.js';

const root = new URL('../', import.meta.url);

const sample = (o, secs, fps = 200) => Array.from({ length: Math.round(secs * fps) }, (_, i) => eyesAt(i / fps, o));

test('a blink closes and opens through every stage in order, and stays rare', () => {
  for (const stages of [1, 2, 3]) {
    const seen = sample({ stages, every: 4 }, 400), steps = seen.filter((s, i) => i && s !== seen[i - 1]);
    const one = [...Array.from({ length: stages }, (_, i) => i + 1), ...Array.from({ length: stages }, (_, i) => stages - 1 - i)];
    assert.deepEqual(steps, Array.from({ length: 100 }, () => one).flat(), `${stages} stages`);
    assert.ok(seen.filter(Boolean).length / seen.length < 0.12, 'mostly open');
  }
  assert.ok(sample({ stages: 0, every: 4 }, 20).every(s => s === 0), 'no pictures, no blinking');
});

test('exported loops start and end with open eyes, blink at least once, and repeat exactly', () => {
  for (const loop of [1.5, 3, 6, 8.8, 20]) for (const every of [2, 4, 10]) {
    const o = { stages: 2, every, loop };
    assert.equal(eyesAt(0, o), 0); assert.equal(eyesAt(loop - 1e-6, o), 0, `${loop}/${every}`);
    for (const fps of [12, 15, 24]) assert.ok(sample(o, loop, fps).includes(2), `${loop}s at ${fps} fps shows closed eyes`);
    assert.deepEqual(sample(o, loop), sample(o, loop));
  }
  assert.ok(sample({ stages: 2, every: 2, loop: 1 }, 1).every(s => s === 0), 'too short for a natural blink');
});

test('the changed part of a texture is found, and tiny color noise is not a change', () => {
  const w = 20, h = 10, a = new Uint8ClampedArray(w * h * 4).fill(100), b = a.slice();
  b[0] += 20;
  assert.deepEqual(changed(a, b, w, h), { count: 0, box: null });
  for (const [x, y] of [[4, 3], [9, 6]]) b[(y * w + x) * 4] = 255;
  assert.deepEqual(changed(a, b, w, h), { count: 2, box: [4, 3, 6, 4] });
});

test('projects keep the eyes, and damaged ones open without them', () => {
  const eyes = { file: new File(['x'], 'eyes.png'), box: [10, 20, 30, 40], of: [100, 100], stages: 2 };
  const { manifest, files } = describe({ name: 'A', settings: DEFAULTS, camera: null, exportOptions: {}, assets: { model: null, backdrop: null, floor: null, eyes } });
  assert.deepEqual(resolve(manifest, files).assets.eyes, eyes);
  for (const bad of [null, {}, { ...manifest.eyes, stages: 99 }, { ...manifest.eyes, box: [90, 0, 30, 5] }, { ...manifest.eyes, box: [0, 0, 0, 5] }, { ...manifest.eyes, of: ['a', 1] }])
    assert.equal(resolve({ ...manifest, eyes: bad }, files).assets.eyes, null);
  assert.equal(cleanSettings({ eyes: 'wink', blinkEvery: 0 }).eyes, 'blink');
  assert.equal(cleanSettings({ blinkEvery: 0 }).blinkEvery, 2);
});

test('the sample character comes with a matching strip of eyes', () => {
  const m = /SAMPLE_EYES = \{ box: \[(\d+), (\d+), (\d+), (\d+)\], of: \[2048, 2048\], stages: (\d) \}/.exec(readFileSync(new URL('src/app.js', root), 'utf8'));
  const png = readFileSync(new URL('assets/glitter-eyes.png', root));
  assert.equal(png.readUInt32BE(16), m[3] * (+m[5] + 1)); assert.equal(png.readUInt32BE(20), +m[4]);
});
