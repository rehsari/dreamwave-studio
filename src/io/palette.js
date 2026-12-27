// Palette files. No DOM.

export const MAX_COLORS = 64;

export const hexToRGB = (h) => { const n = parseInt(h.replace('#', ''), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
// Accepts .hex/.txt with one hex color per line, Paint.NET .txt (alpha first), GIMP .gpl and JASC .pal.
export function parsePaletteText(text) {
  const out = [];
  if (/^\s*;/.test(text)) text = text.replace(/^\s*;.*$/gm, '').replace(/\b[0-9a-f]{2}([0-9a-f]{6})\b/gi, '$1');
  const hex = text.match(/#?\b[0-9a-fA-F]{6}\b/g);
  if (hex && !/GIMP Palette/i.test(text)) hex.forEach(h => out.push('#' + h.replace('#', '').toLowerCase()));
  else text.split(/\r?\n/).forEach(line => {
    const m = line.trim().match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/);
    if (m) out.push('#' + [m[1], m[2], m[3]].map(v => Math.min(255, +v).toString(16).padStart(2, '0')).join(''));
  });
  return [...new Set(out)].slice(0, MAX_COLORS);
}
