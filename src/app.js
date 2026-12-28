/*
  The app: everything that touches the page or the live scene. What can stand alone lives beside it:

    state/settings.js      defaults, presets and SCHEMA, the list the panel is built from
    state/history.js       undo and redo
    state/project.js       what a project holds, checked on the way in
    state/look.js          the look carried inside exported PNGs
    state/autosave.js      the copy kept in this browser
    engine/signal-chain.js the V2 look: machine, tape and screen passes
    engine/devices.js      its devices, sizes and tape timing
    engine/overlay.js      the PLAY text the chain draws into the picture
    engine/timeline.js     loop length and frame timing for exports
    engine/classic-look.js the V1 look in one shader, kept as it was
    engine/sprite.js       the Handheld look: the model redrawn as a small flat-colored sprite
    engine/sprite-colors.js  its palettes, and how a model's own colors become one
    engine/model-study.js  the round form and main colors it reads from a model
    engine/retarget.js     puts an animation from another file onto the model
    engine/body.js         which body part a bone is, from its name
    engine/separate.js     keeps the model readable on a busy floor or backdrop
    engine/materials.js    flat and toon materials with the PS1 quirks
    io/                    GIF, video, sprite sheets, PNG notes, palettes, zip and .gltf packing

  Sections here, by banner: settings, renderer & scene, model, sizing, apply settings, panel,
  files in, saving files, export rendering, palettes, backdrop image, floor, my looks, loop,
  undo / redo, projects, start.

  Three things worth knowing before editing:
  - S is the single flat object holding current settings, so adding a slider usually means one
    SCHEMA entry and reading S in applyAll.
  - applyAll pushes S into the scene and shaders; syncUI pushes S back into the controls.
    Change state, then call both.
  - Exports render through the same code path as the screen, deterministically, or the GIF and
    video loops stop being seamless.
*/
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { SignalChain } from './engine/signal-chain.js';
import { machineOf, linesOf, fitMachine } from './engine/devices.js';
import { timecode } from './engine/overlay.js';
import { VIDEO_FPS, loopLength, frameCount, gifDelays } from './engine/timeline.js';
import { createClassicLook } from './engine/classic-look.js';
import { orbitByKey } from './engine/orbit-keys.js';
import { SpriteLook, FINER } from './engine/sprite.js';
import { Separation } from './engine/separate.js';
import { Blink, findEyes } from './engine/blink.js';
import { eyesAt } from './engine/eyes.js';
import { retarget, hasBody, canMove } from './engine/retarget.js';
import { bodyClips, motionName } from './engine/body.js';
import { snapUniforms, addSnap, convertMaterial, DEAD_URL } from './engine/materials.js';
import { PRESETS, PALETTES, SCENE_DEFAULTS, CHAIN_DEFAULTS, COMBOS, SCHEMA, LOOK_KEYS, fmtNum } from './state/settings.js';
import { createHistory } from './state/history.js';
import { DEFAULTS, EXTENSION, describe, resolve, packProject, unpackProject, fileName } from './state/project.js';
import { SPRITE_COLORS } from './engine/sprite-colors.js';
import { packSheet, fitCells, cleanClips, nextClip, rowsOf, nameTag, MAX_CLIPS } from './io/sheet.js';
import { asepriteJson, godotFrames } from './io/engine-files.js';
import { writeZip } from './io/zip.js';
import { putLook, getLook, presetOf } from './state/look.js';
import * as store from './state/autosave.js';
import { toGLB, packGLTF, extOf, baseName } from './io/gltf-pack.js';
import { GifWriter } from './io/gif.js';
import { pickVideoConfig, encodeVideo } from './io/video.js';
import { hexToRGB, parsePaletteText, MAX_COLORS } from './io/palette.js';

const CFG = window.VIEWER_CONFIG;
const $ = (id) => document.getElementById(id);

/* ---------- settings ---------- */
const S = Object.assign({}, SCENE_DEFAULTS, CHAIN_DEFAULTS, PRESETS.glitter, CFG.settings || {});
const chainOn = () => S.engine === 'chain';

/* ---------- renderer & scene ---------- */
const stage = $('stage');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, premultipliedAlpha: false, powerPreference: 'high-performance' });
} catch (err) {
  // Nothing below can run without a context, so report it in the viewport and stop.
  showError('THIS BROWSER COULD NOT START WEBGL.', err);
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
stage.prepend(renderer.domElement);
renderer.domElement.tabIndex = 0;
renderer.domElement.setAttribute('role', 'application');   // so a screen reader passes the arrow keys through
renderer.domElement.setAttribute('aria-label', '3D viewer');
renderer.domElement.setAttribute('aria-describedby', 'viewer-keys');

const scene = new THREE.Scene();
scene.background = new THREE.Color(S.bg);
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 200);
camera.position.set(0, 1.6, 6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08; controls.enablePan = false;
// Website mode (no panel): same drag-to-rotate and zoom, but keyboard shortcuts are off.
const EMBED = CFG.showPanel === false;
controls.autoRotateSpeed = 1.2;

const hemi = new THREE.HemisphereLight(0xffffff, 0x444455, 1.4);
const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2.5, 4, 3);
scene.add(hemi, key);

const placement = new THREE.Group(); // user position stays independent of orientation and loop rotation
scene.add(placement);
const modelTransform = new THREE.Group(); // user rotation and scale around the model center
placement.add(modelTransform);
const centerOffset = new THREE.Group();
modelTransform.add(centerOffset);
const pivot = new THREE.Group();   // holds orientation fix
centerOffset.add(pivot);

// Draw editing handles at full resolution, outside the effect and export pipeline.
const editorScene = new THREE.Scene();
const transformAnchor = new THREE.Object3D();
editorScene.add(transformAnchor);
const transform = new TransformControls(camera, renderer.domElement);
transform.setMode('translate'); transform.setSpace('world'); transform.setSize(0.8);
editorScene.add(transform.getHelper());
let editMode = 'orbit', axisConstraint = '', modelHeight = 1, keyboardTransform = null, dragSnapshot = null;
const isEditing = () => editMode !== 'orbit';
const transformAnchorHeight = () => modelHeight * (editMode === 'translate' ? (S.framing === 'face' ? 0.88 : S.framing === 'bust' ? 0.72 : 0.5) : 0.5);
transform.enabled = false;
transform.addEventListener('dragging-changed', e => { controls.enabled = !e.value; });
transform.addEventListener('mouseDown', () => { keyboardTransform = null; dragSnapshot = captureTransform(); });
transform.addEventListener('mouseUp', () => { dragSnapshot = null; syncTransformUI(); });
transform.addEventListener('objectChange', () => {
  if (editMode === 'translate') {
    S.posX = transformAnchor.position.x;
    S.posY = transformAnchor.position.y - transformAnchorHeight();
    S.posZ = transformAnchor.position.z;
  } else if (editMode === 'rotate') {
    S.rotX = THREE.MathUtils.radToDeg(transformAnchor.rotation.x);
    S.rotY = THREE.MathUtils.radToDeg(transformAnchor.rotation.y);
    S.rotZ = THREE.MathUtils.radToDeg(transformAnchor.rotation.z);
  } else if (editMode === 'scale') {
    S.scaleX = transformAnchor.scale.x; S.scaleY = transformAnchor.scale.y; S.scaleZ = transformAnchor.scale.z;
  }
  applyModelTransform(); syncTransformUI();
});

const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
  depthTexture: new THREE.DepthTexture(2, 2) });

const { material: post, palVecs } = createClassicLook(rt);
const chain = new SignalChain(), separation = new Separation(), sprite = new SpriteLook(), blink = new Blink();
// A plain color needs no help, so only a floor or an image behind the model turns this on.
const busyBehind = () => S.floor !== 'off' || S.bgMode !== 'color';
const chainClock = { t: 0, loop: 0 };   // loop is 0 on screen; exports set it so the tape motion closes
const osd = { paused: false, time: 0 };  // what the tape text says
const postScene = new THREE.Scene();
postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post));
const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/* ---------- model ---------- */
let model = null, mixer = null, actions = [], meshes = [], ownAnims = 0;   // the first ownAnims came with the model
// The project on screen: the files it is made of, and whether the browser's copy is behind.
// `keeping` turns on once the page has started, so opening the page alone never counts as work.
const assets = { model: null, backdrop: null, floor: null, eyes: null, motions: [] };   // model is null for the sample, eyes for its own
let projectId = store.newId(), projectName = 'Glitter', unsaved = false, keeping = false;
// A copy of its own: the file on disk can be moved, edited or unplugged before the project is saved.
const copyOf = async (f) => new File([await f.arrayBuffer()], f.name, { type: f.type });
// Model and floor textures are tracked separately: unloading a model must not dispose the floor's.
const modelTextures = new Set(), floorTextures = new Set();
// Someone who asked their system for less motion starts on a still picture and presses Play for more.
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
let paused = lessMotion.matches;
// Pause is a transport control, so it stops the turntable as well as the animation. Without this
// the model keeps orbiting while paused and the button looks like it did nothing.
const syncAutoRotate = () => { controls.autoRotate = !paused && !!S.autorotate && !isEditing(); };
const clock = new THREE.Clock();
let tapeTime = 0;

function prepareMaterials(root) {
  meshes = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    const conv = list.map(m => convertMaterial(m || new THREE.MeshStandardMaterial(), modelTextures));
    o.userData.flat = Array.isArray(o.material) ? conv.map(c => c.flat) : conv[0].flat;
    o.userData.toon = Array.isArray(o.material) ? conv.map(c => c.toon) : conv[0].toon;
    o.userData.shape = Array.isArray(o.material) ? conv.map(c => c.shape) : conv[0].shape;
    meshes.push(o);
  });
}
function disposeModel(root) {
  blink.clear();
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry && o.geometry.dispose();
    for (const k of ['material', 'flat', 'toon', 'shape']) {
      const m = k === 'material' ? o.material : o.userData[k];
      (Array.isArray(m) ? m : [m]).forEach(x => x && x.dispose && x.dispose());
    }
  });
  modelTextures.forEach(t => t.dispose());
  modelTextures.clear();
}

const spriteOn = () => chainOn() && !!machineOf(S).sprite;
function applyShading() {
  const toon = S.shading === 'toon' && !spriteOn();   // a sprite brings its own light
  for (const m of meshes) m.material = toon ? m.userData.toon : m.userData.flat;
}
let lastCrisp = null;
function applyTextureFilter(force) {
  const crisp = chainOn() ? machineOf(S).crisp : S.crisp;
  if (!force && lastCrisp === crisp) return;
  lastCrisp = crisp;
  for (const t of [...modelTextures, ...floorTextures]) filterTexture(t);
  blink.prepare(renderer, filterTexture);
}
function filterTexture(t) {
  t.magFilter = lastCrisp ? THREE.NearestFilter : THREE.LinearFilter;
  t.minFilter = lastCrisp ? THREE.NearestMipmapNearestFilter : THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
}

/* ---------- eyes ---------- */
let eyeTime = 0;
const eyesFor = (t, loop) => S.eyes === 'blink' ? eyesAt(t, { stages: blink.stages, every: +S.blinkEvery, loop })
  : S.eyes === 'shut' ? blink.stages : S.eyes === 'half' ? Math.ceil(blink.stages / 2) : 0;
// Puts a set of eye pictures on the model. False means they were made for another texture.
async function putEyes(eyes) {
  const on = model, img = await loadImage(eyes.file);
  if (model !== on) return false;
  const ok = blink.use(eyes, img, modelTextures, meshes.flatMap(m => [m.userData.flat, m.userData.toon].flat()));
  if (ok) blink.prepare(renderer, filterTexture);
  return ok;
}
async function sampleEyes() {
  const res = await fetch('assets/glitter-eyes.png');
  if (!res.ok) throw new Error('No eye pictures for the sample');
  return { ...SAMPLE_EYES, file: await res.blob() };
}
// After a model has loaded: the eyes its project holds, the sample's own, or pictures dropped along
// with it. A model without any just doesn't blink, so nothing here may stop it from opening.
async function eyesOnLoad(saved, isSample, loose) {
  try {
    if (saved) { if (await putEyes(saved)) assets.eyes = saved; return; }
    if (isSample) { await putEyes(await sampleEyes()); return; }
    const pictures = await readable(loose), found = pictures.length ? await findEyes(modelTextures, pictures, 0.05) : null;
    if (found && await putEyes(found)) assets.eyes = found;
  } catch (err) { console.warn('No blinking eyes', err); }
}
const readable = async (files) => (await Promise.all(files.slice(0, 8).map(f => loadImage(f).catch(() => null)))).filter(Boolean);
async function addEyes(files) {
  if (exporting || recording || loadingModel) return;
  if (!modelTextures.size) { toast('This model has no texture, so there are no eyes to swap'); return; }
  const on = model;
  toast('Looking for the eyes\u2026', 20000); await nextFrame();
  try {
    const found = await findEyes(modelTextures, await readable(files), 0.4);
    if (model !== on) return;
    if (!found) { toast('Those pictures don\u2019t match this model\u2019s texture. Use copies of it where only the eyes are different', 6000); return; }
    if (!await putEyes(found)) throw new Error('The eyes could not be placed');
    assets.eyes = found; eyeTime = 0;
    if (S.eyes === 'open') S.eyes = 'blink';
    syncUI(); touch();
    toast(found.stages === 1 ? 'Added 1 eye picture. The model blinks now' : `Added ${found.stages} eye pictures. The model blinks now`);
  } catch (err) { toast('Couldn\u2019t add those pictures. ' + err.message, 6000); }
}

// ---- animations from other files. They come after the model's own in `actions`, in the order of
// assets.motions, which keeps the files themselves: the project redoes the fitting when it opens.
const animName = (i) => i < 0 ? 'Rest pose' : i < ownAnims ? `Animation ${i + 1}` : assets.motions[i - ownAnims].name;
async function parseMotions(file) {
  const manager = new THREE.LoadingManager(); manager.setURLModifier(() => DEAD_URL);    // only the movement matters here
  const buf = await file.arrayBuffer();
  const { scene, animations } = extOf(file.name) === 'fbx' ? { scene: new FBXLoader(manager).parse(buf, '') } : await parseGLTF(buf, '', manager);
  return { scene, clips: bodyClips(animations || scene.animations || []).body };
}
// Fits a project's added animations to its model, which must still be in the pose it loaded in.
async function fitMotions(target, motions) {
  const files = new Map(), kept = [], added = [];
  for (const m of motions) {
    try {
      if (!files.has(m.file)) files.set(m.file, await parseMotions(m.file));
      const from = files.get(m.file), clip = from.clips[m.clip] && retarget(from.clips[m.clip], from.scene, target);
      if (clip) { kept.push(m); added.push(clip); } else console.warn('Animation no longer fits', m.name);
    } catch (err) { console.warn('Could not read the animation', m.name, err); }
  }
  return { kept, added };
}
function listAnims() {
  const options = () => [...actions.map((a, i) => new Option(`${animName(i)} \u00b7 ${a.getClip().duration.toFixed(1)}s`, i)), new Option('Rest pose', -1)];
  $('c-anim').replaceChildren(...options()); $('x-anim').replaceChildren(...options());
  $('c-anim').value = $('x-anim').value = S.anim;
}
// quiet: files that came along with a model, which only deserve a word if they turn out to be useful.
async function addMotions(files, quiet) {
  if (exporting || recording || loadingModel || !model) return;
  files = files.filter(f => ['fbx', 'glb'].includes(extOf(f.name))).slice(0, 24);
  if (!files.length) { toast('Choose .fbx or .glb files that hold an animation'); return; }
  if (quiet && !(canMove(model) && hasBody(model))) return;
  if (!canMove(model)) { toast('This model can\u2019t be animated: no bones are attached to it. In your 3D tool, attach it to a skeleton, or run it through Mixamo first', 7000); return; }
  if (!hasBody(model)) { toast('Animations from other files need a model with a body: bones for hips, head, arms and legs, with their usual names', 7000); return; }
  const on = model, count = actions.length, unread = [], still = [], other = []; let known = -1;
  if (!quiet) toast(files.length > 1 ? 'Reading the animations\u2026' : 'Reading the animation\u2026', 20000);
  loadingModel = true;                     // nothing else may replace or save the model meanwhile
  try {
    const read = [];
    for (const f of files) {
      const old = assets.motions.findIndex(m => m.file.name === f.name && m.file.size === f.size);
      if (old >= 0) { known = ownAnims + old; continue; }
      await nextFrame();
      try { const file = await copyOf(f); read.push({ file, ...await parseMotions(file) }); }
      catch (err) { console.warn(f.name, err); unread.push(f.name); }
    }
    if (model !== on) return;
    const time = mixer.time;
    actions.forEach(a => a.stop());        // puts every bone back where the file had it
    for (const { file, scene, clips: found } of read) {
      if (!found.length) { still.push(file.name); continue; }
      found.forEach((c, i) => {
        const clip = retarget(c, scene, model);
        if (!clip) { if (!other.includes(file.name)) other.push(file.name); return; }
        assets.motions.push({ file, clip: i, name: motionName(file.name, found, i) }); actions.push(mixer.clipAction(clip));
      });
    }
    if (actions.length === count && known < 0) { playAnim(S.anim, true); restorePose(time); }
  } finally { loadingModel = false; }
  const n = actions.length - count, problems = [[unread, 'couldn\u2019t be read'], [still, 'has no body animation in it'], [other, 'is made for a different kind of body']]
    .filter(([names]) => names.length).map(([names, why]) => `${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ''}: ${names.length > 1 ? why.replace(/^has/, 'have').replace(/^is/, 'are') : why}`);
  if (n || known >= 0) {
    listAnims();
    // A sheet that already has a list gets the new one as another entry, so nothing on it is replaced.
    if (clips.length > 1 && clips.length < MAX_CLIPS) { clips.push({ ...clips[clipAt] }); clipAt = clips.length - 1; $('x-clip-name').value = ''; }
    chooseAnim(n ? count : known); history.push(); touch();
  }
  const news = n > 1 ? `Added ${n} animations` : n ? `Added \u201c${animName(count)}\u201d` : known >= 0 ? `\u201c${animName(known)}\u201d was already added` : '';
  if (quiet && !news) return;
  if (quiet) problems.length = 0;
  toast([news, ...problems].filter(Boolean).join('. '), problems.length ? 7000 : 3000);
}
function removeMotion() {
  const gone = S.anim, name = animName(gone);
  if (exporting || recording || loadingModel || gone < ownAnims) return;
  const next = gone > 0 ? gone - 1 : actions.length > 1 ? 0 : -1, shift = (i) => i === gone ? next : i > gone ? i - 1 : i;
  history.revise(s => { s.anim = shift(s.anim); });
  const [action] = actions.splice(gone, 1), clip = action.getClip();
  action.stop(); mixer.uncacheAction(clip); mixer.uncacheClip(clip);
  assets.motions.splice(gone - ownAnims, 1);
  clips = clips.filter(c => c.anim !== gone).map(c => ({ ...c, anim: shift(c.anim) }));
  S.anim = clips.length ? clips[Math.min(clipAt, clips.length - 1)].anim : next;
  playAnim(S.anim, true); listAnims();
  if (clips.length) showClip(Math.min(clipAt, clips.length - 1)); else startClips();
  syncUI(); history.push(); touch(); redoPreview();
  $('b-motion').focus(); toast(`Removed \u201c${name}\u201d`);
}

const findBone = (re) => { let f = null; model.traverse(o => { if (!f && (o.isBone || o.type === 'Object3D') && re.test(o.name)) f = o; }); return f; };
const wpos = (o) => o.getWorldPosition(new THREE.Vector3());

const TRANSFORM_KEYS = ['posX','posY','posZ','rotX','rotY','rotZ','scaleX','scaleY','scaleZ'];
const captureTransform = () => Object.fromEntries(TRANSFORM_KEYS.map(k => [k, +S[k]]));
function resetModelTransform() {
  for (const k of TRANSFORM_KEYS) S[k] = k.startsWith('scale') ? 1 : 0;
  keyboardTransform = null;
}
function applyModelTransform() {
  for (const k of TRANSFORM_KEYS) {
    if (!Number.isFinite(+S[k])) S[k] = k.startsWith('scale') ? 1 : 0;
    if (k.startsWith('scale')) S[k] = THREE.MathUtils.clamp(+S[k], 0.01, 100);
  }
  placement.position.set(+S.posX, +S.posY, +S.posZ);
  modelTransform.position.set(0, modelHeight * 0.5, 0);
  centerOffset.position.set(0, -modelHeight * 0.5, 0);
  modelTransform.rotation.set(...['rotX','rotY','rotZ'].map(k => THREE.MathUtils.degToRad(+S[k])));
  modelTransform.scale.set(+S.scaleX, +S.scaleY, +S.scaleZ);
  placement.updateMatrixWorld(true);
  transformAnchor.position.copy(placement.position);
  transformAnchor.position.y += transformAnchorHeight();
  transformAnchor.quaternion.copy(modelTransform.quaternion);
  if (editMode === 'scale') transformAnchor.scale.copy(modelTransform.scale);
  else transformAnchor.scale.setScalar(1);
  transformAnchor.updateMatrixWorld(true);
  updateContactShadow();
}
function syncTransformUI() {
  for (const axis of ['x', 'y', 'z']) {
    for (const [prefix, key] of [['pos', 'pos'], ['rot', 'rot'], ['scale', 'scale']]) {
      const input = $('c-' + prefix + '-' + axis);
      input.disabled = !model;
      if (prefix === 'pos') input.step = Math.max(0.0001, modelHeight / 100).toPrecision(2);
      input.value = Number((+S[key + axis.toUpperCase()]).toFixed(4));
    }
  }
  for (const id of ['b-move','b-rotate','b-scale','b-position-reset','b-ground']) $(id).disabled = !model;
  for (const [id, mode] of [['b-orbit','orbit'],['b-move','translate'],['b-rotate','rotate'],['b-scale','scale']]) {
    $(id).setAttribute('aria-pressed', String(editMode === mode));
  }
  $('position-fields').hidden = editMode === 'rotate' || editMode === 'scale';
  $('rotation-fields').hidden = editMode !== 'rotate';
  $('scale-fields').hidden = editMode !== 'scale';
  $('transform-axis-row').hidden = !isEditing();
  $('c-transform-axis').value = axisConstraint;
  $('b-position-reset').textContent = editMode === 'rotate' ? 'Reset rotation' : editMode === 'scale' ? 'Reset scale' : 'Reset position';
  const names = {orbit:'Position in model units.',translate:'Move · world axes',rotate:'Rotate · world axes · degrees',scale:'Scale · local axes · 1 = original size'};
  const pending = keyboardTransform && keyboardTransform.text;
  $('transform-status').textContent = names[editMode] + (axisConstraint ? ' · ' + axisConstraint : '')
    + (pending ? ' · ' + pending + (editMode !== 'scale' && !axisConstraint ? ' — choose X, Y or Z' : ' — Enter to apply, Esc to cancel') : '');
}
function setAxisConstraint(axis) {
  axisConstraint = axis;
  transform.showX = !axis || axis === 'X';
  transform.showY = !axis || axis === 'Y';
  transform.showZ = !axis || axis === 'Z';
  transform.axis = null;
  if (keyboardTransform) applyKeyboardValue();
  syncTransformUI();
}
function setEditMode(mode) {
  editMode = model && !EMBED ? mode : 'orbit';
  transform.enabled = isEditing();
  if (isEditing()) {
    transform.setMode(editMode);
    transform.setSpace(editMode === 'scale' ? 'local' : 'world');
    applyModelTransform(); transform.attach(transformAnchor);
  } else { transform.detach(); controls.enabled = true; }
  syncAutoRotate();
  setAxisConstraint('');
}
function cancelTransform() {
  if (transform.dragging) {
    const before = dragSnapshot;
    transform.reset(); transform.dragging = false; transform.axis = null;
    if (before) Object.assign(S, before);
    dragSnapshot = null; controls.enabled = true;
  } else if (keyboardTransform) Object.assign(S, keyboardTransform.before);
  keyboardTransform = null; applyModelTransform(); syncTransformUI(); markChange('gizmo');
}
function startKeyboardTransform(mode) {
  if (keyboardTransform || transform.dragging) cancelTransform();
  setEditMode(mode);
  showPage('model'); $('transform-group').open = true;   // the typed amount is shown there
  keyboardTransform = {before: captureTransform(), text:''};
}
function applyKeyboardValue() {
  if (!keyboardTransform) return;
  const {before, text} = keyboardTransform;
  Object.assign(S, before);
  const amount = text.trim() === '' ? NaN : Number(text);
  if (Number.isFinite(amount)) {
    if (editMode === 'translate' && axisConstraint) {
      const axis = axisConstraint;
      S['pos' + axis] = before['pos' + axis] + amount;
    } else if (editMode === 'rotate' && axisConstraint) {
      // Compose a world-axis rotation instead of adding Euler angles on a tilted model.
      const axis = axisConstraint;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...['rotX','rotY','rotZ'].map(k => THREE.MathUtils.degToRad(before[k]))));
      const v = new THREE.Vector3(axis === 'X' ? 1 : 0, axis === 'Y' ? 1 : 0, axis === 'Z' ? 1 : 0);
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(v, THREE.MathUtils.degToRad(amount)));
      const e = new THREE.Euler().setFromQuaternion(q);
      S.rotX = THREE.MathUtils.radToDeg(e.x); S.rotY = THREE.MathUtils.radToDeg(e.y); S.rotZ = THREE.MathUtils.radToDeg(e.z);
    } else if (editMode === 'scale' && amount > 0) {
      for (const axis of axisConstraint ? [axisConstraint] : ['X','Y','Z']) S['scale' + axis] = before['scale' + axis] * amount;
    }
  }
  applyModelTransform(); syncTransformUI(); markChange('gizmo');
}
function updateContactShadow() {
  if (!shadowMesh || !model) return;
  const box = new THREE.Box3().setFromObject(pivot, true);
  const center = box.getCenter(new THREE.Vector3());
  shadowMesh.position.x = center.x; shadowMesh.position.z = center.z;
  const footprint = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.2;
  const shadowScale = footprint / shadowMesh.userData.baseFoot;
  shadowMesh.scale.set(shadowScale, 1, shadowScale);
  shadowMesh.material.opacity = Math.max(0, 1 - Math.max(0, box.min.y) / (modelHeight * 0.75));
}
for (const [id, mode] of [['b-orbit','orbit'],['b-move','translate'],['b-rotate','rotate'],['b-scale','scale']]) {
  $(id).addEventListener('click', () => { keyboardTransform = null; setEditMode(mode); });
}
$('c-transform-axis').addEventListener('change', e => setAxisConstraint(e.target.value));
for (const prefix of ['pos','rot','scale']) for (const axis of ['x', 'y', 'z']) {
  const input = $('c-' + prefix + '-' + axis);
  input.addEventListener('input', () => {
    if (!Number.isFinite(input.valueAsNumber)) return;
    if (prefix === 'scale' && (input.valueAsNumber < 0.01 || input.valueAsNumber > 100)) return;
    keyboardTransform = null;
    S[prefix + axis.toUpperCase()] = input.valueAsNumber;
    applyModelTransform();
  });
  input.addEventListener('change', syncTransformUI);
}
$('b-position-reset').addEventListener('click', () => {
  keyboardTransform = null;
  const prefix = editMode === 'rotate' ? 'rot' : editMode === 'scale' ? 'scale' : 'pos';
  for (const axis of ['X','Y','Z']) S[prefix + axis] = prefix === 'scale' ? 1 : 0;
  applyModelTransform(); syncTransformUI();
});
$('b-ground').addEventListener('click', () => {
  if (!model) return;
  keyboardTransform = null;
  placement.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(pivot, true);
  S.posY = +S.posY - box.min.y;
  applyModelTransform(); syncTransformUI();
});

// keepCamera: re-pose and re-orient without re-framing, for changes that don't move the model
// in the frame (switching animation). Loading and explicit flips still re-frame.
function orient(keepCamera = false) {
  if (!model) return;
  // Pose the first frame, then rotate the whole character so head is above feet and it faces the camera.
  placement.position.set(0, 0, 0);
  modelTransform.position.set(0, 0, 0); modelTransform.quaternion.identity(); modelTransform.scale.setScalar(1);
  centerOffset.position.set(0, 0, 0);
  placement.updateMatrixWorld(true);
  pivot.quaternion.identity(); pivot.position.set(0, 0, 0);
  if (mixer) mixer.update(0);
  placement.updateMatrixWorld(true);
  const q = new THREE.Quaternion();
  if (S.upright) {
    const head = findBone(/head$/i) || findBone(/head/i);
    const lf = findBone(/left_?foot$/i), rf = findBone(/right_?foot$/i);
    const hips = findBone(/hips$/i) || findBone(/pelvis/i);
    const ls = findBone(/left_?(shoulder|arm)$/i), rs = findBone(/right_?(shoulder|arm)$/i);
    if (head && (hips || (lf && rf))) {
      const base = (lf && rf) ? wpos(lf).add(wpos(rf)).multiplyScalar(0.5) : wpos(hips);
      const up = wpos(head).sub(base).normalize();
      const Y = new THREE.Vector3(0, 1, 0);
      if (up.dot(Y) < -0.999) q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
      else q.setFromUnitVectors(up, Y);
      if (ls && rs) {
        const lr = wpos(ls).sub(wpos(rs)).applyQuaternion(q); // character's left, in fixed space
        const fwd = new THREE.Vector3().crossVectors(lr, Y); fwd.y = 0;
        if (fwd.lengthSq() > 1e-6) {
          const ang = Math.atan2(fwd.x, fwd.z);
          q.premultiply(new THREE.Quaternion().setFromAxisAngle(Y, -ang));
        }
      }
    }
  }
  if (S.flipX) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
  if (S.turnY) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
  pivot.quaternion.copy(q);
  pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(pivot, true);
  const c = box.getCenter(new THREE.Vector3());
  modelHeight = Math.max(box.max.y - box.min.y, 0.001);
  pivot.position.set(-c.x, -box.min.y, -c.z);
  pivot.updateMatrixWorld(true);
  applyModelTransform(); syncTransformUI();
  buildFloor();
  if (keepCamera) controls.update(); else frame();
}

function frame() {
  if (!model) return;
  applyModelTransform();
  const box = new THREE.Box3().setFromObject(pivot, true);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const h = size.y, top = box.max.y;
  let ty, fitH;
  if (S.framing === 'face') { fitH = h * 0.24; ty = top - fitH * 0.5; }
  else if (S.framing === 'bust') { fitH = h * 0.52; ty = top - fitH * 0.5; }
  else { fitH = h * 1.08; ty = box.min.y + h * 0.5; }
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const fitW = Math.max(size.x, size.z) * (S.framing === 'full' ? 1.1 : 0.9);
  const dist = Math.max((fitH / 2) / Math.tan(fov / 2), (fitW / 2) / (Math.tan(fov / 2) * camera.aspect)) * 1.12;
  controls.target.set(center.x, ty, center.z);
  camera.position.set(center.x, ty + fitH * 0.04, center.z + dist);
  camera.near = dist / 100; camera.far = dist * 50; camera.updateProjectionMatrix();
  controls.minDistance = dist * 0.25; controls.maxDistance = dist * 4;
  controls.update();
}

function playAnim(i, keepCamera = false) {
  if (!mixer) return;
  actions.forEach(a => a.stop());
  if (i >= 0 && actions[i]) actions[i].reset().play();
  orient(keepCamera);
}

function parseGLTF(buf, path, manager) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader(manager);
    // Use <img>-based texture loading instead of fetch(): works for blob: images inside .glb files
    // on hosts that restrict fetch. GLTFLoader picks its texture loader synchronously inside parse().
    const own = Object.prototype.hasOwnProperty.call(window, 'createImageBitmap');
    const saved = window.createImageBitmap;
    try { window.createImageBitmap = undefined; loader.parse(buf, path, resolve, reject); }
    catch (e) { reject(e); }
    finally { if (own) window.createImageBitmap = saved; else delete window.createImageBitmap; }
  });
}

function showError(msg, err) {
  console.error(err);
  $('status').hidden = false;
  $('status').innerHTML = '';
  const a = document.createElement('div'); a.textContent = msg;
  const b = document.createElement('div'); b.textContent = String((err && err.message) || err || '').slice(0, 220);
  b.style.cssText = 'font: 12px ui-monospace, Menlo, monospace; color: var(--dim); margin-top: 10px; max-width: 46ch;';
  $('status').append(a, b);
  say(msg[0] + msg.slice(1).toLowerCase() + ' ' + b.textContent);
}

// Why a model came out flat is the one thing worth saying plainly, and the two reasons need
// different answers: textures that exist but were not handed over, versus materials that never
// named a texture at all (procedural or node-based ones, which no importer can recover).
function reportTextures(missing, quiet) {
  const el = $('tex-report');
  const names = [...new Set(missing)];
  if (names.length) {
    const shown = names.slice(0, 5).join(', ');
    const more = names.length > 5 ? `, and ${names.length - 5} more` : '';
    el.hidden = false;
    const many = names.length > 1;
    el.textContent = `${names.length} texture file${many ? 's' : ''} missing: ${shown}${more}. `
      + `Drop ${many ? 'them' : 'it'} onto the viewer together with the model, or re-export as .glb so the textures travel inside the file.`;
    if (!quiet) { toast(`${names.length} texture${many ? 's' : ''} missing \u2014 see the Model tab`); showPage('model'); }
    return true;
  }
  if (modelTextures.size === 0) {
    el.hidden = false;
    el.textContent = "This model's materials do not name any textures, so there is nothing to load. "
      + 'That is usually a procedural or node-based material, which .obj and .fbx cannot carry: bake it to an image '
      + 'in your 3D tool, then export .glb. Toon shading is on so the model still reads cleanly.';
    if (!quiet) { toast('Model carries no textures \u2014 see the Model tab'); showPage('model'); }
    return true;
  }
  el.hidden = true;
  return false;
}

let blobUrls = [];
// One load at a time: a second load would revoke the first one's blob URLs mid-parse and race
// the createImageBitmap swap in parseGLTF, leaving a half-built scene.
let loadingModel = false;
// `opened` is a project being reopened (see "projects"): its settings replace the ones on screen.
async function loadModel(source, opened) {
  if (loadingModel) { toast('Still loading the previous model'); return; }
  if (unsaved) keepNow();                  // the project on screen, before this one replaces it
  loadingModel = true;
  let loaded = false, motions = [];
  try {
    loaded = await readModel(source, opened, motions);
    return loaded;
  } finally {
    loadingModel = false;
    // Every texture is on the GPU by the time readModel returns, so the blobs have no further use.
    // Keeping them alive pins each dropped file in memory for the rest of the session.
    blobUrls.forEach(u => URL.revokeObjectURL(u)); blobUrls = [];
    if (loaded) {
      projectId = opened ? opened.id : store.newId();
      history.reset();
    }
    if (motions.length) addMotions(motions, loaded);
  }
}
// `motions` collects files that turn out to be animations for the model instead of a model.
async function readModel(source, opened, motions) {
  $('status').hidden = false; $('status').textContent = 'LOADING TAPE…';
  let result, label, kept = null, added = { kept: [], added: [] };
  let loose = [];
  const missingTex = [], used = new Set();   // the files this model really needed, which its project keeps
  try {
    if (typeof source === 'string') {
      // A request that stalls rather than fails never settles, and loadModel's `finally` would never
      // run: loadingModel would stay true and refuse every later drop until the page was reloaded.
      const res = await fetch(source, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`Server answered ${res.status} for ${source}`);
      const buf = await res.arrayBuffer();
      let path = THREE.LoaderUtils.extractUrlBase(source); if (path === './') path = '';
      result = await parseGLTF(toGLB(buf), path);
      label = 'Glitter (sample)';
    } else {
      const files = [...source];
      const possible = ['glb', 'gltf', 'fbx', 'obj'].flatMap(x => files.filter(f => extOf(f.name) === x));
      if (!possible.length) throw new Error('No model found. Supported: .glb, .gltf, .fbx, .obj');
      // Every other dropped file (textures, .mtl, .bin) is served to the loaders by file name.
      const urlByName = new Map(), fileByName = new Map();
      for (const f of files) { const u = URL.createObjectURL(f); blobUrls.push(u); urlByName.set(baseName(f.name), u); fileByName.set(baseName(f.name), f); }
      const manager = new THREE.LoadingManager();
      // A dropped model must never reach the network. A .gltf, .obj or .mtl can name an absolute
      // URL, and loading it would send the visitor's address to that host. Only the dropped files
      // are served; anything else resolves to a dead data: URL, so the texture is simply missing.
      manager.setURLModifier(u => {
        if (u.startsWith('blob:') || u.startsWith('data:')) return u;
        const local = urlByName.get(baseName(u));
        if (local) { used.add(fileByName.get(baseName(u))); return local; }
        // Reported in the Model tab afterwards: the console is the wrong place for the one fact
        // that tells someone why their model came out flat. Only name things that are actually a
        // file someone could go and find; exporters emit placeholders like "." for empty image
        // slots, and listing those as missing would send people looking for a file that never was.
        const name = baseName(u);
        if (/\.[a-z0-9]{2,5}$/.test(name)) missingTex.push(name);
        return DEAD_URL;
      });
      // .fbx and .obj parse synchronously but kick their textures off in the background, so without
      // this the materials get read while every texture still looks equally unloaded.
      let started = false;
      manager.onStart = () => { started = true; };
      const drained = new Promise(res => { manager.onLoad = res; });
      // The first file with something to see in it is the model. The rest can hold animations for it.
      let main;
      for (main of possible) {
        used.clear(); missingTex.length = 0; used.add(main);
        const ext = extOf(main.name);
        if (ext === 'glb') {
          result = await parseGLTF(await main.arrayBuffer(), '', manager);
        } else if (ext === 'gltf') {
          const json = JSON.parse(await main.text());
          const bytes = new Map();
          for (const f of files) if (extOf(f.name) === 'bin') { bytes.set(baseName(f.name), new Uint8Array(await f.arrayBuffer())); used.add(f); }
          result = await parseGLTF(packGLTF(json, bytes), '', manager);
        } else if (ext === 'fbx') {
          const group = new FBXLoader(manager).parse(await main.arrayBuffer(), '');
          result = { scene: group, animations: group.animations || [] };
        } else {
          const obj = new OBJLoader(manager);
          const mtl = files.find(f => extOf(f.name) === 'mtl');
          if (mtl) used.add(mtl);
          if (mtl) { const mats = new MTLLoader(manager).parse(await mtl.text(), ''); mats.preload(); obj.setMaterials(mats); }
          result = { scene: obj.parse(await main.text()), animations: [] };
        }
        if (opened || hasShape(result.scene)) break;
        if (result.animations.length) motions.push(main);
        result = null;
      }
      if (!result) {
        if (motions.length && model) { $('status').hidden = true; return false; }
        throw new Error(motions.length ? 'That file only holds an animation. Open a model first, then add it' : 'There is no model in that file');
      }
      label = main.name;
      if (!opened) motions.push(...possible.slice(possible.indexOf(main) + 1).filter(f => ['fbx', 'glb'].includes(extOf(f.name))));
      // Give the textures a bounded chance to finish; a wedged one must not hold the model hostage.
      if (started) await Promise.race([drained, new Promise(r => setTimeout(r, 15000))]);
      kept = opened ? files : await Promise.all([...used].map(copyOf));
      if (!opened) loose = files.filter(f => !used.has(f) && /^image\//.test(f.type));
      if (!opened) { S.framing = 'full'; S.anim = 0; S.flipX = false; S.turnY = false; resetModelTransform(); }
    }
    if (opened && opened.motions.length) added = await fitMotions(result.scene, opened.motions);
    if (opened) opened.apply();
    assets.model = kept; assets.eyes = null; assets.motions = added.kept;
  } catch (err) {
    showError('COULD NOT READ THAT MODEL.', err);
    return false;
  }
  try {
    setupModel(result, added.added);
    if (!opened) startClips();
    await eyesOnLoad(opened && opened.eyes, typeof source === 'string', loose);
    $('fname').textContent = label;
    const isSample = typeof source === 'string';
    $('b-sample').disabled = isSample;
    $('b-sample').textContent = isSample ? 'Sample loaded' : 'Sample character';
    projectName = opened ? opened.name : isSample ? 'Glitter' : label.replace(/\.[^.]+$/, '');
    renderer.domElement.setAttribute('aria-label', '3D viewer showing ' + projectName);
    if (opened) { applyAll(); opened.view(); }
    syncUI();
    if (!isSample) {
      const issue = reportTextures(missingTex, !!opened);
      if (opened) return true;
      if (modelTextures.size === 0 && S.shading !== 'toon') { S.shading = 'toon'; applyAll(); syncUI(); }
      if (!issue) toast('Loaded ' + label);
    } else $('tex-report').hidden = true;
    return true;
  } catch (err) {
    showError('MODEL LOADED, BUT THE VIEWER HIT AN ERROR.', err);
    return false;
  }
}

const hasShape = (root) => { let yes = false; root.traverse(o => { yes ||= !!(o.isMesh || o.isLine || o.isPoints); }); return yes; };
function setupModel(gltf, added = []) {
  if (model) { pivot.remove(model); mixer && mixer.stopAllAction(); disposeModel(model); }
  model = gltf.scene;
  pivot.add(model);
  prepareMaterials(model);
  applyShading(); applyTextureFilter(true);
  mixer = new THREE.AnimationMixer(model);
  mixer.timeScale = S.speed;
  // Body clips are the ones that move bones; tiny helper clips (like a face swap) play alongside.
  const { body, extra } = bodyClips(gltf.animations);
  if (!body.length && extra.length) body.push(...extra.splice(0));     // simple object animations
  ownAnims = body.length;
  actions = [...body, ...added].map(c => mixer.clipAction(c));
  extra.forEach(c => mixer.clipAction(c).play());
  if (S.anim >= actions.length) S.anim = actions.length ? 0 : -1;
  listAnims();
  playAnim(+S.anim);
  setEditMode(editMode);
  updateExportInfo();
  $('status').hidden = true;
}

/* ---------- sizing ---------- */
let W = 1, H = 1;
function resize() {
  const r = stage.getBoundingClientRect();
  W = Math.max(1, r.width); H = Math.max(1, r.height);
  renderer.setSize(W, H, false);
  camera.aspect = W / H; camera.updateProjectionMatrix();
  applyPixel();
}
// The look is defined for a viewer 900px tall and scales with the viewer's height, so a small or
// large embed shows the same image (same number of pixel rows, same split/grain/scanline size).
const REF_H = 900;
function applyPixel() {
  const dpr = renderer.getPixelRatio();
  if (chainOn()) { applyMachine(dpr); return; }
  const k = S.fixedScale === false ? 1 : H / REF_H;
  const px = S.pixel <= 1 ? 1 / dpr : Math.max(1 / dpr, S.pixel * k);   // screen px per rendered pixel
  const lw = Math.max(16, Math.round(W / px)), lh = Math.max(16, Math.round(H / px));
  const samples = (S.pixel <= 1 && !(S.outline > 0)) ? 4 : 0;           // smooth edges for the Clean look
  if (rt.samples !== samples) { rt.dispose(); rt.samples = samples; }
  rt.setSize(lw, lh);
  post.uniforms.lowRes.value.set(lw, lh);
  post.uniforms.outRes.value.set(W * dpr, H * dpr);
  post.uniforms.dpr.value = dpr * k;   // device px per reference px
  post.uniforms.cellPx.value = Math.max(3, S.cell * dpr * k);
  fitBackground();
  const g = 1 + S.wobble * 5;
  snapUniforms.uSnapRes.value.set(lw * 0.5 / g, lh * 0.5 / g);
  snapUniforms.uSnap.value = S.wobble > 0 ? 1 : 0;
}
// Signal chain: the machine decides the resolution and the screen pass does the enlarging.
function applyMachine(dpr) {
  const m = machineOf(S), { lw, lh } = fitMachine(S, Math.floor(W * dpr), Math.floor(H * dpr));
  if (rt.samples !== m.samples) { rt.dispose(); rt.samples = m.samples; }
  const finer = m.sprite ? FINER : 1;
  rt.setSize(lw * finer, lh * finer);
  fitBackground();
  const step = 1 + 2 * S.machineAmt;   // vertices land on whole machine pixels, coarser as quirks go up
  snapUniforms.uSnapRes.value.set(lw * 0.5 / step, lh * 0.5 / step);
  snapUniforms.uSnap.value = m.wobbles && S.machineAmt > 0 ? 1 : 0;
}
new ResizeObserver(() => { if (!exporting && !recording) resize(); }).observe(stage);

/* ---------- apply settings ---------- */
const fogAmount = () => chainOn() ? machineOf(S).fog : S.fog;
function applyAll() {
  for (const k of ['chroma', 'bleed', 'grain', 'scan', 'jitter', 'levels', 'dither', 'sat', 'contrast', 'vignette']) post.uniforms[k].value = +S[k];
  applyBackground();
  syncAutoRotate();
  snapUniforms.uAffine.value = chainOn() ? (machineOf(S).wobbles ? Math.min(1, S.machineAmt * 2) : 0) : +S.affine || 0;
  snapUniforms.uSharp.value = spriteOn() ? -0.5 : 0;
  const fog = fogAmount();
  if (fog > 0 && !scene.fog) scene.fog = new THREE.Fog(S.bg, 1, 100);
  if (!(fog > 0) && scene.fog) scene.fog = null;
  applyPalette();
  post.uniforms.styleMode.value = S.style === 'halftone' ? 2 : S.style === 'ascii' ? 1 : 0;
  post.uniforms.outline.value = +S.outline || 0;
  const hx = (h) => { const n = parseInt(String(h).slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  post.uniforms.outlineColor.value.set(...hx(S.outlineColor));
  post.uniforms.paper.value.set(...hx(S.paper));
  post.uniforms.crt.value = +S.crt || 0; post.uniforms.glow.value = +S.glow || 0; post.uniforms.mask.value = +S.mask || 0;
  if (mixer) mixer.timeScale = S.speed;
  $('osd').hidden = !S.osd || chainOn();   // the signal chain draws its own, inside the picture
  updateExportInfo();
  applyPixel(); applyShading(); applyTextureFilter();
}

/* ---------- panel ---------- */
const controlsEl = $('controls');
const inputs = {};
for (const grp of SCHEMA) {
  if (grp.internal) continue;
  const box = document.createElement(grp.collapsed ? 'details' : 'div'); box.id = 'fs-' + grp.group.replace(' ', '-');
  if (grp.collapsed) { box.className = 'group'; box.innerHTML = `<summary>${grp.group}</summary><div class="group-body"></div>`; }
  else {
    box.className = 'card'; box.innerHTML = `<h2 id="${box.id}-name">${grp.group}</h2>`;
    box.setAttribute('role', 'group'); box.setAttribute('aria-labelledby', box.id + '-name');
  }
  const fs = grp.collapsed ? box.lastChild : box;
  for (const it of grp.items) {
    const id = 'c-' + it.key;
    let el;
    if (it.type === 'toggle') {
      el = document.createElement('label'); el.className = 'toggle'; el.htmlFor = id;
      el.innerHTML = `${it.label}<input type="checkbox" id="${id}">`;
    } else if (it.type === 'color') {
      el = document.createElement('div'); el.className = 'row';
      el.innerHTML = `<label for="${id}">${it.label}</label><input type="color" id="${id}">`;
    } else if (it.type === 'select') {
      el = document.createElement('div'); el.className = 'row';
      el.innerHTML = `<label for="${id}">${it.label}</label><select id="${id}">${it.options.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`;
    } else {
      el = document.createElement('div'); el.className = 'row';
      el.innerHTML = `<label for="${id}">${it.label}</label><output aria-live="off" for="${id}" id="${id}-o"></output><input type="range" id="${id}" min="${it.min}" max="${it.max}" step="${it.step}">`;
    }
    el.dataset.key = it.key;
    fs.appendChild(el);
    inputs[it.key] = it;
  }
  controlsEl.appendChild(box);
}

// Each engine shows only the controls it reads.
const CHAIN_ROWS = new Set(Object.keys(CHAIN_DEFAULTS));
const SHARED_ROWS = new Set(['shading', 'osd', 'separate']);
function syncEngineUI() {
  const on = chainOn();
  for (const fs of controlsEl.children) {
    for (const row of fs.querySelectorAll('[data-key]')) {
      const k = row.dataset.key;
      row.hidden = !(SHARED_ROWS.has(k) || CHAIN_ROWS.has(k) === on);
    }
    fs.hidden = ![...fs.querySelectorAll('[data-key]')].some(row => !row.hidden);
  }
  document.querySelector('[data-key="tapeAmt"]').hidden = !on || S.tape === 'direct';
  document.querySelector('[data-key="copies"]').hidden = !on || S.tape !== 'vhs';
  $('fs-Sprite').hidden = $('sheet-options').hidden = !spriteOn();
  if (!spriteOn() && !$('sheet-preview').hidden) stopPreview();
  // Up to four colors shade the whole model alike, so there is nothing to take from it.
  document.querySelector('[data-key="spriteTints"]').hidden = !(S.sprite === 'own' || (S.sprite === 'custom' && S.customPal.length > 4));
  $('c-sprite').querySelector('[value="custom"]').disabled = S.customPal.length < 2;
  document.querySelector('[data-key="screenAmt"]').hidden = !on || S.screen === 'flat';   // a flat capture has nothing to strengthen
  document.querySelector('[for="c-machineAmt"]').textContent = spriteOn() ? 'Shadows and detail' : 'Machine quirks';
  document.querySelector('[data-key="shading"]').hidden = spriteOn();
  document.querySelector('[data-key="separate"]').hidden = !busyBehind();
  $('palette-tools').hidden = on;
  document.querySelectorAll('[data-combo]').forEach(b => b.setAttribute('aria-pressed',
    String(on && Object.entries(COMBOS[b.dataset.combo]).every(([k, v]) => S[k] === v))));
}

function syncUI() {
  syncEngineUI();
  for (const [k, it] of Object.entries(inputs)) {
    const el = $('c-' + k);
    if (it.type === 'toggle') el.checked = !!S[k];
    else if (it.type === 'select' || it.type === 'color') el.value = S[k];
    else { el.value = S[k]; $('c-' + k + '-o').textContent = it.fmt ? it.fmt(+S[k]) : fmtNum(+S[k]); }
  }
  $('c-bgmode').value = S.bgMode; $('c-floor').value = S.floor; $('c-floorcolor').value = S.floorColor;
  $('c-tilesize').value = S.tileSize; $('c-tilesize-o').textContent = fmtNum(+S.tileSize) + '×';
  $('floor-options').hidden = S.floor === 'off';
  $('c-skyrotation').value = S.skyRotation; $('c-skyrotation-o').textContent = S.skyRotation + '°';
  $('sky-options').hidden = S.bgMode !== 'sky';
  $('bg-image-name').hidden = !bgTex || S.bgMode === 'color';
  $('sky-info').textContent = !bgTex
    ? 'Choose a 2:1 equirectangular panorama using Backdrop image. The sky surrounds the scene as you orbit.'
    : Math.abs(bgTex.image.width / bgTex.image.height - 2) > 0.05
      ? 'This image is not 2:1. It will wrap around the sky, but may stretch or show a seam. A seamless equirectangular panorama works best.'
      : 'For a seamless sky, use a 360° equirectangular panorama. Drag in the viewport to look around; use Sky rotation to set its direction.';
  syncTransformUI();
  renderSwatches();
  $('eye-options').hidden = !blink.stages; $('b-eyes').textContent = blink.stages ? 'Change eye pictures\u2026' : 'Add eye pictures\u2026';
  $('c-eyes').value = S.eyes; $('c-eyes').querySelector('[value=half]').disabled = blink.stages < 2;
  $('blink-row').hidden = S.eyes !== 'blink'; $('c-blink').value = S.blinkEvery; $('c-blink-o').textContent = +S.blinkEvery + 's';
  $('c-anim').value = $('x-anim').value = S.anim; $('b-motion-del').hidden = S.anim < ownAnims;
  $('c-speed').value = S.speed; $('c-speed-o').textContent = (+S.speed).toFixed(2) + '×';
  $('c-framing').value = S.framing; $('c-autorotate').checked = !!S.autorotate; $('c-upright').checked = !!S.upright; $('c-bg').value = S.bg;
  document.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset === S.preset)));
}

controlsEl.addEventListener('input', (e) => {
  const k = e.target.id.replace(/^c-/, ''); const it = inputs[k]; if (!it) return;
  S[k] = it.type === 'toggle' ? e.target.checked : (it.type === 'select' || it.type === 'color') ? e.target.value : +e.target.value;
  S.preset = 'custom'; applyAll(); syncUI();
});
document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
  Object.assign(S, PRESETS[b.dataset.preset]); S.preset = b.dataset.preset; applyAll(); syncUI();
}));
document.querySelectorAll('[data-combo]').forEach(b => b.addEventListener('click', () => {
  Object.assign(S, COMBOS[b.dataset.combo], { engine: 'chain', preset: 'custom' }); applyAll(); syncUI();
}));
$('c-eyes').addEventListener('change', e => { S.eyes = e.target.value; eyeTime = 0; blink.show(eyesFor(0)); syncUI(); });
$('c-blink').addEventListener('input', e => { S.blinkEvery = +e.target.value; syncUI(); });
$('b-motion').addEventListener('click', () => $('motionfile').click());
$('motionfile').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) addMotions(files); });
$('b-motion-del').addEventListener('click', removeMotion);
$('b-eyes').addEventListener('click', () => $('eyefile').click());
$('eyefile').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) addEyes(files); });
$('c-framing').addEventListener('change', e => { S.framing = e.target.value; frame(); });
$('c-speed').addEventListener('input', e => { S.speed = +e.target.value; applyAll(); syncUI(); });
$('c-autorotate').addEventListener('change', e => { S.autorotate = e.target.checked; applyAll(); });
$('c-upright').addEventListener('change', e => { S.upright = e.target.checked; orient(); });
$('c-bg').addEventListener('input', e => { S.bg = e.target.value; applyAll(); });
$('b-flip').addEventListener('click', () => { S.flipX = !S.flipX; orient(); });
$('b-turn').addEventListener('click', () => { S.turnY = !S.turnY; orient(); });
$('b-reset').addEventListener('click', () => { frame(); touch(); });
const setPaused = (p) => { paused = p; syncAutoRotate(); $('b-pause').textContent = p ? 'Play' : 'Pause'; $('osdMode').textContent = p ? 'PAUSE ❚❚' : 'PLAY ▶'; $('b-embed-pause').textContent = $('b-pause').textContent; };
setPaused(paused);
// A website viewer has no panel, so this is the only way to start it with a mouse.
$('b-embed-pause').hidden = !(EMBED && lessMotion.matches);
$('b-embed-pause').addEventListener('click', () => setPaused(!paused));
lessMotion.addEventListener('change', () => { if (lessMotion.matches) setPaused(true); $('b-embed-pause').hidden = !(EMBED && lessMotion.matches); });
$('b-pause').addEventListener('click', () => setPaused(!paused));

// Says something through a screen reader. Emptying the text first makes a repeated message count as new.
function say(msg) { const s = $('spoken'); s.textContent = ''; clearTimeout(say.t); say.t = setTimeout(() => s.textContent = msg, 60); }
function toast(msg, ms = 1800) { say(msg); const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, ms); }
$('b-copy').addEventListener('click', () => {
  const keep = { ...S }; delete keep.preset; delete keep.speed;
  const code = `window.VIEWER_CONFIG = ${JSON.stringify({ showPanel: false, model: 'model.glb', settings: keep }, null, 2)};`;
  const out = $('out'); out.value = code;
  const fallback = () => { out.hidden = false; out.focus(); out.select(); toast('Select and copy the code below'); };
  try { navigator.clipboard.writeText(code).then(() => { out.hidden = false; toast('Settings copied'); }, fallback); } catch { fallback(); }
});

// Pages of the panel. Arrow keys move between tabs, as in any desktop property sheet.
const tabs = [...document.querySelectorAll('[role=tab]')];
function showPage(name, focus = false) {
  for (const t of tabs) {
    const on = t.id === 'tab-' + name;
    t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
    if (on && focus) t.focus();
  }
}
for (const t of tabs) {
  t.addEventListener('click', () => { if (t.getAttribute('aria-selected') !== 'true') { showPage(t.id.slice(4)); t.closest('.rack').querySelector('.pages').scrollTop = 0; } });
  t.addEventListener('keydown', e => {
    const i = tabs.indexOf(t), to = { ArrowRight: i + 1, ArrowLeft: i - 1 + tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); showPage(tabs[to % tabs.length].id.slice(4), true);
  });
}
$('b-options').addEventListener('click', () => {
  const open = $('export-options').hidden;
  $('export-options').hidden = !open; $('b-options').setAttribute('aria-expanded', String(open));
  $('rack').classList.toggle('options-open', open);   // small screens show one or the other, see styles.css
});
// The collapsed export strip still says what a press will save.
function updateExportSummary() {
  const text = (id) => $(id).selectedOptions[0].text;
  $('x-summary').textContent = `${text('x-shape')}, ${text('x-size')}${$('x-transp').checked ? ', transparent PNG' : ''}`;
}
for (const id of ['x-shape', 'x-size', 'x-transp']) $(id).addEventListener('change', updateExportSummary);
updateExportSummary();

const rack = $('rack'), rackToggle = $('rackToggle');
function setRack(open) {
  if (!open && rack.contains(document.activeElement)) rackToggle.focus();   // hiding the panel must not lose your place
  rack.hidden = !open; rackToggle.textContent = open ? 'Hide' : 'Controls'; rackToggle.setAttribute('aria-label', open ? 'Hide controls' : 'Controls'); rackToggle.setAttribute('aria-expanded', String(open)); requestAnimationFrame(resize);
}
rackToggle.addEventListener('click', () => { if (!exporting && !recording) setRack(rack.hidden); });
window.addEventListener('keydown', (e) => {
  if (EMBED || exporting || recording) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!e.repeat) saveProject(); return; }
  // Undo is checked before the field guard so it still works while a slider or select has focus,
  // but text and number fields keep the browser's own undo.
  const typing = e.target.closest && e.target.closest('textarea, input[type="number"], input[type="text"], [contenteditable="true"]');
  if (!typing && (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
    e.preventDefault();
    travel(e.key === 'y' || e.key === 'Y' || e.shiftKey ? 1 : -1);
    return;
  }
  // Space is checked before the field guard for the same reason as undo: a slider keeps focus after
  // it is dragged, so the guard below would swallow the shortcut until the user clicked elsewhere.
  // A range input is the one control where the browser does nothing with Space; everywhere else it
  // activates a button or opens a list, so leave it alone there.
  const spaceTarget = e.target.closest && e.target.closest('input, select, textarea, button, summary, a, [contenteditable="true"]');
  if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && (!spaceTarget || spaceTarget.type === 'range')) {
    e.preventDefault(); setPaused(!paused); say(paused ? 'Paused' : 'Playing'); return;
  }
  if (e.target.closest && e.target.closest('input, select, textarea, [contenteditable="true"]')) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const key = e.key.toLowerCase();
  if (model && ['g','r','s'].includes(key)) {
    e.preventDefault(); startKeyboardTransform({g:'translate',r:'rotate',s:'scale'}[key]); return;
  }
  if (model && isEditing() && ['x','y','z'].includes(key) && !transform.dragging) {
    e.preventDefault();
    if (!keyboardTransform) keyboardTransform = {before:captureTransform(), text:''};
    setAxisConstraint(axisConstraint === key.toUpperCase() ? '' : key.toUpperCase()); return;
  }
  if (key === 'escape' && (keyboardTransform || transform.dragging)) {
    e.preventDefault(); cancelTransform(); return;
  }
  if (key === 'escape' && isEditing()) { e.preventDefault(); setEditMode('orbit'); return; }
  if (keyboardTransform && (key === 'enter' || key === 'backspace' || /^[0-9.\-]$/.test(key))) {
    e.preventDefault();
    if (key === 'enter') {
      const amount = Number(keyboardTransform.text);
      if (keyboardTransform.text && editMode !== 'scale' && !axisConstraint) { toast('Choose X, Y or Z before applying an amount'); return; }
      if (keyboardTransform.text && (!Number.isFinite(amount) || (editMode === 'scale' && amount <= 0))) {
        toast('Enter a valid number' + (editMode === 'scale' ? ' greater than zero' : '')); return;
      }
      keyboardTransform = null; syncTransformUI();
    } else {
      keyboardTransform.text = key === 'backspace' ? keyboardTransform.text.slice(0, -1) : keyboardTransform.text + key;
      applyKeyboardValue();
    }
    return;
  }
  if (e.key === 'h' || e.key === 'H') { if (CFG.showPanel !== false) setRack(rack.hidden); }
});
renderer.domElement.addEventListener('keydown', (e) => {
  if (exporting || recording || e.ctrlKey || e.metaKey || e.altKey) return;
  if (EMBED && e.code === 'Space') { e.preventDefault(); if (!e.repeat) { setPaused(!paused); say(paused ? 'Paused' : 'Playing'); } return; }
  if (!model || keyboardTransform || transform.dragging) return;   // there, minus belongs to the amount being typed
  if (e.key === 'Home') { e.preventDefault(); frame(); touch(); return; }
  const to = orbitByKey(e.key, camera.position.toArray(), controls.target.toArray(), controls.minDistance, controls.maxDistance);
  if (!to) return;
  e.preventDefault(); camera.position.fromArray(to); controls.update(); touch();
});
if (CFG.showPanel === false) { rack.hidden = true; rackToggle.hidden = true; }
else setRack(true);

/* ---------- files in: drop zone + picker ---------- */
$('b-load').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => { if (e.target.files.length) openFiles([...e.target.files]); e.target.value = ''; });
$('b-sample').addEventListener('click', () => {
  // loadModel turns a concurrent load away, and these would then be left applied to the model still
  // on screen: the number fields would read 0/1 while it sat wherever the user had put it.
  if (loadingModel) { toast('Still loading the previous model'); return; }
  S.framing = 'bust'; S.anim = 0; S.flipX = false; S.turnY = false;
  resetModelTransform(); loadModel(CFG.model || 'model.glb'); });
function openFiles(files) {
  const project = files.find(f => extOf(f.name) === EXTENSION);
  if (project) { openProjectFile(project); return; }
  const hasModel = files.some(f => ['glb', 'gltf', 'fbx', 'obj'].includes(extOf(f.name)));
  const img = files.find(f => /^image\//.test(f.type));
  if (!hasModel && img) openPicture(img); else loadModel(files);
}
// A PNG saved here brings its look back; any other picture becomes the backdrop. The Backdrop image
// button skips this, so a saved PNG can still be used as one.
async function openPicture(file) {
  let look;
  try { look = await getLook(file); } catch (err) { toast(err.message, 6000); return; }
  if (!look) { setBackgroundImage(file); return; }
  if (exporting || recording) return;
  history.push();                          // keep any edit still in progress as its own step
  const wanted = look.bgMode !== 'color' || look.floor === 'image';
  Object.assign(S, look); normalizeSceneImages(); S.preset = presetOf(S);
  applyAll(); buildFloor(); syncUI(); history.push();
  const missing = wanted && (S.bgMode !== look.bgMode || S.floor !== look.floor);
  toast(missing ? 'Look applied. Its backdrop or floor image isn\u2019t stored in the PNG' : 'Look applied from the picture', missing ? 5000 : 2500);
}
let dragDepth = 0;
stage.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; $('drop').hidden = false; });
stage.addEventListener('dragover', e => e.preventDefault());
stage.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
// Models arrive as a folder far more often than as a tidy pile of files, and dataTransfer.files
// leaves directories out entirely. Walk the entries so "drop the folder" actually works.
async function collectFiles(dt) {
  const flat = [...dt.files];
  const roots = [];
  // Must read items before the first await: the DataTransfer is emptied once the event returns.
  for (const it of dt.items || []) {
    if (it.kind !== 'file' || !it.webkitGetAsEntry) continue;
    const entry = it.webkitGetAsEntry();
    if (entry) roots.push(entry);
  }
  if (!roots.some(r => r.isDirectory)) return flat;
  const out = [];
  const walk = async (entry, depth) => {
    if (out.length >= 400 || entry.name.startsWith('.') || entry.name === '__MACOSX') return;
    if (entry.isFile) { out.push(await new Promise((res, rej) => entry.file(res, rej))); return; }
    if (!entry.isDirectory || depth >= 6) return;
    const reader = entry.createReader();
    // readEntries hands back one batch at a time and signals the end with an empty one.
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const child of batch) await walk(child, depth + 1);
    }
  };
  try { for (const r of roots) await walk(r, 0); } catch { return flat; }
  return out.length ? out : flat;
}

// Anything that misses the viewport — the rack is 336px of it — would otherwise be handled by the
// browser, which navigates the tab to the dropped file and takes the scene and every setting with it.
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('drop').hidden = true; });

stage.addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; $('drop').hidden = true;
  if (exporting || recording) return;
  collectFiles(e.dataTransfer).then(files => { if (files.length) openFiles(files); });
});

/* ---------- saving files ---------- */
function saveFile(filename, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('Saved ' + filename);
}

/* ---------- export rendering ---------- */
let exporting = false, recording = null;
const busy = (msg) => {
  $('busy').hidden = !msg; if (msg) $('busy').textContent = msg;
  // Every percent would be noise, so a long export is read out at the start and each quarter.
  const quarter = msg ? Math.floor((parseInt((/\d+(?=%)/.exec(msg) || [0])[0], 10)) / 25) : -1;
  if (quarter > busy.quarter && quarter < 4) say(msg[0] + msg.slice(1, 9).toLowerCase() + msg.slice(9).replace(/\s*(\d+%|…)$/, '') + (quarter ? `, ${quarter * 25}%` : ''));
  busy.quarter = quarter;
};
busy.quarter = -1;
// An inert panel drops keyboard focus, so exports hand it back to the button that started them.
let focusBefore = null;
function lockPanel(on) {
  if (on) focusBefore = rack.contains(document.activeElement) ? document.activeElement : null;
  rack.inert = on;
  if (!on && focusBefore) { focusBefore.focus({ preventScroll: true }); focusBefore = null; }
}
const nextFrame = () => new Promise(r => setTimeout(r, 0));
function exportDims(heightPx) {
  const shape = $('x-shape').value;
  const aspect = shape === 'screen' ? W / H : +shape;
  const h = Math.round(heightPx), w = Math.max(2, Math.round(h * aspect / 2) * 2);
  return [w, h];
}
function beginExport(w, h, transparent) {
  exporting = true;
  beginSpin();
  transform.enabled = false; lockPanel(true);
  renderer.setPixelRatio(1); renderer.setSize(w, h, false);
  W = w; H = h; camera.aspect = w / h; camera.updateProjectionMatrix(); applyPixel();
  if (transparent) { scene.background = null; renderer.setClearColor(0x000000, 0); post.uniforms.transparent.value = 1; }
}
function endExport() {
  renderer.setClearColor(0x000000, 1); post.uniforms.transparent.value = 0; applyBackground();
  endSpin();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); resize();
  exporting = false; transform.enabled = isEditing(); lockPanel(false); busy('');
}
function renderNow(includeEditor = true) {
  if (scene.fog) {
    const d = camera.position.distanceTo(controls.target), f = fogAmount();
    scene.fog.near = d * (0.6 + 1.6 * (1 - f)); scene.fog.far = scene.fog.near + d * (0.6 + 3 * (1 - f));
    // Fade into whatever is actually behind the model, not just the color picker.
    if (S.bgMode !== 'color' && bgAverage) scene.fog.color.copy(bgAverage);
    else scene.fog.color.set(S.bg);
  }
  post.uniforms.camNear.value = camera.near; post.uniforms.camFar.value = camera.far;
  renderer.setRenderTarget(rt); renderer.render(scene, camera);
  let picture = model && S.separate > 0 && busyBehind() ? separation.render(renderer, scene, camera, placement, rt, { amt: +S.separate, dim: !chainOn() && S.style === 'ascii' }) : rt;
  if (spriteOn()) picture = sprite.render(renderer, camera, placement, meshes.filter(m => m !== floorMesh), picture, S, { model, height: modelHeight, textured: modelTextures.size > 0, imported: S.customPal.map(h => hexToRGB(h).map(v => Math.round(v * 255))) });
  post.uniforms.tDiffuse.value = picture.texture;
  if (chainOn()) chain.render(renderer, picture, S, { ...chainClock, transparent: post.uniforms.transparent.value, osd: S.osd ? osd : null });
  else { renderer.setRenderTarget(null); renderer.render(postScene, postCam); }
  if (includeEditor && isEditing() && !exporting && !recording) {
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(editorScene, camera);
    renderer.autoClear = true;
  }
}
function readPixels(w, h) {
  const gl = renderer.getContext(), raw = new Uint8Array(w * h * 4), out = new Uint8ClampedArray(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return out;
}
// Loop timeline: one full turn and/or whole animation cycles, so the end meets the start.
function loopPlan() {
  const act = actions[S.anim];
  const spin = $('x-loop').value === 'spin';
  return { dur: loopLength({ clip: act ? act.getClip().duration : 0, speed: S.speed, spin }), spin, act };
}
// A turntable export orbits the camera, the same motion as on-screen auto-rotate, so the floor, the
// backdrop and the contact shadow move with it. Spinning the model instead left the scene around it
// standing still, and the camera direction here matches what auto-rotate shows.
const SPIN_AXIS = new THREE.Vector3(0, 1, 0);
let spinOffset = null;   // camera position relative to the orbit target when the loop started
function beginSpin() { spinOffset = camera.position.clone().sub(controls.target); }
function endSpin() {
  if (!spinOffset) return;
  camera.position.copy(controls.target).add(spinOffset);
  camera.lookAt(controls.target);
  spinOffset = null;
}
// Put the animation back where it was. setTime scales by the speed, and mixer.time already includes it.
function restorePose(time) { if (mixer) mixer.setTime(time / mixer.timeScale); }
function poseAt(t, plan) {
  if (plan.act && mixer) mixer.setTime(t);   // setTime applies the mixer's speed (timeScale)
  if (plan.spin && spinOffset) {
    camera.position.copy(spinOffset).applyAxisAngle(SPIN_AXIS, -(t / plan.dur) * Math.PI * 2).add(controls.target);
    camera.lookAt(controls.target);
  }
  blink.show(plan.still && S.eyes === 'blink' ? 0 : eyesFor(t, plan.dur));
  chainClock.t = t; chainClock.loop = plan.dur;
  osd.time = t; osd.paused = false;
  post.uniforms.time.value = 1 + (t / plan.dur) / 0.06;   // the rolling tape band also completes one pass
}

$('b-png').addEventListener('click', async () => {
  if (exporting || recording) return;
  const [w, h] = exportDims(+$('x-size').value);
  const transparent = $('x-transp').checked;
  busy('RENDERING PNG…'); await nextFrame();
  try {
    beginExport(w, h, transparent);
    blink.show(eyesFor(eyeTime));
    renderNow();
    const px = readPixels(w, h);
    endExport();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
    let blob = await new Promise(r => c.toBlob(r, 'image/png'));
    if ($('x-look').checked) blob = await putLook(blob, S).catch(() => blob);   // the picture matters more than its note
    await saveFile(`DreamWave_Studio-render-${w}x${h}.png`, blob);
  } catch (err) { endExport(); toast('PNG export failed: ' + err.message); console.error(err); }
});

$('b-gif').addEventListener('click', async () => {
  if (exporting || recording) return;
  const [w, h] = exportDims(+$('x-gif').value);
  const fps = +$('x-fps').value, plan = loopPlan();
  const n = frameCount(plan.dur, fps), delays = gifDelays(plan.dur, n);
  const wasTime = mixer ? mixer.time : 0;
  busy('RENDERING GIF 0%'); await nextFrame();
  try {
    beginExport(w, h, false);
    const gif = new GifWriter(w, h);
    for (let i = 0; i < n; i++) {
      poseAt(i / n * plan.dur, plan);
      renderNow();
      gif.addFrame(readPixels(w, h), delays[i]);
      if (i % 3 === 2) { busy(`RENDERING GIF ${Math.round((i + 1) / n * 100)}%`); await nextFrame(); }
    }
    endExport();
    restorePose(wasTime);
    const blob = new Blob([gif.finish()], { type: 'image/gif' });
    await saveFile(`DreamWave_Studio-loop-${w}x${h}.gif`, blob);
  } catch (err) { endExport(); toast('GIF export failed: ' + err.message); console.error(err); }
});

// Sprite sheet: columns are moments of an animation, rows are directions, and each animation on the
// sheet has its own block of rows. Everything is at the sprite's own size.
// Returns the sheet with its picture on a canvas, or null after saying why there is none.
async function renderSheet() {
  if (exporting || recording || !model || !spriteOn()) return null;
  const dirs = +$('x-dirs').value, list = clips.map(c => ({ ...c, act: actions[c.anim], frames: actions[c.anim] ? c.frames : 1, ...sheetSpan(c) }));
  const cols = Math.max(...list.map(c => c.frames)), total = dirs * list.reduce((n, c) => n + c.frames, 0);
  const wasTime = mixer ? mixer.time : 0, [w, h] = exportDims(linesOf(S));
  const was = { tape: S.tape, screen: S.screen, osd: S.osd }, hide = () => { for (const m of [floorMesh, shadowMesh]) if (m) m.visible = false; };
  const scenery = [floorMesh, shadowMesh].filter(m => m && m.visible);
  let playing = S.anim;
  const finish = () => {
    Object.assign(S, was); scenery.forEach(m => { m.visible = true; }); endExport();
    if (playing !== S.anim) playAnim(S.anim, true);     // also puts the floor back under this animation
    restorePose(wasTime);
  };
  busy('RENDERING SHEET 0%'); await nextFrame();
  let sheet;
  try {
    Object.assign(S, { tape: 'direct', screen: 'flat', osd: false });      // a game adds its own screen
    beginExport(w, h, true); hide();
    const frames = []; let done = 0;
    for (const { anim, act, dur, from, len, frames: n } of list) {
      if (anim !== playing) { playAnim(anim, true); playing = anim; hide(); }     // stands it on the same spot
      for (let d = 0; d < dirs; d++) for (let i = 0; i < cols; i++) {
        if (i >= n) { frames.push(null); continue; }
        poseAt(from + i / n * len, { act, dur, spin: false, still: true });   // a blink caught in one frame would repeat every loop
        camera.position.copy(spinOffset).applyAxisAngle(SPIN_AXIS, -d / dirs * Math.PI * 2).add(controls.target); camera.lookAt(controls.target);
        renderNow();
        frames.push(readPixels(w, h));
        if (++done % 4 === 0) { busy(`RENDERING SHEET ${Math.round(done / total * 100)}%`); await nextFrame(); }
      }
    }
    finish();
    sheet = packSheet(frames, w, h, cols);
  } catch (err) { finish(); toast('Sprite sheet failed: ' + err.message); console.error(err); return null; }
  if (!sheet) { toast('The model is out of view, so there is nothing to put on a sheet'); return null; }
  sheet.canvas = document.createElement('canvas'); sheet.canvas.width = sheet.w; sheet.canvas.height = sheet.h;
  sheet.canvas.getContext('2d').putImageData(new ImageData(sheet.data, sheet.w, sheet.h), 0, 0);
  sheet.dirs = dirs; sheet.clips = list.map(c => ({ name: c.name.trim() || animName(c.act ? c.anim : -1), frames: c.frames, dur: c.act ? c.len : 0 }));
  const seen = camera.position.clone().sub(controls.target);
  sheet.angle = Math.atan2(seen.x, seen.z) - S.rotY * Math.PI / 180;      // an oriented model faces +z
  return sheet;
}
// The animations on the sheet. The controls below the list always show, and change, the one at `clipAt`;
// its animation is also the one in the viewer.
let clips = [{ anim: 0, from: 0, to: 100, frames: 4, name: '' }], clipAt = 0;
function keepClip() {
  clips[clipAt] = { anim: S.anim, from: +$('x-from').value, to: +$('x-to').value, frames: +$('x-frames').value, name: $('x-clip-name').value };
  syncClips();
}
function clipLabel(c) {
  if (c.name.trim() || c.anim < 0) return c.name.trim() || animName(-1);
  const { from, len } = sheetSpan(c), parts = clips.filter(o => o.anim === c.anim).length > 1;     // tell two parts of one animation apart
  return animName(c.anim) + (parts ? `, ${from.toFixed(1)}\u2013${(from + len).toFixed(1)}s` : '');
}
function syncClips() {
  const several = clips.length > 1, dirs = +$('x-dirs').value;
  $('clip-list').hidden = $('b-clip-del').hidden = !several;
  $('clip-name-row').hidden = !several && !$('x-engine').checked;     // engines find an animation by its name
  $('b-clip-add').disabled = clips.length >= MAX_CLIPS || !actions.length;
  // Radio buttons rather than a list box, because Safari paints its own pale selection in those.
  const focused = $('x-clips').contains(document.activeElement);
  $('x-clips').replaceChildren(...clips.map((c, i) => {
    const n = c.anim < 0 ? 1 : c.frames, row = document.createElement('label'), pick = document.createElement('input'), text = document.createElement('span');
    Object.assign(pick, { type: 'radio', name: 'clip', value: i, checked: i === clipAt });
    text.textContent = `${i + 1}. ${clipLabel(c)} \u00b7 ${n} frame${n > 1 ? 's' : ''} \u00b7 ${rowsOf(i, dirs)}`;
    row.append(pick, text);
    return row;
  }));
  const chosen = $('x-clips').children[clipAt];
  if (focused) chosen.firstChild.focus();
  if (several) $('x-clips').scrollTop = Math.min(chosen.offsetTop, Math.max($('x-clips').scrollTop, chosen.offsetTop + chosen.offsetHeight - $('x-clips').clientHeight));
  $('x-clip-name').placeholder = clipLabel({ ...clips[clipAt], name: '' });
  $('x-anim').value = S.anim; $('x-frames').disabled = S.anim < 0;
  $('engine-hint').hidden = !$('x-engine').checked;
  syncRange();
}
function showClip(i) {
  clipAt = i;
  const c = clips[i];
  $('x-from').value = c.from; $('x-to').value = c.to; $('x-frames').value = c.frames; $('x-clip-name').value = c.name;
  if (S.anim !== c.anim) { S.anim = c.anim; playAnim(S.anim, true); syncUI(); }
  syncClips(); updateExportInfo();
}
function startClips() {                    // a newly loaded model starts with one, all of what is playing
  clips = [{ anim: S.anim, from: 0, to: 100, frames: +$('x-frames').value, name: '' }]; showClip(0);
}
function openClips(options) {              // older projects only have the controls themselves
  const kept = cleanClips(options.clips, actions.length), i = Number.isInteger(options.clipAt) ? options.clipAt : 0;
  if (kept.length && kept[i] && kept[i].anim === S.anim) { clips = kept; showClip(i); }
  else { clips = [null]; clipAt = 0; $('x-clip-name').value = ''; keepClip(); }
}
// Undo changed the animation: go back to where that animation is on the list, if it is.
function followAnim() {
  if (clips[clipAt].anim === S.anim) return;
  const i = clips.findIndex(c => c.anim === S.anim);
  if (i >= 0) showClip(i); else { resetRange(); keepClip(); }
}
function chooseAnim(i) {
  S.anim = i; playAnim(i, true); resetRange(); keepClip(); syncUI(); updateExportInfo(); redoPreview();
}
$('c-anim').addEventListener('change', e => chooseAnim(+e.target.value));
$('x-anim').addEventListener('change', e => chooseAnim(+e.target.value));
$('x-clips').addEventListener('change', e => { showClip(+e.target.value); touch(); });
$('x-clip-name').addEventListener('input', () => { keepClip(); touch(); });
for (const id of ['x-dirs', 'x-frames', 'x-from', 'x-to']) $(id).addEventListener('change', keepClip);
$('x-engine').addEventListener('change', syncClips);
$('b-clip-add').addEventListener('click', () => {
  clips.push(nextClip(clips, clipAt, actions.length)); showClip(clips.length - 1);
  say(`Added ${clipLabel(clips[clipAt])}, ${clips.length} animations on this sheet`); touch(); redoPreview();
});
$('b-clip-del').addEventListener('click', () => {
  const gone = clipLabel(clips[clipAt]);
  clips.splice(clipAt, 1); showClip(Math.min(clipAt, clips.length - 1));
  (clips.length > 1 ? $('b-clip-del') : $('b-clip-add')).focus();
  say('Removed ' + gone); touch(); redoPreview();
});
// The part of the animation a sheet is made from, in seconds. The sliders hold percentages.
function sheetSpan(c = { anim: S.anim, from: +$('x-from').value, to: +$('x-to').value }) {
  const act = actions[c.anim], dur = loopLength({ clip: act ? act.getClip().duration : 0, speed: S.speed, spin: false });
  return { dur, from: c.from / 100 * dur, len: (c.to - c.from) / 100 * dur };
}
function syncRange() {
  const { from, len } = sheetSpan();
  $('x-range').hidden = !actions[S.anim];
  for (const [id, t] of [['x-from', from], ['x-to', from + len]]) { $(id + '-o').textContent = t.toFixed(2) + 's'; $(id).setAttribute('aria-valuetext', t.toFixed(2) + ' seconds'); }
}
function resetRange() { $('x-from').value = 0; $('x-to').value = 100; syncRange(); }
let holdPose = 0;                          // until when a pose picked with a slider stays put
for (const id of ['x-from', 'x-to']) $(id).addEventListener('input', () => {
  const from = $('x-from'), to = $('x-to'), least = 1;
  if (to.value - from.value < least) {     // the handle being dragged pushes the other one along
    if (id === 'x-from') { from.value = Math.min(100 - least, +from.value); to.value = +from.value + least; }
    else { to.value = Math.max(least, +to.value); from.value = to.value - least; }
  }
  syncRange();
  const { dur, from: start, len } = sheetSpan();
  if (mixer && actions[S.anim]) mixer.setTime(Math.min(id === 'x-from' ? start : start + len, dur - 0.001));   // the very end would wrap to the start
  holdPose = performance.now() + 1500;
});
const CUT_OFF = 'the model is cut off at the edge of the view. Choose Full body framing, or zoom out';
$('b-sheet').addEventListener('click', async () => {
  const sheet = await renderSheet(); if (!sheet) return;
  let blob = await new Promise(r => sheet.canvas.toBlob(r, 'image/png'));
  if (!blob) { toast('That sheet is too large for this browser. Try fewer animations, directions or frames', 6000); return; }
  if ($('x-look').checked) blob = await putLook(blob, S).catch(() => blob);
  const name = `DreamWave_Studio-sheet-${[nameTag(clips.map(c => c.name.trim() || c.anim < ownAnims ? c : { ...c, name: animName(c.anim) })), ''].filter((t, i) => t || i).join('-')}${sheet.cols}x${sheet.rows}-cells-${sheet.cellW}x${sheet.cellH}`;
  if ($('x-engine').checked) {            // in one file, so a browser can't rename one of them and break the link
    const text = (t) => new Blob([t], { type: 'text/plain' }), timed = { ...sheet, clips: sheet.clips.map(c => ({ ...c, fps: sheetRate(c) })) };
    blob = await writeZip(new Map([[name + '.png', blob], [name + '.json', text(asepriteJson(timed, name + '.png'))], [name + '.tres', text(godotFrames(timed, name + '.png'))]]));
  }
  await saveFile(name + ($('x-engine').checked ? '.zip' : '.png'), blob);
  if (sheet.cut) toast('Saved, but ' + CUT_OFF);
});

// The preview plays that same sheet the way a game would step through it: every direction at once, of
// the animation chosen in the list.
let preview = null;
// Frames per second, in the preview and in the files for game engines.
const sheetRate = ({ frames, dur }) => $('x-rate').value === 'true' ? (dur ? frames / dur : 1) : +$('x-rate').value;
const SHEET_KEYS = ['speed', 'eyes', 'machineAmt', 'customPal', ...Object.keys(S).filter(k => k.startsWith('sprite')), ...TRANSFORM_KEYS, 'flipX', 'turnY', 'upright'];
// What the sheet was made from. An auto-rotating camera never stands still, so it doesn't count.
const sheetSource = () => JSON.stringify([model && model.uuid, $('x-shape').value, clips.map(c => actions[c.anim] ? actions[c.anim].getClip().uuid : ''), SHEET_KEYS.map(k => S[k]),
  S.autorotate ? 0 : [camera.position, controls.target].map(v => v.toArray().map(n => n.toFixed(3)))]);
function stopPreview() {
  if (preview) cancelAnimationFrame(preview.raf);
  preview = null; $('sheet-preview').hidden = true; $('b-preview').textContent = 'Preview';
}
async function startPreview() {
  const source = sheetSource(), sheet = await renderSheet();
  stopPreview(); if (!sheet) return;
  const seen = new Set(), d = new Uint32Array(sheet.data.buffer); for (const c of d) if (c >>> 24) seen.add(c);
  preview = { sheet, source, start: performance.now(), shown: -1, at: -1, raf: 0, checked: 0, fit: '' };
  $('sheet-preview').hidden = false; $('sheet-preview').classList.remove('stale'); $('b-preview').textContent = 'Stop preview';
  preview.colors = seen.size; previewFacts();
  playPreview(performance.now());
  // To the end, where the preview and its buttons are, unless they can all be seen already.
  const box = $('export-options'); box.scrollTop = Math.max(box.scrollTop, $('b-sheet').getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + box.scrollTop + 6);
}
function previewFacts() {
  const { sheet, colors } = preview, c = sheet.clips[Math.min(clipAt, sheet.clips.length - 1)], several = sheet.clips.length > 1;
  const facts = `${several ? clipLabel(clips[clipAt]) + ': ' : ''}${sheet.dirs} direction${sheet.dirs > 1 ? 's' : ''} \u00d7 ${c.frames} frame${c.frames > 1 ? 's' : ''}, cells ${sheet.cellW} \u00d7 ${sheet.cellH}, ${colors} colors`;
  $('sheet-facts').textContent = facts + '.' + (several ? ` The whole sheet has ${sheet.clips.length} animations in ${sheet.rows} rows.` : '') + (sheet.cut ? ' Careful: ' + CUT_OFF + '.' : '');
  $('sheet-play').setAttribute('aria-label', 'Moving preview: ' + facts);
}
function playPreview(now) {
  const p = preview; if (!p) return;
  p.raf = requestAnimationFrame(playPreview);
  if (exporting || recording) return;
  if (now - p.checked > 400) {
    p.checked = now;
    if (sheetSource() !== p.source) {      // keep the last picture, but don't pass it off as current
      cancelAnimationFrame(p.raf); $('sheet-preview').classList.add('stale'); $('b-preview').textContent = 'Update preview';
      $('sheet-facts').textContent = 'Something changed since this was made.'; return;
    }
  }
  const { sheet } = p, cv = $('sheet-play'), wide = cv.parentElement.clientWidth; if (!wide) return;      // folded away
  const at = Math.min(clipAt, sheet.clips.length - 1), { frames } = sheet.clips[at];
  if (at !== p.at) { p.at = at; p.start = now; p.shown = -1; previewFacts(); }
  const rate = sheetRate(sheet.clips[at]);
  const frame = Math.floor(Math.max(0, now - p.start) / 1000 * rate) % frames, dpr = window.devicePixelRatio || 1, fit = wide + '@' + dpr;
  if (frame === p.shown && fit === p.fit) return;
  p.shown = frame;
  const gap = 4, { cols, rows, scale } = fitCells(sheet.dirs, sheet.cellW, sheet.cellH, Math.floor(wide * dpr), Math.floor(Math.min(260, Math.max(130, $('export-options').clientHeight - 90)) * dpr), gap);
  if (fit !== p.fit) {
    p.fit = fit; cv.width = cols * (sheet.cellW * scale + gap) + gap; cv.height = rows * (sheet.cellH * scale + gap) + gap;
    cv.style.width = Math.min(wide, cv.width / dpr) + 'px';
  }
  const x = cv.getContext('2d'); x.imageSmoothingEnabled = false; x.clearRect(0, 0, cv.width, cv.height);
  for (let d = 0; d < sheet.dirs; d++) x.drawImage(sheet.canvas, frame * sheet.cellW, (at * sheet.dirs + d) * sheet.cellH, sheet.cellW, sheet.cellH,
    gap + (d % cols) * (sheet.cellW * scale + gap), gap + Math.floor(d / cols) * (sheet.cellH * scale + gap), sheet.cellW * scale, sheet.cellH * scale);
}
$('b-preview').addEventListener('click', () => { if (preview && !$('sheet-preview').classList.contains('stale')) stopPreview(); else startPreview(); });
let previewSoon = 0;
const redoPreview = () => { clearTimeout(previewSoon); previewSoon = setTimeout(() => { if (exporting || recording) redoPreview(); else if (preview) startPreview(); }, 250); };
for (const id of ['x-dirs', 'x-frames', 'x-from', 'x-to']) $(id).addEventListener('change', redoPreview);

// Video: drawn and encoded frame by frame where the browser can, otherwise recorded live.
$('b-vid').addEventListener('click', async () => {
  if (exporting || recording) return;
  const [w, h] = exportDims(+$('x-size').value), plan = loopPlan();
  busy('RENDERING VIDEO 0%');
  const config = await pickVideoConfig(w, h, VIDEO_FPS);
  if (exporting || recording) return;   // something else started while the browser was answering
  if (!config) { busy(''); recordLive(); return; }
  const n = frameCount(plan.dur, VIDEO_FPS), wasTime = mixer ? mixer.time : 0;
  try {
    beginExport(w, h, false);
    const blob = await encodeVideo({ canvas: renderer.domElement, frames: n, config,
      draw: (i) => { poseAt(i / n * plan.dur, plan); renderNow(); },
      progress: (done) => { if (done % 5 === 0) busy(`RENDERING VIDEO ${Math.round(done / n * 100)}%`); } });
    endExport(); restorePose(wasTime);
    await saveFile(`DreamWave_Studio-loop-${w}x${h}.mp4`, blob);
  } catch (err) { endExport(); restorePose(wasTime); toast('Video export failed: ' + err.message); console.error(err); }
});
// The fallback: plays one loop in real time and records the viewer as it is, at the viewer's own size.
function recordLive() {
  const cv = renderer.domElement;
  if (!cv.captureStream || !window.MediaRecorder) { toast('This browser can’t record video. Try Chrome, Edge, Firefox or Safari 14.1+'); return; }
  const mime = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  if (!mime) { toast('This browser can’t record video'); return; }
  const plan = loopPlan();
  let stream, failed = false;
  const restore = () => {
    if (stream) stream.getTracks().forEach(t => t.stop());
    recording = null;
    transform.enabled = isEditing(); controls.enabled = true; syncAutoRotate();
    lockPanel(false);
    $('b-vid').textContent = 'Save video';
    endSpin();
    resize();
  };
  try {
    // Clear the editor overlay before captureStream can collect its first frame.
    renderNow(false);
    stream = cv.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12e6 });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onerror = () => { failed = true; restore(); toast('Video recording failed. Try PNG or GIF instead.'); };
    rec.onstop = async () => {
      restore();
      if (failed) return;
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      try { await saveFile(`DreamWave_Studio-loop.${ext}`, new Blob(chunks, { type: mime.split(';')[0] })); }
      catch (err) { toast('Could not save video: ' + err.message); }
    };
    recording = { rec, plan, start: performance.now() };
    beginSpin();
    transform.enabled = false; controls.enabled = false; controls.autoRotate = false; lockPanel(true); say('Recording video');
    $('b-vid').textContent = 'Recording…';
    // No timeslice: asking for periodic chunks makes Chrome leave the mfra fragment index out of
    // the MP4. Browsers play it anyway, but QuickTime and anything else built on AVFoundation
    // refuses the downloaded file. One chunk at the end costs nothing for a clip this short.
    rec.start();
  } catch (err) { failed = true; restore(); toast('Video recording failed: ' + err.message); }
}
function recordTick() {
  const t = (performance.now() - recording.start) / 1000;
  if (t >= recording.plan.dur) {
    const r = recording.rec; recording = null; $('b-vid').textContent = 'Save video';
    r.stop(); return;   // onstop → restore() puts the camera back
  }
  controls.update();
  poseAt(t, recording.plan);   // after update(), so the spin has the final word on the camera
  renderNow();
}
function updateExportInfo() {
  const plan = loopPlan(); syncRange();
  $('x-info').textContent = `Loop length ${plan.dur.toFixed(1)}s. `
    + (!S.osd ? '' : chainOn() ? 'The tape overlay text is part of the picture.' : 'With this look, the tape overlay text is only on screen, not in exports.');
}
['x-loop', 'c-anim', 'c-speed'].forEach(id => $(id).addEventListener('input', updateExportInfo));
$('c-speed').addEventListener('change', syncClips);     // the list shows times
$('x-loop').addEventListener('change', updateExportInfo);

/* ---------- palettes ---------- */
function currentPalette() {
  if (S.palette === 'off') return null;
  if (S.palette === 'custom') return (S.customPal && S.customPal.length) ? { colors: S.customPal, match: 'color' } : null;
  return PALETTES[S.palette] || null;
}
function applyPalette() {
  const p = currentPalette();
  if (!p) { post.uniforms.palMode.value = 0; post.uniforms.palN.value = 0; return; }
  const match = S.palMatch === 'auto' ? p.match : S.palMatch;
  let cols = p.colors.slice(0, 32).map(hexToRGB);
  if (match === 'brightness') cols.sort((a, b) => (a[0] * .299 + a[1] * .587 + a[2] * .114) - (b[0] * .299 + b[1] * .587 + b[2] * .114));
  cols.forEach((c, i) => palVecs[i].set(c[0], c[1], c[2]));
  post.uniforms.palN.value = cols.length;
  post.uniforms.palMode.value = match === 'brightness' ? 2 : 1;
}
function renderSwatches() {
  const show = (id, colors) => { $(id).replaceChildren(...colors.map(c => { const i = document.createElement('i'); i.style.background = c; return i; })); $(id).hidden = !colors.length; };
  show('swatches', (currentPalette() || { colors: [] }).colors.slice(0, 32));
  const set = SPRITE_COLORS[S.sprite];
  show('sprite-swatches', S.sprite === 'custom' ? S.customPal : set.own ? [] : set.colors.map(c => `rgb(${c})`));
}
async function parsePaletteImage(file) {
  const img = await loadImage(file);
  const c = document.createElement('canvas'), sc = Math.min(1, 256 / Math.max(img.width, img.height));
  c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
  const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data, count = new Map();
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; const h = '#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join(''); count.set(h, (count.get(h) || 0) + 1); }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_COLORS).map(e => e[0]);
}
{
  const fs = $('fs-Color').querySelector('.group-body');
  const row = document.createElement('div'); row.id = 'palette-tools';
  row.innerHTML = `<div class="swatches" id="swatches"></div>
    <div class="btns palette-actions"><button class="btn" type="button" id="b-pal">Import palette…</button>
    <input type="file" id="palfile" accept=".hex,.txt,.gpl,.pal,image/*" hidden></div>
    <p class="hint">Use a .hex, .txt or .gpl file (for example from lospec.com) or an image of the colors.</p>`;
  fs.appendChild(row);
  const mine = document.createElement('div'); mine.className = 'sprite-palette';
  mine.innerHTML = `<div class="swatches" id="sprite-swatches"></div>
    <div class="btns"><button class="btn" type="button" id="b-spritepal">Import palette…</button></div>
    <p class="hint">Draws the sprite with only the colors in your file: .hex, .gpl, .pal, .txt or a picture of them.</p>`;
  document.querySelector('[data-key="sprite"]').after(mine);
  for (const id of ['b-pal', 'b-spritepal']) $(id).addEventListener('click', () => $('palfile').click());
  $('palfile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const cols = /^image\//.test(f.type) ? await parsePaletteImage(f) : parsePaletteText(await f.text());
      if (cols.length < 2) { toast('Couldn’t find at least 2 colors in that file'); return; }
      S.customPal = cols; if (spriteOn()) S.sprite = 'custom'; else S.palette = 'custom';
      S.preset = 'custom'; applyAll(); syncUI(); toast(cols.length === MAX_COLORS ? `Imported ${MAX_COLORS} colors, the most a palette can hold here` : `Imported ${cols.length} colors`);
    } catch (err) { toast('Couldn’t read that palette: ' + err.message); }
  });
}

/* ---------- backdrop image ---------- */
function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Not a readable image')); };
    img.src = url;
  });
}
let bgTex = null, skyTex = null, bgAverage = null, backgroundLoadId = 0;
// One-pixel downsample of the backdrop, used as the fog color in image and sky modes.
function averageColor(img) {
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, 1, 1);
  const d = x.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(d[0] / 255, d[1] / 255, d[2] / 255, THREE.SRGBColorSpace);
}
function applyBackground() {
  if (post.uniforms.transparent.value > 0.5) return;
  scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(+S.skyRotation || 0), 0);
  if (S.bgMode === 'sky' && skyTex) scene.background = skyTex;
  else if (S.bgMode === 'image' && bgTex) { scene.background = bgTex; fitBackground(); }
  else if (!(scene.background && scene.background.isColor)) scene.background = new THREE.Color(S.bg);
  else scene.background.set(S.bg);
}
function fitBackground() {   // cover the frame, like CSS background-size: cover
  if (!bgTex || !bgTex.image) return;
  const ia = bgTex.image.width / bgTex.image.height, va = W / H;
  if (va > ia) { bgTex.repeat.set(1, ia / va); bgTex.offset.set(0, (1 - ia / va) / 2); }
  else { bgTex.repeat.set(va / ia, 1); bgTex.offset.set((1 - va / ia) / 2, 0); }
}
function showBackdrop(img, file) {   // no image clears it
  if (bgTex) bgTex.dispose();
  if (skyTex) skyTex.dispose();
  bgTex = skyTex = bgAverage = null; assets.backdrop = file;
  $('bg-image-name').textContent = file ? file.name : '';
  if (!img) return;
  bgAverage = averageColor(img);
  bgTex = new THREE.Texture(img); bgTex.colorSpace = THREE.SRGBColorSpace; bgTex.needsUpdate = true;
  skyTex = new THREE.Texture(img); skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.mapping = THREE.EquirectangularReflectionMapping; skyTex.needsUpdate = true;
}
async function setBackgroundImage(file) {
  const loadId = ++backgroundLoadId;
  try {
    const own = await copyOf(file), img = await loadImage(own);
    if (loadId !== backgroundLoadId) return;
    showBackdrop(img, own);
    if (S.bgMode !== 'sky') S.bgMode = 'image';
    applyAll(); syncUI(); touch(); toast(S.bgMode === 'sky' ? 'Panoramic sky set' : 'Backdrop image set');
  } catch (err) { toast(err.message); }
}
$('b-bgimg').addEventListener('click', () => $('bgfile').click());
$('bgfile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) setBackgroundImage(f); });
$('c-bgmode').addEventListener('change', e => {
  const prev = S.bgMode;
  S.bgMode = e.target.value;
  if (S.bgMode !== 'color' && !bgTex) {
    // A dismissed dialog fires `cancel` and never `change`, so without this the mode would stick on
    // an image nobody chose: the dropdown would read "Flat image" over a plain color.
    $('bgfile').addEventListener('cancel', () => { if (!bgTex) { S.bgMode = prev; applyAll(); syncUI(); } }, { once: true });
    $('bgfile').click();
  }
  applyAll(); syncUI();
});
$('c-skyrotation').addEventListener('input', e => {
  S.skyRotation = +e.target.value; applyBackground();
  $('c-skyrotation-o').textContent = S.skyRotation + '°';
});

/* ---------- floor ---------- */
let floorMesh = null, shadowMesh = null, floorImg = null;
function floorCanvas(kind, hex) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), base = new THREE.Color(hex), lite = base.clone().lerp(new THREE.Color('#ffffff'), 0.28);
  x.fillStyle = '#' + base.getHexString(); x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#' + lite.getHexString();
  if (kind === 'checker') { x.fillRect(0, 0, 32, 32); x.fillRect(32, 32, 32, 32); }
  else { x.fillRect(0, 0, 64, 2); x.fillRect(0, 0, 2, 64); }
  return c;
}
function buildFloor() {
  if (floorMesh) {
    scene.remove(floorMesh); floorMesh.geometry.dispose();
    const tex = floorMesh.material.map; floorTextures.delete(tex); tex.dispose();
    new Set([floorMesh.material, floorMesh.userData.flat, floorMesh.userData.toon]).forEach(m => m && m.dispose());
    meshes = meshes.filter(m => m !== floorMesh); floorMesh = null;
  }
  if (shadowMesh) { scene.remove(shadowMesh); shadowMesh.geometry.dispose(); shadowMesh.material.map.dispose(); shadowMesh.material.dispose(); shadowMesh = null; }
  if (!model || S.floor === 'off' || (S.floor === 'image' && !floorImg)) return;
  const box = new THREE.Box3().setFromObject(pivot, true), size = box.getSize(new THREE.Vector3());
  const h = modelHeight, span = h * 40;
  const src = S.floor === 'image' ? floorImg : floorCanvas(S.floor, S.floorColor);
  const tex = S.floor === 'image' ? new THREE.Texture(src) : new THREE.CanvasTexture(src);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.needsUpdate = true;
  const geo = new THREE.PlaneGeometry(span, span, 48, 48); geo.rotateX(-Math.PI / 2);
  const conv = convertMaterial(new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff }), floorTextures);
  floorMesh = new THREE.Mesh(geo, conv.flat); floorMesh.userData.flat = conv.flat; floorMesh.userData.toon = conv.toon;
  floorMesh.userData.span = span;
  // The floor is vertex-snapped and the contact shadow is not, so at grazing angles their depths
  // disagree by more than any fixed Y gap can cover. Push the floor back by a slope-scaled offset
  // (which grows exactly where the error does) so the shadow decal always wins the depth test.
  for (const m of [conv.flat, conv.toon]) { m.polygonOffset = true; m.polygonOffsetFactor = 4; m.polygonOffsetUnits = 4; }
  applyFloorScale();
  floorMesh.position.y = -h * 0.002; floorMesh.frustumCulled = false;
  scene.add(floorMesh); meshes.push(floorMesh);
  // soft contact shadow under the model
  const sc = document.createElement('canvas'); sc.width = sc.height = 128; const sx = sc.getContext('2d');
  const gr = sx.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  sx.fillStyle = gr; sx.fillRect(0, 0, 128, 128);
  const st = new THREE.CanvasTexture(sc);
  const foot = Math.max(size.x, size.z) * 1.2;
  shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(foot, foot, 24, 24).rotateX(-Math.PI / 2),
    addSnap(new THREE.MeshBasicMaterial({ map: st, transparent: true, depthWrite: false })));
  shadowMesh.userData.baseFoot = foot;
  shadowMesh.position.y = h * 0.004; scene.add(shadowMesh);
  updateContactShadow();
  applyShading(); applyTextureFilter(true);
}
function applyFloorScale() {
  if (!floorMesh) return;
  const scale = THREE.MathUtils.clamp(+S.tileSize || 1, 0.1, 10);
  const aspect = S.floor === 'image' && floorImg ? floorImg.width / floorImg.height : 1;
  const repeats = floorMesh.userData.span / (modelHeight * 0.5 * scale);
  floorMesh.material.map.repeat.set(repeats / aspect, repeats);
}
$('c-tilesize').addEventListener('input', e => {
  S.tileSize = +e.target.value; applyFloorScale();
  $('c-tilesize-o').textContent = fmtNum(S.tileSize) + '×';
});
$('c-floor').addEventListener('change', e => {
  const prev = S.floor;
  S.floor = e.target.value;
  if (S.floor === 'image' && !floorImg) {
    // As with the backdrop: cancelling would leave "Image" selected and no floor drawn at all.
    $('floorfile').addEventListener('cancel', () => { if (!floorImg) { S.floor = prev; buildFloor(); syncUI(); } }, { once: true });
    $('floorfile').click();
  }
  buildFloor(); syncUI();
});
$('c-floorcolor').addEventListener('input', e => { S.floorColor = e.target.value; buildFloor(); });
$('b-floorimg').addEventListener('click', () => $('floorfile').click());
$('floorfile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const own = await copyOf(f);
    floorImg = await loadImage(own); assets.floor = own; S.floor = 'image'; buildFloor(); syncUI(); touch(); toast('Floor image set');
  } catch (err) { toast(err.message); }
});
// A look saved in an earlier session keeps "image" for the backdrop or floor, but the image itself
// cannot be stored. Point the setting back at what is actually drawn instead of claiming otherwise.
function normalizeSceneImages() {
  if (S.bgMode !== 'color' && !bgTex) S.bgMode = 'color';
  if (S.floor === 'image' && !floorImg) S.floor = 'off';
}

/* ---------- my looks ---------- */
const LOOKS_KEY = 'DreamWave_Studio.looks';
const readLooks = () => {
  try {
    // Preserve looks saved before the product was renamed; never delete the original data.
    const current = localStorage.getItem(LOOKS_KEY);
    const raw = current ?? localStorage.getItem('retro3d.looks') ?? '[]';
    const looks = JSON.parse(raw);
    if (!Array.isArray(looks)) return [];
    if (current === null) { try { localStorage.setItem(LOOKS_KEY, raw); } catch {} }
    return looks;
  } catch { return []; }
};
const writeLooks = (l) => { try { localStorage.setItem(LOOKS_KEY, JSON.stringify(l)); } catch { toast('This browser won’t let the page save looks'); } };
function renderLooks() {
  const el = $('looks'); el.innerHTML = '';
  const looks = readLooks();
  if (!looks.length) { el.innerHTML = '<p class="hint">No saved looks yet.</p>'; return; }
  looks.forEach((lk, i) => {
    const wrap = document.createElement('span'); wrap.className = 'look';
    const a = document.createElement('button'); a.type = 'button'; a.textContent = lk.name;
    a.addEventListener('click', () => { Object.assign(S, { engine: 'classic', separate: 0 }, lk.s); normalizeSceneImages(); S.preset = 'custom'; applyAll(); buildFloor(); syncUI(); });
    const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Delete ' + lk.name);
    x.addEventListener('click', () => { const l = readLooks(); l.splice(i, 1); writeLooks(l); renderLooks(); $('b-savelook').focus(); say('Deleted ' + lk.name); });
    wrap.append(a, x); el.appendChild(wrap);
  });
}
$('b-savelook').addEventListener('click', () => {
  const l = readLooks(); const s = {}; LOOK_KEYS.forEach(k => s[k] = Array.isArray(S[k]) ? S[k].slice() : S[k]);
  l.push({ name: 'Look ' + (l.length + 1), s }); writeLooks(l); renderLooks(); toast('Look saved');
});
renderLooks();

/* ---------- loop ---------- */
// Only draw while the viewer is on screen and the tab is visible (saves battery on your site).
let onScreen = true;
if ('IntersectionObserver' in window) new IntersectionObserver((en) => { onScreen = en[0].isIntersecting; }).observe(stage);
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (exporting) return;
  if (recording) { recordTick(); return; }
  if (!onScreen || document.hidden) return;
  if (!paused) { if (mixer && performance.now() > holdPose) mixer.update(dt); tapeTime += dt; eyeTime += dt; }
  blink.show(eyesFor(eyeTime));
  osd.time = tapeTime; osd.paused = paused;
  // Grain and tape noise keep moving on a paused tape, unless less motion was asked for.
  if (!(paused && lessMotion.matches)) { post.uniforms.time.value += dt; chainClock.t += dt; }
  chainClock.loop = 0;
  controls.update();
  renderNow();
  $('osdTime').textContent = timecode(tapeTime);
}

/* ---------- undo / redo ---------- */
function restoreState(snap) {
  const reorient = S.anim !== snap.anim || S.upright !== snap.upright || S.flipX !== snap.flipX || S.turnY !== snap.turnY;
  const reframe = S.framing !== snap.framing;
  for (const k of Object.keys(snap)) S[k] = Array.isArray(snap[k]) ? snap[k].slice() : snap[k];
  if (reorient) { if (mixer) playAnim(S.anim, true); else orient(true); }
  else { applyModelTransform(); buildFloor(); }
  applyAll(); syncUI(); syncTransformUI(); followAnim();
  if (reframe) frame();
}
const history = createHistory(S, {
  restore: restoreState,
  changed: (canUndo, canRedo) => { $('b-undo').disabled = !canUndo; $('b-redo').disabled = !canRedo; touch(); },
});
const { markChange, travel: step } = history;
function travel(dir) {
  if (step(dir)) toast(dir < 0 ? 'Undo' : 'Redo');
  else toast(dir < 0 ? 'Nothing left to undo' : 'Nothing to redo');
}
$('b-undo').addEventListener('click', () => travel(-1));
$('b-redo').addEventListener('click', () => travel(1));
rack.addEventListener('input', markChange, true);
rack.addEventListener('change', markChange, true);
rack.addEventListener('click', e => {
  // Undo and redo rewrite history themselves; recording them would overwrite the redo branch.
  const b = e.target.closest('button');
  if (b && b.id !== 'b-undo' && b.id !== 'b-redo') markChange(e);
}, true);
// Gizmo drags and keyboard transforms happen in the viewport, outside the panel.
transform.addEventListener('mouseUp', () => markChange('gizmo'));

/* ---------- projects ---------- */
const EXPORT_IDS = ['x-shape', 'x-size', 'x-transp', 'x-look', 'x-gif', 'x-fps', 'x-loop', 'x-dirs', 'x-frames', 'x-from', 'x-to', 'x-rate', 'x-engine'];
const SAMPLE = CFG.model || 'model.glb';
const SAMPLE_EYES = { box: [1891, 1514, 66, 199], of: [2048, 2048], stages: 2 };   // assets/glitter-eyes.png
const PENDING = 'DreamWave_Studio.pending', OPENING = 'DreamWave_Studio.opening';
const note = {   // small synchronous notes; a browser that refuses them only loses the extra safety
  get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let lastCamera = null;
function snapshotProject() {
  if (!exporting && !recording) lastCamera = { position: camera.position.toArray(), target: controls.target.toArray() };   // exports move the camera
  const exportOptions = Object.fromEntries(EXPORT_IDS.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value]));
  Object.assign(exportOptions, { clips, clipAt });
  const settings = Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, S[k]]));
  return describe({ name: projectName, settings, camera: lastCamera, exportOptions, assets });
}

// Autosave. touch() marks a change; the write waits for a short pause, so a drag is written once.
let keepTimer = 0, keepQueue = Promise.resolve(), keepFailed = false, keptSettings = '';
function touch() {
  if (!keeping) return;
  unsaved = true;
  clearTimeout(keepTimer); keepTimer = setTimeout(keepNow, 500);
}
function keepNow() {
  clearTimeout(keepTimer);
  if (!keeping || !unsaved) return keepQueue;
  if (exporting || recording || loadingModel) { keepTimer = setTimeout(keepNow, 500); return keepQueue; }
  unsaved = false;
  const id = projectId, at = Date.now(), snap = snapshotProject();
  keptSettings = JSON.stringify(snap.manifest.settings);
  return keepQueue = keepQueue.then(() => store.save(id, at, snap)).then(() => {
    const p = note.get(PENDING); if (p && p.at <= at) note.set(PENDING, null);
    keepFailed = false;
    $('keep-status').classList.remove('warn');
    $('keep-status').textContent = 'Kept in this browser at ' + new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.';
    return showReopen();
  }).catch(err => {
    console.warn('Autosave failed', err);
    $('keep-status').classList.add('warn');
    $('keep-status').textContent = (err && err.name === 'QuotaExceededError' ? 'This browser is out of space for your work.' : 'This browser won\u2019t keep your work.') + ' Press Save to keep it as a file.';
    if (!keepFailed) toast('Autosave isn\u2019t working. Use Save to keep a file', 5000);
    keepFailed = true;
  });
}
async function showReopen() {
  const name = await store.nameOf('previous').catch(() => null);
  $('b-reopen').hidden = !name;
  $('b-reopen').textContent = name ? `Reopen \u201c${name}\u201d` : '';
}
// The camera glides on after it is let go, so it is kept again once it has come to rest.
let restTimer = 0;
controls.addEventListener('end', () => { touch(); clearTimeout(restTimer); restTimer = setTimeout(touch, 1800); });
for (const id of EXPORT_IDS) $(id).addEventListener('change', touch);
document.addEventListener('visibilitychange', () => { if (document.hidden) keepNow(); });
// A page being closed can't wait for the database, so the last half second of changes goes into a
// note that is written at once. Files are not in it: they were stored when they were added.
addEventListener('pagehide', () => {
  note.set(OPENING, null);                 // leaving on purpose is not a crash
  if (!keeping || loadingModel) return;
  const { manifest } = snapshotProject();
  if (unsaved || JSON.stringify(manifest.settings) !== keptSettings) note.set(PENDING, { id: projectId, at: Date.now(), manifest });
  keepNow();
});

// Puts a checked project (see resolve) on screen. Nothing on screen changes until its model and
// images have all been read, so a bad file leaves the current project alone.
async function openProject(p, id = store.newId()) {
  if (loadingModel) { toast('Still loading the previous model'); return false; }
  const { backdrop, floor } = p.assets;
  const [backImg, floorPic] = await Promise.all([backdrop && loadImage(backdrop), floor && loadImage(floor)]);
  return loadModel(p.assets.model || SAMPLE, {
    id, name: p.name, eyes: p.assets.eyes, motions: p.assets.motions,
    apply() {
      backgroundLoadId++;                  // drop any image still loading for the old project
      showBackdrop(backImg, backdrop);
      floorImg = floorPic; assets.floor = floor;
      Object.assign(S, p.settings); normalizeSceneImages();
      for (const k of EXPORT_IDS) {
        const el = $(k), v = p.exportOptions[k];
        if (el.type === 'checkbox') el.checked = typeof v === 'boolean' ? v : el.defaultChecked;
        else if (el.type === 'range') el.value = v !== null && v !== '' && Number.isFinite(+v) ? v : el.defaultValue;
        else el.value = [...el.options].some(o => o.value === v) ? v : [...el.options].find(o => o.defaultSelected)?.value ?? el.options[0].value;
      }
      if (!(+$('x-from').value < +$('x-to').value)) resetRange();
      updateExportSummary();
    },
    view() {
      openClips(p.exportOptions);
      if (!p.camera) return;
      camera.position.fromArray(p.camera.position); controls.target.fromArray(p.camera.target); controls.update();
    },
  });
}
async function openProjectFile(file) {
  try { if (await openProject(await unpackProject(file))) toast('Opened ' + projectName); }
  catch (err) { toast('Couldn\u2019t open that project. ' + err.message, 6000); }
}
async function saveProject() {
  if (loadingModel) { toast('Still loading the model'); return; }
  const name = fileName(projectName);
  try { await saveFile(name, await packProject(snapshotProject())); }
  catch (err) { toast('Couldn\u2019t save the project. ' + err.message, 6000); }
}
const blankProject = () => ({ name: 'Glitter', settings: { ...DEFAULTS, ...CFG.settings }, camera: null, exportOptions: {}, assets: { model: null, backdrop: null, floor: null, eyes: null, motions: [] } });
async function newProject() {
  if (loadingModel) { toast('Still loading the previous model'); return; }
  await keepNow();
  keeping = false;                         // an untouched new project is not worth keeping
  try {
    if (!await openProject(blankProject())) return;
    note.set(PENDING, null);
    await store.setAside().catch(() => {});
    $('keep-status').textContent = 'Your work is kept in this browser as you go.';
    await showReopen();
    toast($('b-reopen').hidden ? 'New project' : 'New project. The last one can be reopened here', 3500);
  } finally { startKeeping(); }
}
function startKeeping() {
  unsaved = false; keeping = true;
  keptSettings = JSON.stringify(snapshotProject().manifest.settings);
}
async function reopenPrevious() {
  try {
    await keepNow();
    const rec = await store.load('previous');
    if (rec && await openProject(resolve(rec.manifest, rec.files), rec.id)) toast('Reopened ' + projectName);
  } catch (err) { toast('Couldn\u2019t reopen that project. ' + err.message, 6000); }
}
$('b-save').addEventListener('click', saveProject);
$('b-new').addEventListener('click', newProject);
$('b-reopen').addEventListener('click', reopenPrevious);

/* ---------- start ---------- */
// The project from last time, with any change that only made it into the closing note.
async function lastProject() {
  const rec = await store.load('current').catch(() => null), late = note.get(PENDING);
  if (late && late.manifest && (!rec || late.at > rec.at)) {
    const files = rec && rec.id === late.id ? rec.files : new Map();
    try { return { id: late.id, project: resolve(late.manifest, files), late: true }; } catch { /* its files never made it; use the stored copy */ }
  }
  return rec && { id: rec.id, project: resolve(rec.manifest, rec.files) };
}
async function restore() {
  // This is only still set if the page died while opening a project. Opening it again could trap
  // someone in a page that crashes on every visit, so set it aside and start fresh.
  if (note.get(OPENING)) {
    note.set(OPENING, null); note.set(PENDING, null);
    await store.setAside().catch(() => {});
    toast('Your last project didn\u2019t finish opening. It is still under Model', 6000);
    return false;
  }
  try {
    const last = await lastProject();
    if (!last) return false;
    note.set(OPENING, true);
    if (await openProject(last.project, last.id)) return last.late ? 'late' : true;
  } catch (err) { console.warn('Could not restore the last project', err); }
  finally { note.set(OPENING, null); }
  await store.setAside().catch(() => {});
  toast('Your last project couldn\u2019t be reopened. It is still under Model', 6000);
  return false;
}
resize(); applyAll(); syncUI(); updateExportInfo();
loop();
const restored = !EMBED && await restore();
if (restored || await loadModel(SAMPLE)) renderNow();
if (!EMBED && lessMotion.matches && model) toast('Paused, because your system asks for less motion. Press Play to start.', 6000);
if (!EMBED) {
  startKeeping();
  if (restored === 'late') { unsaved = true; keepNow(); }   // move the closing note into the database
  else showReopen();
}
window.__viewer = { S, orient, frame, pivot, get model() { return model; } };
