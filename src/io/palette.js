// Palette files. No DOM.

export const hexToRGB = (h) => { const n = parseInt(h.replace('#', ''), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
// Accepts Lospec-style .hex/.txt (one hex per line), GIMP .gpl, or an image of swatches.
export function parsePaletteText(text) {
  const out = [];
  const hex = text.match(/#?\b[0-9a-fA-F]{6}\b/g);
  if (hex && !/GIMP Palette/i.test(text)) hex.forEach(h => out.push('#' + h.replace('#', '').toLowerCase()));
  else text.split(/\r?\n/).forEach(line => {
    const m = line.trim().match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/);
    if (m) out.push('#' + [m[1], m[2], m[3]].map(v => Math.min(255, +v).toString(16).padStart(2, '0')).join(''));
  });
  return [...new Set(out)].slice(0, 32);
}
