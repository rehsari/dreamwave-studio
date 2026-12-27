// Puts an animation made for one skeleton onto another. Two skeletons for the same kind of body rarely
// agree on which way a bone's own axes point or how the arms rest, so copying bone values twists the
// limbs. What carries over instead is how far each body part has turned away from its resting pose, seen
// from the character's own left, up and front.
import * as THREE from 'three';
import { roleOf, stayPut } from './body.js';

const FPS = 30, LONGEST = 120;     // samples per second, seconds
const quatOf = (m) => m.decompose(new THREE.Vector3(), Q, new THREE.Vector3()) && Q.clone(), Q = new THREE.Quaternion();
const posOf = (m) => new THREE.Vector3().setFromMatrixPosition(m);
// Bodies are built standing straight along an axis; a small lean is just where the joints happen to sit.
function snap(v) {
  const a = v.toArray().map(Math.abs), i = a.indexOf(Math.max(...a));
  if (a[i] / v.length() < Math.cos(THREE.MathUtils.degToRad(28))) return v.normalize();
  return new THREE.Vector3().setComponent(i, Math.sign(v.getComponent(i)));
}
// The character's own directions in a pose: x its left, y up, z to the front.
function facing(at) {
  const pair = at('leftUpperLeg') && at('rightUpperLeg') ? 'UpperLeg' : 'UpperArm', top = at('head') || at('neck');
  const up = snap(top.clone().sub(at('hips'))), side = at('left' + pair).clone().sub(at('right' + pair));
  const left = snap(side.addScaledVector(up, -side.dot(up))), front = new THREE.Vector3().crossVectors(left, up).normalize();
  left.crossVectors(up, front);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, up, front));
}

// Finds the body in a model: its bones by role and how each one rests, or null if it isn't one.
function readBody(root) {
  root.updateMatrixWorld(true);
  const home = root.matrixWorld.clone().invert(), now = new Map(), bind = new Map(), bones = new Map(), spine = [];
  let any = false; root.traverse(o => { any ||= o.isBone; });
  root.traverse(o => {
    if (o.isSkinnedMesh) o.skeleton.bones.forEach((b, i) => { if (b && !bind.has(b.name)) bind.set(b.name, o.skeleton.boneInverses[i].clone().invert()); });
    if (any ? !o.isBone : o.isMesh) return;
    const role = roleOf(o.name); if (!role) return;
    if (role === 'spine') { if (!spine.some(s => s.name === o.name)) spine.push(o); } else if (!bones.has(role)) bones.set(role, o);
  });
  // Blender's Rigify calls the whole column "spine", from the hips up to the head.
  if (!bones.has('hips') && spine.includes(bones.get('leftUpperLeg')?.parent)) {
    bones.set('hips', spine.splice(spine.indexOf(bones.get('leftUpperLeg').parent), 1)[0]);
    if (!bones.has('head') && !bones.has('neck') && spine.length > 2) bones.set('head', spine.pop());
  }
  if (!bones.has('hips') || !(bones.has('head') || bones.has('neck')) || !['UpperLeg', 'UpperArm'].some(p => bones.has('left' + p) && bones.has('right' + p))) return null;
  spine.forEach((b, i) => bones.set('spine' + i, b));
  for (const b of bones.values()) now.set(b, home.clone().multiply(b.matrixWorld));
  // A skin remembers the pose it was made in, which is a better resting pose than wherever the bones were left.
  const rest = new Map(), skinned = bind.has(bones.get('hips').name);
  for (const b of bones.values()) {
    let m = now.get(b);
    if (skinned) {
      let up = b; while (up && !bind.has(up.name)) up = up.parent;
      m = up === b ? bind.get(b.name) : bind.get(up.name).clone().multiply(up.matrixWorld.clone().invert()).multiply(b.matrixWorld);
    }
    rest.set(b, m);
  }
  const at = (poses) => (role) => bones.has(role) ? posOf(poses.get(bones.get(role))) : null;
  const scene = facing(at(now)), own = facing(at(rest)), undo = own.clone().invert();
  const leg = (p) => ['left', 'right'].map(s => [s + 'UpperLeg', s + 'LowerLeg', s + 'Foot'].map(p)).find(j => j.every(Boolean));
  const joints = leg(at(now)), size = joints ? joints[0].distanceTo(joints[1]) + joints[1].distanceTo(joints[2]) : at(now)('hips').distanceTo(at(now)('head') || at(now)('neck'));
  return { root, bones, spines: spine.length, scene, size,
    turned: (role) => undo.clone().multiply(quatOf(rest.get(bones.get(role)))),
    toward: (a, b) => bones.has(a) && bones.has(b) ? at(rest)(b).sub(at(rest)(a)).applyQuaternion(undo).normalize() : null };
}
export const hasBody = (root) => !!readBody(root);
// Whether moving the bones would move anything you can see.
export function canMove(root) {
  let yes = false, bones = false; root.traverse(o => { bones ||= o.isBone; });
  root.traverse(o => { if (o.isSkinnedMesh) yes = true; else if (o.isMesh) for (let p = o; p && p !== root; p = p.parent) if (bones ? p.isBone : roleOf(p.name)) yes = true; });
  return yes;
}


const LIMB = { UpperArm: 'LowerArm', LowerArm: 'Hand', UpperLeg: 'LowerLeg', LowerLeg: 'Foot' };
function pairsOf(from, to) {
  const pairs = new Map();
  for (const role of to.bones.keys()) if (!role.startsWith('spine') && from.bones.has(role)) pairs.set(role, role);
  for (let i = 0; i < to.spines && from.spines; i++) pairs.set('spine' + i, 'spine' + (to.spines === 1 ? from.spines - 1 : Math.round(i * (from.spines - 1) / (to.spines - 1))));
  return pairs;
}

// Both models have to be in the pose they load in. Returns a new clip for `target`, or null if either
// has no body this can recognise.
export function retarget(clip, source, target) {
  const from = readBody(source), to = readBody(target); if (!from || !to) return null;
  const pairs = pairsOf(from, to), parts = new Map();
  // Where one rests with arms out and the other with arms down, line the limbs up first.
  const line = (role) => {
    const side = /^(left|right)/.exec(role)?.[0], part = side && role.slice(side.length);
    if (LIMB[part]) { const a = to.toward(role, side + LIMB[part]), b = from.toward(role, side + LIMB[part]); return a && b ? new THREE.Quaternion().setFromUnitVectors(a, b) : new THREE.Quaternion(); }
    return side && /^(Hand|Finger)/.test(part) && to.bones.has(side + 'LowerArm') ? line(side + 'LowerArm') : new THREE.Quaternion();
  };
  for (const [role, other] of pairs) parts.set(to.bones.get(role), { bone: from.bones.get(other), before: from.turned(other).invert(), after: line(role).multiply(to.turned(role)), values: [] });

  // Every node between the root and a bone, parents first.
  const needed = new Set([target]), order = [];
  for (const b of parts.keys()) for (let o = b; o && !needed.has(o); o = o.parent) needed.add(o);
  target.traverse(o => { if (needed.has(o) && o !== target) order.push(o); });

  const hips = to.bones.get('hips'), hipsFrom = from.bones.get('hips'), homeFrom = source.matrixWorld.clone().invert();
  const toHips = target.matrixWorld.clone().invert().multiply(hips.parent.matrixWorld).invert(), hipsAt = posOf(target.matrixWorld.clone().invert().multiply(hips.matrixWorld));
  const start = posOf(homeFrom.clone().multiply(hipsFrom.matrixWorld)), outFrom = from.scene.clone().invert(), path = [];
  const dur = Math.min(clip.duration, LONGEST), count = Math.max(2, Math.round(dur * FPS) + 1), times = Array.from({ length: count }, (_, i) => i / (count - 1) * dur);
  const mixer = new THREE.AnimationMixer(source), action = mixer.clipAction(clip); action.setLoop(THREE.LoopOnce); action.clampWhenFinished = true; action.play();
  const world = new Map([[target, new THREE.Quaternion()]]);
  for (const t of times) {
    action.paused = false; action.enabled = true; mixer.setTime(t); source.updateMatrixWorld(true);
    for (const o of order) {
      const parent = world.get(o.parent), p = parts.get(o);
      if (!p) { world.set(o, parent.clone().multiply(o.quaternion)); continue; }
      const q = to.scene.clone().multiply(outFrom).multiply(quatOf(homeFrom.clone().multiply(p.bone.matrixWorld))).multiply(p.before).multiply(p.after).normalize();
      world.set(o, q);
      const local = parent.clone().invert().multiply(q), last = p.last; p.last = local;
      if (last && last.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
      p.values.push(local.x, local.y, local.z, local.w);
    }
    path.push(posOf(homeFrom.clone().multiply(hipsFrom.matrixWorld)).sub(start).applyQuaternion(outFrom).multiplyScalar(to.size / from.size));
  }
  mixer.stopAllAction(); mixer.uncacheRoot(source);
  stayPut(path, to.size);
  const tracks = [...parts].map(([bone, p]) => new THREE.QuaternionKeyframeTrack(bone.uuid + '.quaternion', times, p.values));
  tracks.push(new THREE.VectorKeyframeTrack(hips.uuid + '.position', times, path.flatMap(p => p.applyQuaternion(to.scene).add(hipsAt).applyMatrix4(toHips).toArray())));
  return new THREE.AnimationClip(clip.name, dur, tracks);
}
