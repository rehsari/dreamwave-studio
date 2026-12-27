// Lays rendered frames out as a sprite sheet: every cell the same size, cut to the smallest box that
// holds the model in all of them, so nothing jumps when a game plays them back.

// frames: Uint8ClampedArray pictures (RGBA, w x h), row by row of the sheet, or null for an empty
// cell at the end of a row whose animation is shorter than the others. Cells come out in
// multiples of `tile`, because that is how consoles and most 2D engines count.
export function packSheet(frames, w, h, cols, tile = 8) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (const f of frames) if (f) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f[(y * w + x) * 4 + 3]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, cw = Math.ceil(bw / tile) * tile, ch = Math.ceil(bh / tile) * tile;
  const rows = Math.ceil(frames.length / cols), W = cw * cols, H = ch * rows, data = new Uint8ClampedArray(W * H * 4);
  const dx = (cw - bw) >> 1, dy = ch - bh;       // centred, with the feet on the bottom of the cell
  frames.forEach((f, i) => {
    if (!f) return;
    const ox = (i % cols) * cw + dx, oy = Math.floor(i / cols) * ch + dy;
    for (let y = 0; y < bh; y++) { const from = ((y0 + y) * w + x0) * 4; data.set(f.subarray(from, from + bw * 4), ((oy + y) * W + ox) * 4); }
  });
  return { w: W, h: H, data, cellW: cw, cellH: ch, cols, rows, cut: x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1 };
}

// How to lay `n` cells out in a space of w x h so that each pixel is drawn as large as possible, in
// whole numbers: a sprite scaled by two and a half is not the sprite anyone will see in the game.
export function fitCells(n, cellW, cellH, w, h, gap = 4) {
  let best = { cols: n, rows: 1, scale: 1 }, found = 0;
  for (let cols = n; cols >= 1; cols--) {
    const rows = Math.ceil(n / cols), scale = Math.floor(Math.min((w - gap * (cols + 1)) / (cols * cellW), (h - gap * (rows + 1)) / (rows * cellH)));
    if (scale > found) { found = scale; best = { cols, rows, scale }; }
  }
  return best;
}

// The animations on a sheet, in order. Each has a part of the animation (percent) and a frame count of
// its own; anim -1 is the rest pose. `known` is how many animations the model has.
export const MAX_CLIPS = 8, FRAME_COUNTS = [1, 4, 6, 8, 12];
export function cleanClips(raw, known) {
  if (!Array.isArray(raw)) return [];
  const part = (v) => typeof v === 'number' && v >= 0 && v <= 100;
  return raw.filter(c => c && Number.isInteger(c.anim) && c.anim >= -1 && c.anim < known && part(c.from) && part(c.to) && c.from < c.to && FRAME_COUNTS.includes(c.frames))
    .slice(0, MAX_CLIPS).map(({ anim, from, to, frames, name }) => ({ anim, from, to, frames, name: typeof name === 'string' ? name.slice(0, 24) : '' }));
}
// What "Add" starts with: an animation that isn't on the sheet yet, or else the next part of this one.
export function nextClip(clips, at, known) {
  const now = clips[at], fresh = Array.from({ length: known }, (_, i) => i).find(i => !clips.some(c => c.anim === i));
  if (fresh !== undefined) return { ...now, name: '', anim: fresh, from: 0, to: 100 };
  const room = 100 - now.to, size = now.to - now.from;
  return { ...now, name: '', ...(room >= 1 ? { from: now.to, to: Math.min(100, now.to + size) } : { from: 0, to: 100 }) };
}
export const rowsOf = (i, dirs) => dirs > 1 ? `rows ${i * dirs + 1}\u2013${(i + 1) * dirs}` : `row ${i + 1}`;
// The names people gave, made safe for a file name.
export const nameTag = (clips) => clips.length < 2 ? '' : clips.map(c => c.name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')).filter(Boolean).join('-').slice(0, 60);
