import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, writeZip, readZip } from '../src/io/zip.js';
import { DEFAULTS, FORMAT, cleanSettings, describe, resolve, packProject, unpackProject, fileName } from '../src/state/project.js';
import { PRESETS, COMBOS } from '../src/state/settings.js';

const file = (name, data) => new File([data], name);
const project = (over = {}) => describe({ name: 'Robot', settings: { ...DEFAULTS, posX: 1.5, bgMode: 'image' }, camera: { position: [0, 1, 6], target: [0, 1, 0] },
  exportOptions: { 'x-shape': '0.8' }, assets: { model: [file('robot.obj', 'o robot'), file('skin.png', 'one'), file('skin.png', 'two')], backdrop: file('città ☂.jpg', 'sky'), floor: null }, ...over });

test('zip: checksum matches the standard, and files come back as they went in', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const big = new Uint8Array(200000).map((_, i) => i * 7), zip = await writeZip(new Map([['a/é.bin', new Blob([big])], ['empty.txt', new Blob([])]]));
  const out = await readZip(zip);
  assert.deepEqual([...out.keys()], ['a/é.bin', 'empty.txt']);
  assert.deepEqual(new Uint8Array(await out.get('a/é.bin').arrayBuffer()), big);
  assert.equal(out.get('a/é.bin').name, 'é.bin');
});

test('zip: an ordinary unzip program can open a project', async (t) => {
  try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch { return t.skip('unzip is not installed'); }
  const dir = mkdtempSync(join(tmpdir(), 'dreamwave-'));
  try {
    writeFileSync(join(dir, 'p.zip'), Buffer.from(await (await packProject(project())).arrayBuffer()));
    execFileSync('unzip', ['-q', 'p.zip', 'model/*', 'project.json'], { cwd: dir });
    assert.equal(readFileSync(join(dir, 'model/robot.obj'), 'utf8'), 'o robot');
    assert.equal(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).name, 'Robot');
  } finally { rmSync(dir, { recursive: true }); }
});

test('zip: damaged, cut short or unrelated files are refused', async () => {
  const good = new Uint8Array(await (await packProject(project())).arrayBuffer());
  const flipped = good.slice(); flipped[50] ^= 1;   // inside project.json
  for (const bad of [flipped, good.slice(0, -30), good.slice(100), new Uint8Array(0), new TextEncoder().encode('hello')])
    await assert.rejects(unpackProject(new Blob([bad])));
  await assert.rejects(unpackProject(await writeZip(new Map([['x.txt', new Blob(['x'])]]))), /not a DreamWave_Studio project/);
});

test('a project comes back whole, including files that share a name', async () => {
  const p = await unpackProject(await packProject(project()));
  assert.equal(p.name, 'Robot'); assert.equal(p.settings.posX, 1.5); assert.deepEqual(p.camera.position, [0, 1, 6]);
  assert.deepEqual(p.assets.model.map(f => f.name), ['robot.obj', 'skin.png', 'skin.png']);
  assert.deepEqual(await Promise.all(p.assets.model.map(f => f.text())), ['o robot', 'one', 'two']);
  assert.equal(p.assets.backdrop.name, 'città ☂.jpg'); assert.equal(p.assets.backdrop.type, 'image/jpeg');
  assert.equal(p.assets.floor, null);
  const sample = project({ assets: { model: null, backdrop: null, floor: null } });
  assert.equal(sample.files.size, 0); assert.equal(resolve(sample.manifest, sample.files).assets.model, null);
});

test('every setting survives, and every preset and combination passes the checks untouched', () => {
  assert.deepEqual(cleanSettings(DEFAULTS), DEFAULTS);
  for (const [n, p] of Object.entries(PRESETS)) { const s = { ...DEFAULTS, ...p, preset: n }; assert.deepEqual(cleanSettings(s), s, n); }
  for (const [n, c] of Object.entries(COMBOS)) { const s = { ...DEFAULTS, ...c, engine: 'chain', preset: 'custom' }; assert.deepEqual(cleanSettings(s), s, n); }
  const mine = { ...DEFAULTS, customPal: ['#ff00aa', '#001122'], palette: 'custom', autorotate: true, scaleX: 2 };
  assert.deepEqual(cleanSettings(mine), mine);
});

test('settings from outside are checked one by one', () => {
  const s = cleanSettings({ pixel: 1e9, speed: 0, scaleX: -5, posX: NaN, bg: 'url(x)', floor: 'lava', crisp: 'yes', customPal: ['#ff0000', '<img>', 7], machine: '__proto__', extra: 1 });
  assert.equal(s.pixel, 14); assert.equal(s.speed, 0.25); assert.equal(s.scaleX, 0.01); assert.equal(s.posX, 0);
  assert.equal(s.bg, DEFAULTS.bg); assert.equal(s.floor, 'off'); assert.equal(s.crisp, DEFAULTS.crisp);
  assert.deepEqual(s.customPal, ['#ff0000']); assert.equal(s.machine, DEFAULTS.machine); assert.ok(!('extra' in s));
  assert.deepEqual(cleanSettings(null), DEFAULTS);
});

test('a newer format or a missing file is explained, not half-loaded', () => {
  const { manifest, files } = project();
  assert.throws(() => resolve({ ...manifest, format: FORMAT + 1 }, files), /newer version/);
  files.delete('model/skin.png');
  assert.throws(() => resolve(manifest, files), /missing a file: model\/skin\.png/);
  assert.equal(fileName('../a:b/c'), 'a b c.dreamwave'); assert.equal(fileName('///'), 'Project.dreamwave');
});
