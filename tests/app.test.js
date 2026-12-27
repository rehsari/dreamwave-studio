import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createHistory } from '../src/state/history.js';
import { DEFAULTS, cleanSettings } from '../src/state/project.js';
import { PRESETS, COMBOS, SCHEMA, LOOK_KEYS, SCENE_DEFAULTS, CHAIN_DEFAULTS } from '../src/state/settings.js';

const root = new URL('../', import.meta.url), read = (p) => readFileSync(new URL(p, root), 'utf8');

function setup(S, delay = 1e6) {
  const buttons = [];
  const h = createHistory(S, { delay, restore: (s) => Object.assign(S, s), changed: (u, r) => buttons.splice(0, 2, u, r) });
  return { h, buttons };
}

test('undo steps back through edits, and a new edit drops the redo branch', () => {
  const S = { a: 0, list: ['x'] }, { h, buttons } = setup(S);
  assert.deepEqual(buttons, [false, false]);
  S.a = 1; h.push(); S.list = ['x', 'y']; h.push();
  assert.ok(h.travel(-1)); assert.deepEqual(S.list, ['x']);
  assert.ok(h.travel(-1)); assert.equal(S.a, 0); assert.deepEqual(buttons, [false, true]);
  assert.equal(h.travel(-1), false);
  S.a = 5; h.push();
  assert.equal(h.travel(1), false); assert.equal(S.a, 5);
});

test('one slider drag is one step, and moving to another control starts a new one', () => {
  const S = { a: 0, b: 0 }, { h } = setup(S);
  for (const v of [1, 2, 3]) { h.markChange({ target: { id: 'a' } }); S.a = v; }
  h.markChange({ target: { id: 'b' } }); S.b = 9;
  h.travel(-1); assert.deepEqual(S, { a: 3, b: 0 });
  h.travel(-1); assert.deepEqual(S, { a: 0, b: 0 });
});

test('history keeps 60 steps, and a new model clears it', () => {
  const S = { a: 0 }, { h, buttons } = setup(S);
  for (let i = 1; i <= 80; i++) { S.a = i; h.push(); }
  let n = 0; while (h.travel(-1)) n++;
  assert.equal(n, 59);
  h.reset(); assert.deepEqual(buttons, [false, false]);
});

test('every control has a default, and every preset is a complete classic look', () => {
  const items = SCHEMA.flatMap(g => g.items), S = { ...SCENE_DEFAULTS, ...CHAIN_DEFAULTS, ...PRESETS.glitter };
  assert.equal(SCENE_DEFAULTS.preset, 'glitter', 'Glitter is what the app opens with');
  for (const it of items) {
    assert.ok(it.key in S, it.key);
    if (it.type === 'select') assert.ok(it.options.some(([v]) => v === S[it.key]), it.key);
  }
  for (const [name, p] of Object.entries(PRESETS)) {
    assert.equal(p.engine, 'classic', name);
    assert.deepEqual(Object.keys(p).sort(), Object.keys(PRESETS.glitter).sort(), name);
  }
  for (const [name, c] of Object.entries(COMBOS)) for (const [k, v] of Object.entries(c)) {
    const it = items.find(i => i.key === k);
    assert.ok(it, `${name}.${k}`);
    if (it.options) assert.ok(it.options.some(([o]) => o === v), `${name}.${k} = ${v}`);
  }
  for (const k of Object.keys(CHAIN_DEFAULTS)) assert.ok(LOOK_KEYS.includes(k), `saved looks keep ${k}`);
});

test('the page allows its import map and nothing else inline', () => {
  const html = read('index.html'), map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
  const hash = 'sha256-' + createHash('sha256').update(map).digest('base64');
  assert.ok(html.includes(`'${hash}'`), `the import map changed: put '${hash}' in script-src`);
  assert.ok(!html.includes('unsafe-inline'));
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].map(m => m[0]);
  assert.deepEqual(inline, ['<script type="importmap">']);
  assert.ok(!/\sstyle="|\son[a-z]+="|<style/.test(html + read('src/app.js').replace(/\/\/.*$/gm, '')), 'no inline styles or handlers');
  for (const [, p] of html.matchAll(/(?:src|href)="([^":]+)"/g)) assert.ok(existsSync(new URL(p, root)), p);
});

test('every tab opens a real page, and exporting never depends on which one is open', () => {
  const html = read('index.html');
  const tabs = [...html.matchAll(/role="tab" id="tab-(\w+)" aria-controls="page-(\w+)" aria-selected="(\w+)"/g)];
  assert.deepEqual(tabs.map(t => t[1]), ['look', 'model', 'scene']);
  assert.deepEqual(tabs.filter(t => t[3] === 'true').map(t => t[1]), ['look'], 'Look opens first');
  for (const [, name, page] of tabs) {
    assert.equal(name, page);
    assert.match(html, new RegExp(`id="page-${name}" aria-labelledby="tab-${name}"${name === 'look' ? '>' : ' hidden>'}`));
  }
  const dock = html.slice(html.indexOf('class="dock"'), html.indexOf('</aside>'));
  for (const id of ['b-png', 'b-gif', 'b-vid', 'x-shape', 'x-info']) assert.ok(dock.includes(`id="${id}"`), id);
  assert.match(html, /<details class="group" id="transform-group">/, 'Transform starts closed');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
});

test('every look in the list has a button that finds it, and is listed once', () => {
  const html = read('index.html'), of = (k) => [...html.matchAll(new RegExp(`data-${k}="([^"]+)"`, 'g'))].map(m => m[1]).sort();
  assert.deepEqual(of('combo'), Object.keys(COMBOS).sort());
  // The first Game Boy effect gave its button to the pocket-screen one; old projects still use it.
  assert.deepEqual([...of('preset'), 'gameboy'].sort(), Object.keys(PRESETS).sort());
});

test('work from before subject separation existed keeps its picture', () => {
  const old = { ...DEFAULTS, ...PRESETS.gameboy, preset: 'gameboy' }; delete old.separate;
  assert.equal(cleanSettings(old).separate, 0, 'older projects');
  assert.match(read('src/app.js'), /Object\.assign\(S, \{ engine: 'classic', separate: 0 \}, lk\.s\)/, 'older saved looks');
  assert.equal(PRESETS.glitter.separate, 0);
  for (const [name, c] of Object.entries(COMBOS)) assert.ok('separate' in c, `${name} sets it, so it never leaks in from the last look`);
});
