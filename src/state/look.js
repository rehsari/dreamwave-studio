// A look that travels inside an exported PNG: the effect settings and the scene colors, nothing about
// the model, its files or the person who made it.
import { LOOK_KEYS, PRESETS } from './settings.js';
import { DEFAULTS, cleanSettings } from './project.js';
import { addText, readText } from '../io/png.js';

const KEY = 'DreamWave_Studio', FORMAT = 1;
const BASE = Object.fromEntries(LOOK_KEYS.map(k => [k, DEFAULTS[k]]));

export function describeLook(S) {
  return JSON.stringify({ format: FORMAT, look: Object.fromEntries(LOOK_KEYS.map(k => [k, S[k]])) });
}
export const putLook = (png, S) => addText(png, KEY, describeLook(S));

// The checked settings, or null for an ordinary picture.
export async function getLook(file) {
  const text = await readText(file, KEY);
  if (text === null) return null;
  let note;
  try { note = JSON.parse(text); } catch { return null; }
  if (!note || typeof note.look !== 'object' || !note.look) return null;
  if (!(note.format <= FORMAT)) throw new Error('This look was made with a newer version. Reload the page to update, then try again');
  return cleanSettings(note.look, BASE);
}

// The preset a set of settings amounts to, so its button lights up again.
export const presetOf = (S) => Object.keys(PRESETS).find(n => Object.entries(PRESETS[n]).every(([k, v]) => S[k] === v)) || 'custom';
