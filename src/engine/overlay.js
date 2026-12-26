// The PLAY / SP / counter text, drawn in the machine's own pixels. The signal chain lays it over the
// picture before the tape stage, so it smears, jitters and wears with everything else, and because it
// is part of the picture it is in every export.
import * as THREE from 'three';

export function timecode(t) {
  const s = Math.floor(t), two = (n) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

export class TapeOverlay {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.drawn = '';
    // Canvas text doesn't wait for web fonts: redraw once VT323 is really there.
    if (document.fonts) document.fonts.load('16px VT323', 'PLAY').then(() => { this.drawn = ''; }, () => {});
  }

  update(w, h, { paused, time }) {
    const counter = timecode(time), key = [w, h, paused, counter].join();
    if (key === this.drawn) return this.texture;
    this.drawn = key;
    const c = this.canvas;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.texture.dispose(); }   // texture storage can't be resized
    const x = c.getContext('2d'), s = Math.max(1, Math.round(h / 240)), px = 16 * s;
    const left = Math.round(w * 0.075), right = w - left, top = Math.round(h * 0.065), bottom = h - top - px;
    x.clearRect(0, 0, w, h);
    x.font = `${px}px VT323, ui-monospace, Menlo, monospace`; x.textBaseline = 'top';
    const word = paused ? 'PAUSE' : 'PLAY', gap = Math.round(x.measureText(word + ' ').width);
    // A one-pixel shadow, as decks drew it, keeps the text readable over a pale picture.
    for (const [color, d] of [['#000', s], ['#fff', 0]]) {
      x.fillStyle = color;
      x.textAlign = 'left'; x.fillText(word, left + d, top + d); x.fillText(counter, left + d, bottom + d);
      x.textAlign = 'right'; x.fillText('SP', right + d, top + d);
      // The symbols are drawn: VT323 has no play or pause glyph.
      const ix = left + gap + d, iy = top + 4 * s + d;
      if (paused) { x.fillRect(ix, iy, 2 * s, 8 * s); x.fillRect(ix + 4 * s, iy, 2 * s, 8 * s); }
      else for (let i = 0; i < 4; i++) x.fillRect(ix + i * 2 * s, iy + i * s, 2 * s, (8 - 2 * i) * s);
    }
    this.texture.needsUpdate = true;
    return this.texture;
  }
}
