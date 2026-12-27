// Names and paths: the parts of retargeting (see retarget.js) that need no 3D library.

const PARTS = [['Shoulder', /^(shoulder|clavicle|collar|collarbone)$/], ['UpperArm', /^(arm|upperarm|uparm)$/], ['LowerArm', /^(forearm|lowerarm|lowarm)$/], ['Hand', /^(hand|wrist)$/],
  ['UpperLeg', /^(upleg|upperleg|thigh)$/], ['LowerLeg', /^(leg|lowerleg|calf|shin)$/], ['Foot', /^(foot|ankle)$/], ['Toe', /^(toe|toes|toebase|ball)$/]];

// What part of a body a bone is, from the names common tools use: Mixamo, Unreal, Unity, Rigify, VRM, Biped.
export function roleOf(name) {
  let n = name.replace(/^.*[:|]/, '').replace(/^(mixamorig\d*|j_bip|bip\d*|def|org|cc_base)[ _.-]*/i, '').replace(/^C_/, '');
  const m = /left|right/i.exec(n) || /^([lr])[ _.-]/i.exec(n) || /[ _.-]([lr])(?=$|[ _.-])/i.exec(n) || /[a-z\d]([LR])$/.exec(n);
  const side = m && /^l/i.test(m[1] || m[0]) ? 'left' : m ? 'right' : '';
  if (m) { const s = m[1] || m[0], at = m.index + m[0].lastIndexOf(s); n = n.slice(0, at) + n.slice(at + s.length); }
  const core = n.toLowerCase().replace(/[^a-z\d]/g, ''), plain = core.replace(/\d+$/, '');
  if (!side) return /^(hips?|pelvis)$/.test(core) ? 'hips' : /^(spine|chest|upperchest)$/.test(plain) ? 'spine' : plain === 'neck' ? 'neck' : core === 'head' ? 'head' : null;
  const finger = /^(?:hand)?(thumb|index|middle|ring|pinky|little)(?:finger|proximal|intermediate|distal)?0*(\d)$/.exec(core);
  if (finger) return side + 'Finger' + finger[1].replace('little', 'pinky') + finger[2];
  const part = PARTS.find(([, re]) => re.test(core));
  return part ? side + part[0] : null;
}

// A file's real animations: not the tiny helpers that swap a face or move a prop, and no exact copies.
export function bodyClips(animations) {
  const body = [], extra = [], seen = new Set();
  const sig = (c) => c.duration.toFixed(3) + '|' + c.tracks.length + '|' + c.tracks.slice(0, 4).map(t => Array.from(t.values.slice(0, 8)).map(v => v.toFixed(4)).join(',')).join(';');
  for (const c of animations) {
    if (c.tracks.length <= 6) { extra.push(c); continue; }
    const s = sig(c); if (!seen.has(s)) { seen.add(s); body.push(c); }
  }
  return { body, extra };
}
// What to call an animation: tools often name every clip the same, so the file's name says more.
export function motionName(file, clips, i) {
  const base = file.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim() || 'Animation', own = (clips[i].name || '').replace(/^.*\|/, '').trim();
  if (clips.length < 2) return base.slice(0, 40);
  const useful = own && !/^(mixamo\.com|take ?\d*|animation ?\d*|default)([. _]\d+)?$/i.test(own) && clips.filter(c => (c.name || '').endsWith(own)).length === 1;
  return (useful ? own : `${base} ${i + 1}`).slice(0, 40);
}

// A walk that travels would leave the picture and jump back each loop, so steady travel along the ground
// is taken out. Swaying, stepping about and jumping are left alone.
export function stayPut(path, size) {
  const a = path[0], b = path.at(-1), x = b.x - a.x, z = b.z - a.z;
  if (Math.hypot(x, z) < size * 0.3) return;
  path.forEach((p, i) => { const k = i / (path.length - 1); p.x -= x * k; p.z -= z * k; });
}
