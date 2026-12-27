// Blinking eyes: copies of the model's texture that differ only around the eyes. No 3D format can carry
// "swap this picture over time", so the pictures come in next to the model and are swapped here.
import * as THREE from 'three';
import { changed } from './eyes.js';

const around = (boxes, w, h, pad = 6) => {
  const x = Math.max(0, Math.min(...boxes.map(b => b[0])) - pad), y = Math.max(0, Math.min(...boxes.map(b => b[1])) - pad);
  return [x, y, Math.min(w, Math.max(...boxes.map(b => b[0] + b[2])) + pad) - x, Math.min(h, Math.max(...boxes.map(b => b[1] + b[3])) + pad) - y];
};

function canvasOf(img, w, h, box = [0, 0, w, h]) {
  const c = document.createElement('canvas'); c.width = box[2]; c.height = box[3];
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, -box[0], -box[1], w, h);
  return c;
}
const dataOf = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
const sizeOf = (img) => [img.naturalWidth || img.width, img.naturalHeight || img.height];
// Some files name one picture once per material, and each of those arrives as an image of its own.
const same = (t) => t.image.src || t.source.uuid;
const picturesOf = (textures) => {
  const out = new Map();
  for (const t of textures) if (t.image && sizeOf(t.image)[0] && !t.image.data) out.set(same(t), t.image);
  return out;
};

// Matches loose pictures to the texture they are copies of, puts them in order from open to shut and
// keeps only the eyes. Gives null when nothing fits. `most` is how much of the texture may differ.
export async function findEyes(textures, images, most) {
  let best = null;
  for (const base of picturesOf(textures).values()) {
    const [w, h] = sizeOf(base), all = w * h;
    const alike = images.filter(i => { const [iw, ih] = sizeOf(i); return Math.abs(iw / ih - w / h) < 0.01; });
    if (!alike.length) continue;
    const open = dataOf(canvasOf(base, w, h)), found = [];
    for (const img of alike) {
      const diff = changed(open, dataOf(canvasOf(img, w, h)), w, h);
      if (diff.count && diff.count <= all * most) found.push({ img, ...diff });     // no difference: the open one itself
      await new Promise(r => setTimeout(r, 0));
    }
    if (!found.length) continue;
    found.sort((a, b) => a.count - b.count);        // the more the lids cover, the more has changed
    const score = found.reduce((s, f) => s + f.count, 0) / found.length / all;
    if (!best || found.length > best.found.length || (found.length === best.found.length && score < best.score)) best = { base, w, h, found: found.slice(0, 6), score };
  }
  if (!best) return null;
  const { base, w, h, found } = best, box = around(found.map(f => f.box), w, h);
  const strip = document.createElement('canvas'); strip.width = box[2] * (found.length + 1); strip.height = box[3];
  const x = strip.getContext('2d');
  [base, ...found.map(f => f.img)].forEach((img, i) => x.drawImage(canvasOf(img, w, h, box), i * box[2], 0));
  const blob = await new Promise(r => strip.toBlob(r, 'image/png'));
  return { file: new File([blob], 'eyes.png', { type: 'image/png' }), box, of: [w, h], stages: found.length };
}

export class Blink {
  constructor() { this.clear(); }
  clear() {
    for (const t of this.textures || []) t.dispose();
    this.textures = []; this.patches = []; this.swaps = []; this.stages = 0; this.stage = 0;
  }
  // eyes: { box, of, stages }, img: its strip of pictures, open one first. The open picture has to be
  // on the model already, so eyes never end up on a model or a texture they were not made for.
  use(eyes, img, textures, materials) {
    this.show(0); this.clear();
    const { box, of: [w, h], stages } = eyes, cut = (i) => canvasOf(img, ...sizeOf(img), [i * box[2], 0, box[2], box[3]]);
    if (sizeOf(img)[0] !== box[2] * (stages + 1) || sizeOf(img)[1] !== box[3]) return false;
    const open = dataOf(cut(0));
    const fits = new Set([...picturesOf(textures)].filter(([, p]) => { const [pw, ph] = sizeOf(p); return pw === w && ph === h && changed(open, dataOf(canvasOf(p, w, h, box)), box[2], box[3]).count <= box[2] * box[3] * 0.02; }).map(([key]) => key));
    if (!fits.size) return false;
    const strips = Array.from({ length: stages }, (_, i) => cut(i + 1)), made = new Map();
    const stagesOf = (t) => {
      const kind = [same(t), t.wrapS, t.wrapT, t.flipY, t.channel, t.offset.toArray(), t.repeat.toArray(), t.rotation].join();
      if (!made.has(kind)) made.set(kind, strips.map(strip => {
        const copy = t.clone(); copy.source = new THREE.Source(t.image);     // its own copy on the graphics card
        const patch = new THREE.CanvasTexture(strip); patch.flipY = t.flipY; patch.colorSpace = t.colorSpace;
        this.textures.push(copy, patch);
        this.patches.push({ copy, patch, at: new THREE.Vector2(box[0], t.flipY ? h - box[1] - box[3] : box[1]) });
        return copy;
      }));
      return made.get(kind);
    };
    for (const mat of materials) if (mat.map && fits.has(same(mat.map))) this.swaps.push({ mat, open: mat.map, closed: stagesOf(mat.map) });
    this.stages = stages;
    return true;
  }
  // Uploads every stage now, so the first blink doesn't stutter. Needed again after a filter change.
  prepare(renderer, set) {
    for (const { copy, patch, at } of this.patches) { set(copy); renderer.copyTextureToTexture(patch, copy, null, at); }
  }
  show(stage) {
    const s = Math.min(stage, this.stages); if (s === this.stage) return;
    this.stage = s;
    for (const { mat, open, closed } of this.swaps) mat.map = s ? closed[s - 1] : open;
  }
}
