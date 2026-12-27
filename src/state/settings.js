// Everything a user can set: defaults, presets, and SCHEMA, the list the panel is built from.
import { MACHINES, TAPES, SCREENS } from '../engine/devices.js';
import { SPRITE_COLORS, SPRITE_LIGHTS, SPRITE_EDGES } from '../engine/sprite-colors.js';

// Presets are classic looks, so choosing one always leaves the signal chain.
// `gameboy` has no button any more (the Game Boy look is in COMBOS), but projects made with it still open.
const BASE_FX = { engine: 'classic', separate: 0, affine: 0, fog: 0, palette: 'off', palMatch: 'auto', style: 'normal', cell: 8, outline: 0, outlineColor: '#101014', paper: '#f1ecdf', crt: 0, glow: 0, mask: 0 };
export const PRESETS = {
  vhs:     { ...BASE_FX, pixel: 3, wobble: 0.2, crisp: true,  levels: 16, dither: 0.25, sat: 1.4, contrast: 1.05, shading: 'flat', chroma: 3.5, bleed: 0.6,  grain: 0.45, scan: 0.15, jitter: 0.35, vignette: 0.3,  osd: true },
  ps1:     { ...BASE_FX, pixel: 2, wobble: 0.7, crisp: true,  levels: 24, dither: 0.8,  sat: 1.1, contrast: 1.0,  shading: 'flat', chroma: 0,   bleed: 0,    grain: 0.06, scan: 0,    jitter: 0,    vignette: 0.15, osd: false, affine: 1, fog: 0.35 },
  gameboy: { ...BASE_FX, pixel: 5, wobble: 0.3, crisp: true,  levels: 64, dither: 0.55, sat: 1.0, contrast: 1.1,  shading: 'flat', chroma: 0,   bleed: 0,    grain: 0.05, scan: 0.1,  jitter: 0,    vignette: 0.2,  osd: false, separate: 0.6, palette: 'gb', crt: 0.1, glow: 0.15 },
  arcade:  { ...BASE_FX, pixel: 3, wobble: 0.2, crisp: true,  levels: 32, dither: 0.3,  sat: 1.3, contrast: 1.1,  shading: 'flat', chroma: 1.5, bleed: 0.2,  grain: 0.15, scan: 0.5,  jitter: 0.05, vignette: 0.3,  osd: false, crt: 0.6, glow: 0.5, mask: 0.5 },
  comic:   { ...BASE_FX, pixel: 2, wobble: 0,   crisp: false, levels: 64, dither: 0,    sat: 1.3, contrast: 1.1,  shading: 'toon', chroma: 0,   bleed: 0,    grain: 0,    scan: 0,    jitter: 0,    vignette: 0,    osd: false, style: 'halftone', cell: 7, outline: 1.5 },
  ascii:   { ...BASE_FX, pixel: 2, wobble: 0,   crisp: true,  levels: 64, dither: 0,    sat: 1.4, contrast: 1.2,  shading: 'flat', chroma: 0,   bleed: 0,    grain: 0.1,  scan: 0.2,  jitter: 0,    vignette: 0.4,  osd: false, separate: 0.8, style: 'ascii', cell: 15, crt: 0.25, glow: 0.4, mask: 0.3 },
  glitter: { ...BASE_FX, pixel: 3, wobble: 0.05, crisp: true, levels: 36, dither: 0.6,  sat: 1.8, contrast: 0.85, shading: 'flat', chroma: 1.5, bleed: 0.3,  grain: 0.8,  scan: 0.15, jitter: 0.05, vignette: 0.5,  osd: false },
  clean:   { ...BASE_FX, pixel: 1, wobble: 0,   crisp: false, levels: 64, dither: 0,    sat: 1.0, contrast: 1.0,  shading: 'flat', chroma: 0,   bleed: 0,    grain: 0,    scan: 0,    jitter: 0,    vignette: 0,    osd: false },
};
export const PALETTES = {
  gb:     { name: 'Game Boy', match: 'brightness', colors: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'] },
  gray:   { name: '4-gray', match: 'brightness', colors: ['#1a1a1a', '#5c5c5c', '#a6a6a6', '#f0f0f0'] },
  onebit: { name: '1-bit', match: 'brightness', colors: ['#000000', '#ffffff'] },
  cga:    { name: 'CGA', match: 'color', colors: ['#000000', '#55ffff', '#ff55ff', '#ffffff'] },
  pico:   { name: 'PICO-8', match: 'color', colors: ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'] },
};
export const SCENE_DEFAULTS = { preset: 'glitter', anim: 0, framing: 'bust', autorotate: false, upright: true, bg: '#36363a', flipX: false, turnY: false, speed: 1, eyes: 'blink', blinkEvery: 4,
  bgMode: 'color', skyRotation: 0, floor: 'off', floorColor: '#4a4a52', tileSize: 1,
  posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0,
  scaleX: 1, scaleY: 1, scaleZ: 1, customPal: [], fixedScale: true };
// Signal chain (V2 prototype): one device per stage. See src/engine/signal-chain.js.
const SPRITE_DEFAULTS = { sprite: 'own', spriteTints: 6, spriteLines: 120, spriteLight: 'left', spriteEdge: 'black' };
export const CHAIN_DEFAULTS = { ...SPRITE_DEFAULTS, machine: 'ps1', machineAmt: 0.5, tape: 'vhs', tapeAmt: 0.5, copies: 1, screen: 'crt', screenAmt: 0.5 };
// `separate` is on where a few shades or characters have to carry the whole picture.
export const COMBOS = {
  'Old TV':     { ...CHAIN_DEFAULTS, osd: true, separate: 0 },
  'Game Boy':   { machine: 'gameboy', machineAmt: 0.5, tape: 'direct', tapeAmt: 0.5, copies: 1, screen: 'lcd', screenAmt: 0.5, osd: false, separate: 0.6 },
  'Handheld':   { ...SPRITE_DEFAULTS, machine: 'sprite', machineAmt: 0.5, tape: 'direct', tapeAmt: 0.5, copies: 1, screen: 'flat', screenAmt: 0.5, osd: false, separate: 0 },
  'Bootleg':    { machine: 'ps1', machineAmt: 0.5, tape: 'vhs', tapeAmt: 0.6, copies: 4, screen: 'crt', screenAmt: 0.5, osd: true, separate: 0 },
  'Capture':    { machine: 'ps1', machineAmt: 0.5, tape: 'direct', tapeAmt: 0.5, copies: 1, screen: 'flat', screenAmt: 0.5, osd: false, separate: 0 },
};
const optionsOf = (table) => Object.entries(table).map(([k, d]) => [k, d.name]);
export const SCHEMA = [
  // Set by choosing a look, never shown as a control; listed so saved looks keep it.
  { group: 'Engine', internal: true, items: [{ key: 'engine', type: 'select', options: [['classic', 'Classic'], ['chain', 'Signal chain']] }] },
  { group: 'Sprite', items: [
    { key: 'sprite', label: 'Colors', type: 'select', options: optionsOf(SPRITE_COLORS) },
    { key: 'spriteTints', label: 'Colors taken from the model', min: 1, max: 8, step: 1 },
    { key: 'spriteLines', label: 'Picture height in pixels', min: 48, max: 240, step: 8, fmt: v => v + 'px' },
    { key: 'spriteLight', label: 'Light', type: 'select', options: optionsOf(SPRITE_LIGHTS) },
    { key: 'spriteEdge', label: 'Outline', type: 'select', options: optionsOf(SPRITE_EDGES) },
  ]},
  { group: 'Hardware', items: [
    { key: 'machine', label: '1. Machine', type: 'select', options: optionsOf(MACHINES) },
    { key: 'machineAmt', label: 'Machine quirks', min: 0, max: 1, step: 0.05 },
    { key: 'tape', label: '2. Tape', type: 'select', options: optionsOf(TAPES) },
    { key: 'tapeAmt', label: 'Tape wear', min: 0, max: 1, step: 0.05 },
    { key: 'copies', label: 'Copied', min: 1, max: 8, step: 1, fmt: v => v + '×' },
    { key: 'screen', label: '3. Screen', type: 'select', options: optionsOf(SCREENS) },
    { key: 'screenAmt', label: 'Screen strength', min: 0, max: 1, step: 0.05 },
  ]},
  { group: 'Picture', items: [
    { key: 'shading', label: 'Shading', type: 'select', options: [['flat', 'Flat (unlit)'], ['toon', 'Toon (stepped light)']] },
    { key: 'osd', label: 'Tape overlay text', type: 'toggle' },
    { key: 'separate', label: 'Stand out from background', min: 0, max: 1, step: 0.05, fmt: v => v > 0 ? fmtNum(v) : 'off' },
  ]},
  { group: 'Pixels', collapsed: true, items: [
    { key: 'pixel', label: 'Pixel size', min: 1, max: 14, step: 1, fmt: v => v + 'px' },
    { key: 'wobble', label: 'Vertex wobble', min: 0, max: 1, step: 0.05 },
    { key: 'crisp', label: 'Crisp textures (no smoothing)', type: 'toggle' },
    { key: 'affine', label: 'PS1 texture warping', min: 0, max: 1, step: 0.05 },
    { key: 'fog', label: 'Draw-distance fog', min: 0, max: 1, step: 0.05 },
  ]},
  { group: 'Color', collapsed: true, items: [
    { key: 'levels', label: 'Color levels', min: 2, max: 64, step: 1, fmt: v => v >= 64 ? 'off' : v },
    { key: 'dither', label: 'Dither', min: 0, max: 1, step: 0.05 },
    { key: 'sat', label: 'Saturation', min: 0, max: 2, step: 0.05 },
    { key: 'contrast', label: 'Contrast', min: 0.5, max: 1.6, step: 0.05 },
    { key: 'palette', label: 'Palette', type: 'select', options: [['off', 'Off (use color levels)'], ['gb', 'Game Boy'], ['gray', '4-gray'], ['onebit', '1-bit'], ['cga', 'CGA'], ['pico', 'PICO-8'], ['custom', 'Custom (imported)']] },
    { key: 'palMatch', label: 'Match colors by', type: 'select', options: [['auto', 'Auto'], ['color', 'Color'], ['brightness', 'Brightness']] },
  ]},
  { group: 'Style', collapsed: true, items: [
    { key: 'style', label: 'Render style', type: 'select', options: [['normal', 'Pixels'], ['ascii', 'ASCII'], ['halftone', 'Halftone (comic print)']] },
    { key: 'cell', label: 'ASCII / halftone cell', min: 4, max: 32, step: 1, fmt: v => v + 'px' },
    { key: 'outline', label: 'Toon outline', min: 0, max: 3, step: 0.25, fmt: v => v > 0 ? v + 'px' : 'off' },
    { key: 'outlineColor', label: 'Outline color', type: 'color' },
    { key: 'paper', label: 'Halftone paper', type: 'color' },
  ]},
  { group: 'Tape', collapsed: true, items: [
    { key: 'chroma', label: 'Red / cyan split', min: 0, max: 8, step: 0.5, fmt: v => v + 'px' },
    { key: 'bleed', label: 'Color bleed', min: 0, max: 1, step: 0.05 },
    { key: 'jitter', label: 'Line jitter', min: 0, max: 1, step: 0.05 },
    { key: 'grain', label: 'Grain', min: 0, max: 1, step: 0.05 },
    { key: 'scan', label: 'Scanlines', min: 0, max: 1, step: 0.05 },
    { key: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.05 },
  ]},
  { group: 'CRT', collapsed: true, items: [
    { key: 'crt', label: 'Screen curve', min: 0, max: 1, step: 0.05 },
    { key: 'glow', label: 'Glow', min: 0, max: 1, step: 0.05 },
    { key: 'mask', label: 'Phosphor mask', min: 0, max: 1, step: 0.05 },
  ]},
];
// A saved look is every effect control plus the scene settings that change the image.
const LOOK_SCENE_KEYS = ['bg', 'bgMode', 'skyRotation', 'floor', 'floorColor', 'tileSize', 'customPal'];
export const LOOK_KEYS = [...SCHEMA.flatMap(g => g.items.map(it => it.key)), ...LOOK_SCENE_KEYS];
export const fmtNum = v => (Math.round(v * 100) / 100).toFixed(v % 1 === 0 ? 0 : 2);
