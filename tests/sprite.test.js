import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mainColors, rampOf, isPlain, spritePalette, labOf, SPRITE_COLORS } from '../src/engine/sprite-colors.js';
import { linesOf, fitMachine, MACHINES } from '../src/engine/devices.js';
import { packSheet, fitCells, cleanClips, nextClip, rowsOf, nameTag, MAX_CLIPS } from '../src/io/sheet.js';

const many = (n, c, spread = 0) => Array.from({ length: n }, (_, i) => c.map(v => Math.max(0, Math.min(255, v + ((i * 7) % (2 * spread + 1)) - spread))));

test('a small pale shirt keeps its own color next to skin and several greys', () => {
  const cloth = [...many(1500, [70, 75, 69], 8), ...many(1300, [92, 94, 89], 8), ...many(700, [120, 123, 110], 8)];
  const colors = mainColors([...cloth, ...many(960, [253, 212, 182], 4), ...many(480, [222, 216, 157], 4), ...many(900, [146, 184, 49], 6)], 5);
  const near = (c) => Math.min(...colors.map(q => Math.hypot(...q.map((v, i) => v - c[i]))));
  assert.ok(near([222, 216, 157]) < 14, 'shirt'); assert.ok(near([253, 212, 182]) < 14, 'skin'); assert.ok(near([146, 184, 49]) < 14, 'hair');
});

test('a model gets no more colors than it has, and the same ones every time', () => {
  assert.equal(mainColors(many(500, [200, 40, 40]), 6).length, 1);
  assert.equal(mainColors([], 6).length, 1);
  const noise = Array.from({ length: 6000 }, (_, i) => [i * 37 % 256, i * 91 % 256, i * 53 % 256]);
  assert.equal(mainColors(noise, 8).length, 8);
  assert.deepEqual(mainColors(noise, 8), mainColors(noise, 8));
});

test('each color has three separate tones, dark to light, in 32 steps a channel', () => {
  const sum = (c) => c.reduce((a, b) => a + b), steps = new Set(Array.from({ length: 32 }, (_, i) => Math.round(i / 31 * 255)));
  for (const c of [[253, 212, 182], [255, 255, 255], [20, 20, 24], [146, 184, 49], [204, 204, 204]]) {
    const [shade, base, lit] = rampOf(c);
    assert.ok(sum(shade) < sum(base) && sum(base) < sum(lit), c.join());
    for (const v of [...shade, ...base, ...lit]) assert.ok(steps.has(v), `${c}: ${v}`);
  }
  assert.ok(isPlain([[204, 204, 204], [90, 92, 95]])); assert.ok(!isPlain([[204, 204, 204], [146, 184, 49]]));
  for (const p of Object.values(SPRITE_COLORS)) assert.equal(p.colors.length, 4, p.name);
});

test('only a sprite changes its size; other machines keep their own', () => {
  assert.equal(linesOf({ machine: 'sprite', spriteLines: 64 }), 64);
  assert.equal(linesOf({ machine: 'ps1', spriteLines: 64 }), MACHINES.ps1.lines);
  assert.deepEqual(fitMachine({ machine: 'sprite', spriteLines: 96, screen: 'flat' }, 96, 96), { lw: 96, lh: 96, cell: 1 });
});

test('sheet cells share one size, hold every frame, and keep the model in step', () => {
  const w = 40, h = 40, dot = (...at) => { const f = new Uint8ClampedArray(w * h * 4); for (const [x, y] of at) f.set([9, 8, 7, 255], (y * w + x) * 4); return f; };
  const s = packSheet([dot([10, 10], [12, 30]), dot([18, 12]), dot([14, 20])], w, h, 2);
  assert.deepEqual([s.cellW, s.cellH, s.cols, s.rows, s.w, s.h, s.cut], [16, 24, 2, 2, 32, 48, false]);
  const on = []; for (let i = 3; i < s.data.length; i += 4) if (s.data[i]) on.push([(i >> 2) % s.w, Math.floor((i >> 2) / s.w)]);
  assert.equal(on.length, 4);
  const [a, , c] = [on.find(p => p[1] < 24 && p[0] < 16), 0, on.find(p => p[1] < 24 && p[0] >= 16)];
  assert.deepEqual([c[0] - 16 - a[0], c[1] - a[1]], [8, 2], 'the second frame moved exactly as far as the model did');
  assert.ok(on.some(p => p[1] === 23), 'feet stand on the bottom of the cell');
  assert.equal(packSheet([dot([0, 5])], w, h, 1).cut, true);
  assert.equal(packSheet([dot()], w, h, 1), null);
});

const db16 = ['140c1c', '442434', '30346d', '4e4a4e', '854c30', '346524', 'd04648', '757161', '597dce', 'd27d2c', '8595a1', '6daa2c', 'd2aa99', '6dc2ca', 'dad45e', 'deeed6'].map(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)));
const girl = [[80, 84, 79], [133, 133, 105], [253, 212, 182], [146, 184, 49], [222, 216, 157], [101, 127, 37]];

test('an imported palette is the only source of color, darker to lighter for each part', () => {
  const p = spritePalette('custom', girl, { imported: db16 }), has = new Set(db16.map(String)), L = (c) => labOf(c)[0];
  assert.equal(p.own, true); assert.equal(p.ramps.length, girl.length);
  for (const c of [...p.colors, ...p.ramps.flat()]) assert.ok(has.has(String(c)), String(c));
  for (const [line, shade, base, lit] of p.ramps) assert.ok(L(line) <= L(shade) && L(shade) <= L(base) && L(base) <= L(lit));
  assert.notDeepEqual(p.ramps[2][2], p.ramps[4][2], 'skin and shirt stay apart');
  assert.notDeepEqual(p.ramps[2][2], p.ramps[3][2], 'skin and hair stay apart');
});

test('small palettes carry the light, and a missing one falls back to the model', () => {
  const [a, b, c, d] = [[10, 10, 10], [90, 90, 90], [170, 170, 170], [250, 250, 250]];
  assert.deepEqual(spritePalette('custom', girl, { imported: [d, a] }).colors, [a, a, d, d]);
  assert.deepEqual(spritePalette('custom', girl, { imported: [c, a, d] }).colors, [a, c, d, d]);
  assert.deepEqual(spritePalette('custom', girl, { imported: [c, b, a, d] }).colors, [a, b, c, d]);
  assert.deepEqual(spritePalette('custom', girl), spritePalette('own', girl));
  assert.equal(spritePalette('own', [[204, 204, 204]], { plain: true }).own, false);
});

test('the preview draws sprites as large as they fit, in whole pixels', () => {
  assert.deepEqual(fitCells(4, 40, 112, 560, 520), { cols: 4, rows: 1, scale: 3 });
  assert.deepEqual(fitCells(1, 40, 112, 560, 520), { cols: 1, rows: 1, scale: 4 });
  for (const n of [1, 4, 8]) for (const [w, h] of [[560, 520], [250, 260], [900, 520]]) {
    const f = fitCells(n, 48, 96, w, h);
    assert.ok(Number.isInteger(f.scale) && f.scale >= 1 && f.cols * f.rows >= n, `${n} in ${w}x${h}`);
  }
  assert.equal(fitCells(8, 200, 240, 250, 260).scale, 1, 'never smaller than the real thing');
});

test('a shorter animation leaves the rest of its row empty and moves nothing else', () => {
  const w = 16, h = 8, dot = (x, v) => { const f = new Uint8ClampedArray(w * h * 4); f.set([v, 0, 0, 255], (7 * w + x) * 4); return f; };
  const s = packSheet([dot(4, 1), dot(5, 2), dot(6, 3), null], w, h, 2);
  assert.deepEqual([s.cols, s.rows, s.cellW, s.cellH], [2, 2, 8, 8]);
  const cell = (c, r) => { const out = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const o = ((r * 8 + y) * s.w + c * 8 + x) * 4; if (s.data[o + 3]) out.push(s.data[o]); } return out; };
  assert.deepEqual([cell(0, 0), cell(1, 0), cell(0, 1), cell(1, 1)], [[1], [2], [3], []]);
});

test('animations on a sheet are checked when a project opens', () => {
  const ok = { anim: 1, from: 10, to: 40, frames: 8, name: 'Walk' };
  assert.deepEqual(cleanClips([ok, { ...ok, anim: -1, name: 5, extra: 1 }], 2), [ok, { ...ok, anim: -1, name: '' }]);
  for (const bad of [null, 'x', { ...ok, anim: 2 }, { ...ok, anim: 0.5 }, { ...ok, from: 40 }, { ...ok, to: 101 }, { ...ok, from: '1' }, { ...ok, frames: 500 }]) assert.deepEqual(cleanClips([bad], 2), []);
  assert.equal(cleanClips(Array(50).fill(ok), 2).length, MAX_CLIPS);
  assert.deepEqual(cleanClips(undefined, 2), []);
});

test('adding offers an animation not used yet, then the next part of this one', () => {
  const a = { anim: 0, from: 0, to: 30, frames: 4, name: 'Idle' };
  assert.deepEqual(nextClip([a], 0, 3), { anim: 1, from: 0, to: 100, frames: 4, name: '' });
  assert.deepEqual(nextClip([a], 0, 1), { anim: 0, from: 30, to: 60, frames: 4, name: '' });
  assert.deepEqual(nextClip([{ ...a, to: 100 }], 0, 1), { anim: 0, from: 0, to: 100, frames: 4, name: '' });
  assert.equal(rowsOf(1, 4), 'rows 5\u20138'); assert.equal(rowsOf(1, 1), 'row 2');
  assert.equal(nameTag([a]), ''); assert.equal(nameTag([a, { ...a, name: ' Run / Jump! ' }, { ...a, name: '' }]), 'idle-run-jump');
});
