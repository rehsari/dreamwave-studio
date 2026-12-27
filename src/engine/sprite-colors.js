// Turns the colors of a model into a sprite palette. Plain arithmetic, no GPU.

// One palette each, darkest first. `own` builds its palette from the model instead.
export const SPRITE_COLORS = {
  own:    { name: 'The model\u2019s own', own: true, colors: [[24, 16, 24], [96, 96, 96], [168, 168, 168], [248, 248, 240]] },
  orange: { name: 'Orange', colors: [[24, 16, 16], [200, 96, 64], [240, 176, 104], [248, 248, 232]] },
  red:    { name: 'Red',    colors: [[24, 16, 24], [176, 48, 64], [240, 136, 128], [248, 248, 240]] },
  pink:   { name: 'Pink',   colors: [[32, 16, 32], [192, 72, 136], [248, 160, 200], [248, 248, 248]] },
  purple: { name: 'Purple', colors: [[24, 16, 40], [112, 72, 168], [184, 152, 232], [248, 248, 248]] },
  blue:   { name: 'Blue',   colors: [[16, 16, 40], [48, 96, 184], [128, 184, 240], [248, 248, 248]] },
  green:  { name: 'Green',  colors: [[16, 24, 16], [56, 128, 64], [144, 208, 96], [248, 248, 224]] },
  gray:   { name: 'Gray',   colors: [[16, 16, 16], [96, 96, 96], [168, 168, 168], [248, 248, 248]] },
  custom: { name: 'Imported palette', own: true, colors: [[24, 16, 24], [96, 96, 96], [168, 168, 168], [248, 248, 240]] },
};
// Where the light comes from, seen from the camera: right, up, towards the viewer.
export const SPRITE_LIGHTS = {
  left:  { name: 'Upper left', dir: [-0.50, 0.62, 0.60] },
  right: { name: 'Upper right', dir: [0.50, 0.62, 0.60] },
  above: { name: 'Above', dir: [0, 0.85, 0.50] },
  front: { name: 'Front (soft)', dir: [0, 0.25, 0.97] },
};
export const SPRITE_EDGES = { black: { name: 'Black', kind: 0 }, color: { name: 'Colored', kind: 1 }, none: { name: 'None', kind: 2 } };

// OKLab, with lightness counted for less: a shadow painted into red cloth is still red cloth, and the
// palette's own three tones will draw it. Hue is what has to earn a place of its own.
export const LIGHTNESS = 0.3;
export const toLinear = (v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
export function labOf([r8, g8, b8]) {
  const [r, g, b] = [r8, g8, b8].map(v => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [LIGHTNESS * (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s), 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
const gap = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

// The few colors that stand for all of them. samples: [r, g, b] in 0..255. Returns at most `max`,
// most common first; fewer when the model simply has fewer. Starts from every color and keeps joining
// the two that would be missed least, so a pale shirt outlives a fourth kind of grey.
export function mainColors(samples, max) {
  const bins = new Map();
  for (const c of samples) {
    const key = (c[0] >> 4) << 8 | (c[1] >> 4) << 4 | c[2] >> 4, b = bins.get(key);
    if (b) { b.n++; for (let i = 0; i < 3; i++) b.rgb[i] += c[i]; } else bins.set(key, { n: 1, rgb: [...c] });
  }
  if (!bins.size) return [[204, 204, 204]];
  const all = [...bins.values()].map(b => { const rgb = b.rgb.map(v => v / b.n); return { n: b.n, rgb, lab: labOf(rgb) }; }).sort((a, b) => b.n - a.n);
  const join = (a, b) => { const n = a.n + b.n, mix = (k) => a[k].map((v, i) => (v * a.n + b[k][i] * b.n) / n); return { n, rgb: mix('rgb'), lab: mix('lab') }; };
  const list = all.slice(0, 160);       // a photo has thousands; the rare ones go to their nearest first
  for (const b of all.slice(160)) { let k = 0; for (let i = 1; i < list.length; i++) if (gap(list[i].lab, b.lab) < gap(list[k].lab, b.lab)) k = i; list[k] = join(list[k], b); }
  while (list.length > 1) {
    let x = 0, y = 1, least = Infinity;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const cost = list[i].n * list[j].n / (list[i].n + list[j].n) * gap(list[i].lab, list[j].lab);
      if (cost < least) { least = cost; x = i; y = j; }
    }
    if (list.length <= max && gap(list[x].lab, list[y].lab) > 0.0004) break;     // few enough, and no two alike
    list[x] = join(list[x], list[y]); list.splice(y, 1);
  }
  return list.sort((a, b) => b.n - a.n).map(g => g.rgb.map(Math.round));
}

// A model with nothing but grey on it, such as an unpainted sculpt, has no colors to take.
export const isPlain = (colors) => colors.every(c => Math.max(...c) - Math.min(...c) < 14);

// Each color becomes three: in shade, as it is, and in the light, in the console's 32 steps a channel.
export function rampOf(rgb) {
  const peak = Math.max(...rgb, 1), grey = rgb.reduce((a, b) => a + b) / 3;
  const base = rgb.map(v => Math.min(255, Math.max(0, grey + (v - grey) * 1.18)) * (Math.min(...rgb) > 215 ? 0.9 : 1));   // a touch stronger than painted; white leaves room for its highlight
  const shade = base.map((v, i) => v * [0.72, 0.58, 0.68][i] + [0, 0, 6][i]);
  const lit = base.map(v => v + (255 - v) * (peak < 90 ? 0.28 : 0.55));
  return [shade, base, lit].map(c => c.map(v => { const five = Math.min(31, Math.round(v / 255 * 31)); return Math.round(five / 31 * 255); }));
}

const lightness = (lab) => lab[0] / LIGHTNESS;
// Hue counts more than lightness: a face may turn darker, but not green.
const HUE = 2.6;
const apart = (a, b) => Math.hypot(lightness(a) - lightness(b), HUE * (a[1] - b[1]), HUE * (a[2] - b[2]));

// The same tones, using nothing but the colors given: [line, shade, base, lit] for each main color.
// Two parts of the model that differ should still differ, so a color already taken costs extra.
export function fitRamps(main, colors) {
  const all = colors.map(rgb => ({ rgb, lab: labOf(rgb) })), taken = [];
  const best = (list, cost) => list.reduce((a, b) => cost(b) < cost(a) ? b : a);
  return main.map(c => {
    const [shade, body, lit] = rampOf(c).map(labOf), own = labOf(c);
    const base = best(all, p => apart(p.lab, body) + taken.filter(t => t.base === p).reduce((sum, t) => sum + Math.min(0.26, apart(t.own, own)), 0));
    taken.push({ base, own });
    const L = lightness(base.lab), side = (want, ok) => { const list = all.filter(p => ok(lightness(p.lab) - L)); return list.length ? best(list, p => apart(p.lab, want)) : base; };
    // Relative to the color that was found, not the one hoped for, or a poor match would flip its light.
    const shift = (to) => base.lab.map((v, i) => v + to[i] - body[i]);
    const dark = side(shift(shade), d => d < -0.03), light = side(shift(lit), d => d > 0.02);
    const under = all.filter(p => lightness(p.lab) < lightness(dark.lab) - 0.03);
    const line = under.length ? best(under, p => apart(p.lab, dark.lab.map((v, i) => i ? v : v - 0.2 * LIGHTNESS))) : dark;
    return [line, dark, base, light].map(p => p.rgb);
  });
}

// Everything the drawing needs to know about color. own: whether each part of the model has its own
// ramp, or the whole model shares `colors`, darkest first. imported: [r, g, b] colors, if any.
export function spritePalette(choice, main, { imported = [], plain = false } = {}) {
  const set = SPRITE_COLORS[choice] || SPRITE_COLORS.own;
  if (set === SPRITE_COLORS.custom && imported.length > 1) {
    const sorted = [...imported].sort((a, b) => labOf(a)[0] - labOf(b)[0]), n = sorted.length;
    // Four or fewer can't dress a character part by part, so they carry its light instead.
    if (n <= 4) return { own: false, colors: [[0, 0, 1, 1], [0, 1, 2, 2], [0, 1, 2, 3]][n - 2].map(i => sorted[i]), ramps: [] };
    return { own: true, colors: [sorted[0], sorted[0], sorted[n - 1], sorted[n - 1]], ramps: fitRamps(main, imported) };
  }
  if (set.own && !(plain && isPlain(main))) return { own: true, colors: set.colors, ramps: main.map(c => { const r = rampOf(c); return [r[0].map((v, i) => Math.round(v * [0.52, 0.45, 0.58][i])), ...r]; }) };
  return { own: false, colors: set.own ? SPRITE_COLORS.orange.colors : set.colors, ramps: [] };
}
