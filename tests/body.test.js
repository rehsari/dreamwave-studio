import test from 'node:test';
import assert from 'node:assert/strict';
import { roleOf, bodyClips, motionName, stayPut } from '../src/engine/body.js';
import { describe, resolve, DEFAULTS } from '../src/state/project.js';
import { createHistory } from '../src/state/history.js';

test('bones are recognised by the names common tools give them', () => {
  const same = { hips: ['mixamorigHips', 'mixamorig:Hips', 'pelvis', 'J_Bip_C_Hips', 'Bip01 Pelvis', 'Hips'], head: ['mixamorigHead', 'Head', 'J_Bip_C_Head'],
    leftUpperArm: ['mixamorigLeftArm', 'upperarm_l', 'upper_arm.L', 'upper_armL', 'J_Bip_L_UpperArm', 'LeftUpperArm', 'Bip01 L UpperArm'],
    rightLowerLeg: ['mixamorigRightLeg', 'calf_r', 'shin.R', 'DEF-shinR', 'J_Bip_R_LowerLeg', 'RightLowerLeg', 'Bip01_R_Calf'], leftFoot: ['LeftFoot', 'foot_l', 'foot.L'],
    leftFingerthumb1: ['mixamorigLeftHandThumb1', 'thumb_01_l'], spine: ['mixamorigSpine2', 'spine_01', 'chest', 'J_Bip_C_Chest', 'spine.004'] };
  for (const [role, names] of Object.entries(same)) for (const n of names) assert.equal(roleOf(n), role, n);
  for (const n of ['upperarm_twist_01_l', 'LeftToe_End', 'HeadTop_End', 'Armature', 'eye.L', 'Lamp', '', 'Shield', 'HandleBar']) assert.equal(roleOf(n), null, n);
});

const clip = (name, n = 20, v = 0) => ({ name, duration: 1, tracks: Array.from({ length: n }, () => ({ values: [v, 0, 0, 1] })) });
test('helpers and copies are not animations of their own', () => {
  const { body, extra } = bodyClips([clip('walk'), clip('copy of walk'), clip('run', 20, 1), clip('Face', 3)]);
  assert.deepEqual([body.map(c => c.name), extra.map(c => c.name)], [['walk', 'run'], ['Face']]);
});

test('animations are named after the file, or themselves when a file holds several', () => {
  assert.equal(motionName('Happy Idle.fbx', [clip('mixamo.com')], 0), 'Happy Idle');
  assert.equal(motionName('pack.glb', [clip('Armature|Walk'), clip('Run')], 0), 'Walk');
  assert.equal(motionName('my_pack.glb', [clip('mixamo.com'), clip('mixamo.com.001')], 1), 'my pack 2');
  assert.equal(motionName('x'.repeat(90) + '.fbx', [clip('')], 0).length, 40);
});

test('steady travel is taken out, but swaying and jumping stay', () => {
  const walk = Array.from({ length: 11 }, (_, i) => ({ x: Math.sin(i / 10 * Math.PI) * .1, y: i % 2, z: i * .2 }));
  stayPut(walk, 1);
  assert.ok(walk.every(p => Math.abs(p.z) < 1e-9)); assert.equal(walk[3].y, 1); assert.ok(walk[5].x > .09);
  const sway = [{ x: 0, y: 0, z: 0 }, { x: .2, y: 0, z: 0 }, { x: .1, y: 0, z: 0 }], before = structuredClone(sway);
  stayPut(sway, 1); assert.deepEqual(sway, before);
});

test('added animations travel with the project, each file once', () => {
  const file = new File(['a'], 'pack.glb'), other = new File(['b'], 'pack.glb');
  const motions = [{ file, clip: 0, name: 'Walk' }, { file, clip: 1, name: 'Run' }, { file: other, clip: 0, name: 'Sit' }];
  const { manifest, files } = describe({ name: 'A', settings: DEFAULTS, camera: null, exportOptions: {}, assets: { model: null, backdrop: null, floor: null, eyes: null, motions } });
  assert.equal(files.size, 2); assert.deepEqual(resolve(manifest, files).assets.motions, motions);
  assert.deepEqual(resolve({ ...manifest, motions: undefined }, files).assets.motions, []);
  assert.deepEqual(resolve({ ...manifest, motions: [null, 5, { file: 'x', clip: -1, name: 'a' }, { file: 'x', clip: 0 }] }, files).assets.motions, []);
  assert.throws(() => resolve({ ...manifest, motions: [{ file: 'gone.fbx', clip: 0, name: 'a' }] }, files), /missing a file/);
});

test('undo steps can be renumbered when an animation is removed', () => {
  const S = { anim: 0 }, h = createHistory(S, { restore: (s) => Object.assign(S, s), changed() {} });
  S.anim = 1; h.push(); S.anim = 2; h.push();
  h.revise(s => { if (s.anim === 2) s.anim = 1; }); S.anim = 1;
  h.travel(-1); assert.equal(S.anim, 0); h.travel(1); assert.equal(S.anim, 1); assert.equal(h.travel(1), false);
});
