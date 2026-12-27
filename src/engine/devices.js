// The signal chain's devices, and the arithmetic that needs no GPU: sizes and tape timing.

// lines: the machine's vertical resolution. The rest overrides the classic settings of the same name.
export const MACHINES = {
  ps1:     { name: 'PS1',      kind: 1, lines: 240, crisp: true,  fog: 0.35, samples: 0, wobbles: true },
  gameboy: { name: 'Game Boy', kind: 2, lines: 144, crisp: true,  fog: 0,    samples: 0, wobbles: false },
  sprite:  { name: 'Game Boy Color', kind: 0, lines: 120, crisp: false, fog: 0, samples: 0, wobbles: false, sprite: true },
  clean:   { name: 'Clean 480p', kind: 0, lines: 480, crisp: false, fog: 0,  samples: 4, wobbles: false },
};
export const TAPES = {
  direct:    { name: 'None (direct)', kind: 0 },
  composite: { name: 'Composite cable', kind: 1 },
  vhs:       { name: 'VHS', kind: 2 },
};
export const SCREENS = {
  flat: { name: 'Flat capture', kind: 0 },
  crt:  { name: 'CRT television', kind: 1 },
  lcd:  { name: 'Handheld LCD', kind: 2 },
};
export const GB_SHADES = [[15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]];

export const pick = (table, key) => table[key] || Object.values(table)[0];
export const machineOf = (S) => pick(MACHINES, S.machine);
// A sprite is drawn at the size the artist chose; every other machine has its own fixed line count.
export const linesOf = (S) => { const m = machineOf(S); return m.sprite && S.spriteLines ? +S.spriteLines : m.lines; };

// How many machine pixels fit an output of w x h, and how large each one is drawn. A CRT has no pixel
// grid, so it always gets the machine's exact line count. Everything else needs whole-number pixels:
// the line count moves to the nearest one that allows it, and the last row or column may be trimmed.
export function fitMachine(S, w, h) {
  const lines = linesOf(S);
  if (S.screen === 'crt') return { lw: Math.max(16, Math.round(lines * w / h)), lh: lines, cell: h / lines };
  const cell = Math.max(1, Math.round(h / lines));
  return { lw: Math.max(1, Math.ceil(w / cell)), lh: Math.max(1, Math.ceil(h / cell)), cell };
}

// Tape motion at time t. With a loop length, every cycle is rounded to a whole number of turns and the
// noise fields repeat, so t = loop is exactly t = 0. Without one (loop = 0) it runs freely.
export function tapeClock(t, loop = 0) {
  const turns = (hz) => { const f = loop > 0 ? Math.max(1, Math.round(hz * loop)) / loop : hz; return ((t * f) % 1 + 1) % 1; };
  const fields = loop > 0 ? Math.max(1, Math.round(loop * 30)) : 9973;
  return { field: Math.floor(t * 30 + 1e-6) % fields, band: turns(0.11), wanderA: turns(0.27) * Math.PI * 2, wanderB: turns(0.49) * Math.PI * 2 };
}
