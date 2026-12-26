import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { orbitByKey } from '../src/engine/orbit-keys.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, a + ' is not ' + b));
const far = (p, t = [0, 0, 0]) => Math.hypot(...p.map((v, i) => v - t[i]));

test('arrow keys orbit around the target, and opposite keys cancel out', () => {
  const from = [1, 2, 5], target = [0.5, 1, 0], go = (k, p) => orbitByKey(k, p, target, 1, 20);
  for (const [a, b] of [['ArrowLeft', 'ArrowRight'], ['ArrowUp', 'ArrowDown'], ['+', '-']]) near(go(b, go(a, from)), from);
  for (const k of ['ArrowLeft', 'ArrowUp']) assert.ok(Math.abs(far(go(k, from), target) - far(from, target)) < 1e-9);
  assert.ok(go('ArrowUp', from)[1] > from[1]); assert.ok(go('ArrowRight', from)[0] > from[0]);
  let p = from; for (let i = 0; i < 48; i++) p = go('ArrowRight', p);
  near(p, from);
});

test('keyboard zoom and tilt stop at the limits, and other keys are left alone', () => {
  let p = [0, 0, 5];
  for (let i = 0; i < 99; i++) p = orbitByKey('+', p, [0, 0, 0], 2, 9);
  assert.ok(Math.abs(far(p) - 2) < 1e-9);
  for (let i = 0; i < 99; i++) p = orbitByKey('-', p, [0, 0, 0], 2, 9);
  assert.ok(Math.abs(far(p) - 9) < 1e-9);
  for (let i = 0; i < 99; i++) p = orbitByKey('ArrowUp', p, [0, 0, 0], 2, 9);
  assert.ok(p.every(Number.isFinite) && Math.hypot(p[0], p[2]) > 0, 'never exactly over the pole');
  for (const k of ['a', 'Enter', 'Tab', 'toString']) assert.equal(orbitByKey(k, p, [0, 0, 0], 2, 9), null);
});

test('every field on the page has a name, and every reference points at something', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  for (const [, list] of html.matchAll(/\b(?:for|aria-controls|aria-labelledby|aria-describedby)="([^"]+)"/g))
    for (const id of list.split(' ')) assert.ok(ids.includes(id), id);
  const labelled = new Set([...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map(m => m[1]));
  for (const [tag] of html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
    if (/type="file"|aria-label/.test(tag)) continue;
    assert.ok(labelled.has(/\bid="([^"]+)"/.exec(tag)?.[1]) || new RegExp('<label[^>]*>[^<]*' + tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(html), tag);
  }
  assert.match(html, /id="spoken" role="status"/);
});
