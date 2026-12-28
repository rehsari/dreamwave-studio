import test from 'node:test';
import assert from 'node:assert/strict';
import { facing, asepriteJson, godotFrames } from '../src/io/engine-files.js';

const sheet = (o = {}) => ({ w: 128, h: 384, cellW: 32, cellH: 48, cols: 4, rows: 8, dirs: 4, angle: 0,
  clips: [{ name: 'Walk', frames: 4, fps: 5 }, { name: ' Jump / Up! ', frames: 2, fps: 4 }], ...o });

test('rows are named by the way the model looks on screen', () => {
  const rows = (dirs, angle) => Array.from({ length: dirs }, (_, d) => facing(d, dirs, angle));
  assert.deepEqual(rows(4), ['down', 'right', 'up', 'left']);
  assert.deepEqual(rows(8).slice(0, 3), ['down', 'down-right', 'right']);
  assert.deepEqual(rows(4, -Math.PI / 2), ['right', 'up', 'left', 'down'], 'a view from the side starts there');
  assert.deepEqual(rows(4, 0.2), rows(4), 'a slightly turned camera still counts as the front');
  for (const a of [-3, -1, Math.PI / 8, 2, 7]) assert.equal(new Set(rows(8, a)).size, 8);
});

test('the data file describes every frame and leaves out the empty cells', () => {
  const j = JSON.parse(asepriteJson(sheet(), 'a.png')), { frameTags } = j.meta;
  assert.deepEqual(Object.keys(j.frames), Array.from({ length: 24 }, (_, i) => String(i)));
  assert.deepEqual(frameTags.map(t => t.name), ['walk-down', 'walk-right', 'walk-up', 'walk-left', 'jump-up-down', 'jump-up-right', 'jump-up-up', 'jump-up-left']);
  let next = 0; for (const t of frameTags) { assert.equal(t.from, next); next = t.to + 1; }     // no gaps, no overlaps
  assert.equal(next, 24);
  assert.deepEqual([j.frames[0].duration, j.frames[16].duration], [200, 250]);
  assert.deepEqual(j.frames[18].frame, { x: 0, y: 240, w: 32, h: 48 }, 'the third frame of a two-frame animation is on the next row');
  for (const { frame: f } of Object.values(j.frames)) assert.ok(f.x + f.w <= 128 && f.y + f.h <= 384);
  assert.deepEqual([j.meta.image, j.meta.grid.cellWidth, j.meta.rows.length], ['a.png', 32, 8]);
});

test('names stay unique, and a single direction adds nothing to them', () => {
  const clips = [{ name: 'Run', frames: 1, fps: 1 }, { name: 'run!', frames: 1, fps: 1 }, { name: '???', frames: 1, fps: 1 }];
  const j = JSON.parse(asepriteJson(sheet({ dirs: 1, clips }), 'a.png'));
  assert.deepEqual(j.meta.frameTags.map(t => t.name), ['run', 'run-2', 'animation']);
});

test('the Godot file has what the engine asks for, and every part it mentions', () => {
  const t = godotFrames(sheet(), 'a.png');
  assert.match(t, /^\[gd_resource type="SpriteFrames" load_steps=26 format=3\]\n/);
  assert.match(t, /\[ext_resource type="Texture2D" path="a\.png" id="1"\]/);
  const made = [...t.matchAll(/\[sub_resource type="AtlasTexture" id="(\w+)"\]/g)].map(m => m[1]), used = [...t.matchAll(/SubResource\("(\w+)"\)/g)].map(m => m[1]);
  assert.equal(made.length, 24); assert.deepEqual(used, made); assert.equal(new Set(made).size, 24);
  for (const key of ['frames', 'loop', 'name', 'speed']) assert.equal(t.split(`"${key}": `).length - 1, 8, key);
  for (const key of ['texture', 'duration']) assert.equal(t.split(`"${key}": `).length - 1, 24, key);
  assert.match(t, /"name": &"walk-down",\n"speed": 5\.000/);
});
