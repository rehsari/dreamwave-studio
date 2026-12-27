// What a project is: one plain description (the manifest) plus the files it names. Autosave and
// .dreamwave files both hold exactly this, so there is one thing to keep working, not two.
import { SCENE_DEFAULTS, CHAIN_DEFAULTS, PRESETS, SCHEMA } from './settings.js';
import { writeZip, readZip } from '../io/zip.js';

export const FORMAT = 1;   // raise only for a change that older versions would misread
export const EXTENSION = 'dreamwave';
export const DEFAULTS = { ...SCENE_DEFAULTS, ...CHAIN_DEFAULTS, ...PRESETS.glitter };

const CHOICES = { framing: ['full', 'bust', 'face'], bgMode: ['color', 'image', 'sky'], eyes: ['blink', 'open', 'half', 'shut'], floor: ['off', 'checker', 'grid', 'image'], preset: [...Object.keys(PRESETS), 'custom'] };
const RANGES = { anim: [-1, 1e4], speed: [0.25, 2], blinkEvery: [2, 10], skyRotation: [-360, 360], tileSize: [0.1, 10],
  posX: [-1e6, 1e6], posY: [-1e6, 1e6], posZ: [-1e6, 1e6], rotX: [-1e6, 1e6], rotY: [-1e6, 1e6], rotZ: [-1e6, 1e6],
  scaleX: [0.01, 100], scaleY: [0.01, 100], scaleZ: [0.01, 100] };
for (const it of SCHEMA.flatMap(g => g.items)) {
  if (it.options) CHOICES[it.key] = it.options.map(([v]) => v);
  else if (it.max !== undefined) RANGES[it.key] = [it.min, it.max];
}
const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

// A project can come from another person or another version, so every setting is checked. Anything
// missing or out of place falls back to its default; settings this version doesn't know are dropped.
export function cleanSettings(raw, base = DEFAULTS) {
  const out = {};
  for (const [k, def] of Object.entries(base)) {
    const v = raw && Object.hasOwn(raw, k) ? raw[k] : undefined;
    let ok = v;
    if (Array.isArray(def)) ok = Array.isArray(v) ? v.filter(isColor).slice(0, 64) : def.slice();
    else if (CHOICES[k]) ok = CHOICES[k].includes(v) ? v : def;
    else if (typeof def === 'number') ok = typeof v === 'number' && Number.isFinite(v) ? Math.min(RANGES[k][1], Math.max(RANGES[k][0], v)) : def;
    else if (typeof def === 'string') ok = isColor(v) ? v : def;
    else ok = typeof v === 'boolean' ? v : def;
    out[k] = ok;
  }
  return out;
}

const isVec = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

// What findEyes() in engine/blink.js makes: a strip of eye pictures and where on the texture they go.
const isEyes = (e) => e && [e.box, e.of].every(Array.isArray) && e.box.length === 4 && e.of.length === 2 && [...e.box, ...e.of, e.stages].every(n => Number.isInteger(n) && n >= 0 && n <= 16384)
  && e.stages >= 1 && e.stages <= 6 && e.box[2] > 0 && e.box[3] > 0 && e.box[0] + e.box[2] <= e.of[0] && e.box[1] + e.box[3] <= e.of[1];

const isMotion = (m) => m && Number.isInteger(m.clip) && m.clip >= 0 && typeof m.name === 'string';

// assets: { model: File[] | null for the sample, backdrop: File | null, floor: File | null, eyes: { file, box, of, stages } | null,
// motions: [{ file, clip, name }], animations added from other files }
export function describe({ name, settings, camera, exportOptions, assets }) {
  const files = new Map();
  // Files from different folders can share a name; the loaders only need the last part of the path.
  const paths = new Map();                 // one file can hold several animations
  const add = (dir, f) => {
    if (paths.has(f)) return paths.get(f);
    let path = `${dir}/${f.name}`;
    for (let n = 2; files.has(path); n++) path = `${dir}/${n}/${f.name}`;
    files.set(path, f); paths.set(f, path); return path;
  };
  const manifest = { app: 'DreamWave_Studio', format: FORMAT, name, settings: { ...settings }, camera, exportOptions,
    model: assets.model && assets.model.map(f => add('model', f)),
    backdrop: assets.backdrop && add('backdrop', assets.backdrop), floor: assets.floor && add('floor', assets.floor),
    eyes: assets.eyes && { ...assets.eyes, file: add('eyes', assets.eyes.file) },
    motions: (assets.motions || []).map(m => ({ ...m, file: add('motions', m.file) })) };
  return { manifest: JSON.parse(JSON.stringify(manifest)), files };
}

// The reverse: a manifest and its files, checked and ready to load.
export function resolve(manifest, files) {
  if (!manifest || manifest.app !== 'DreamWave_Studio') throw new Error('This is not a DreamWave_Studio project');
  if (!(manifest.format <= FORMAT)) throw new Error('This project was made with a newer version. Reload the page to update, then try again');
  const get = (path) => { const f = files.get(path); if (!f) throw new Error('The project is missing a file: ' + path); return f; };
  const cam = manifest.camera, opts = manifest.exportOptions;
  return {
    name: String(manifest.name || 'Project').slice(0, 120),
    settings: cleanSettings(manifest.settings),
    camera: cam && isVec(cam.position) && isVec(cam.target) ? cam : null,
    exportOptions: opts && typeof opts === 'object' ? opts : {},
    assets: { model: Array.isArray(manifest.model) ? manifest.model.map(get) : null,
      backdrop: manifest.backdrop ? get(manifest.backdrop) : null, floor: manifest.floor ? get(manifest.floor) : null,
      eyes: isEyes(manifest.eyes) ? { file: get(manifest.eyes.file), box: manifest.eyes.box, of: manifest.eyes.of, stages: manifest.eyes.stages } : null,
      motions: (Array.isArray(manifest.motions) ? manifest.motions : []).filter(isMotion).slice(0, 100).map(m => ({ file: get(m.file), clip: m.clip, name: m.name.slice(0, 40) })) },
  };
}

export function packProject({ manifest, files }) {
  const json = new Blob([JSON.stringify(manifest, null, 2)]);
  return writeZip(new Map([['project.json', json], ...files]), 'application/octet-stream');
}
export async function unpackProject(blob) {
  const files = await readZip(blob), json = files.get('project.json');
  if (!json) throw new Error('This is not a DreamWave_Studio project');
  let manifest;
  try { manifest = JSON.parse(await json.text()); } catch { throw new Error('The file is damaged or incomplete'); }
  return resolve(manifest, files);
}
export const fileName = (name) => (name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/^[. ]+/, '').trim() || 'Project') + '.' + EXTENSION;
