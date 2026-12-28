// What a game engine needs to know about a sprite sheet: where each frame is, how long it shows, and
// which frames belong to which animation. Written twice, from one list: as JSON in Aseprite's format,
// which many tools read, and as a SpriteFrames resource, which Godot 4 opens as it is.

// The way the model looks on screen, going around it in the order of the sheet's rows.
const FACING = ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left'];
// Row d, when the first row is seen from `angle` radians to the side of the model's front.
export function facing(d, dirs, angle = 0) {
  const first = Math.round(-angle / (Math.PI / 4));
  return FACING[(((first + d * 8 / dirs) % 8) + 8) % 8];
}

const slug = (s) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'animation';

// One entry per row of the sheet: its name and the frames in it. `clips` are { name, frames, fps }.
function tagsOf({ cols, cellW, cellH, dirs, angle, clips }) {
  const taken = new Set(), tags = [];
  clips.forEach((c, i) => {
    const base = slug(c.name); let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;     // engines find animations by name
    taken.add(name);
    for (let d = 0; d < dirs; d++) {
      const row = i * dirs + d, direction = dirs > 1 ? facing(d, dirs, angle) : '';
      tags.push({ name: direction ? `${name}-${direction}` : name, animation: name, direction, row, fps: c.fps,
        frames: Array.from({ length: Math.min(c.frames, cols) }, (_, x) => ({ x: x * cellW, y: row * cellH, w: cellW, h: cellH })) });
    }
  });
  return tags;
}

// Frames are numbered along the rows, leaving out the empty cells after a shorter animation.
export function asepriteJson(sheet, image) {
  const frames = {}, frameTags = []; let n = 0;
  for (const t of tagsOf(sheet)) {
    frameTags.push({ name: t.name, from: n, to: n + t.frames.length - 1, direction: 'forward' });
    for (const frame of t.frames) frames[n++] = { frame, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: frame.w, h: frame.h }, sourceSize: { w: frame.w, h: frame.h }, duration: Math.max(1, Math.round(1000 / t.fps)) };
  }
  return JSON.stringify({ frames, meta: { app: 'https://rehsari.github.io/dreamwave-studio/', image, format: 'RGBA8888', size: { w: sheet.w, h: sheet.h }, scale: '1', frameTags,
    grid: { cellWidth: sheet.cellW, cellHeight: sheet.cellH, columns: sheet.cols, rows: sheet.rows },
    rows: tagsOf(sheet).map(({ row, animation, direction, frames }) => ({ row, animation, direction, frames: frames.length })) } }, null, 1);
}

// The picture is named without a folder, which Godot takes to mean "next to this file".
export function godotFrames(sheet, image) {
  const parts = [], animations = [];
  for (const t of tagsOf(sheet)) {
    const frames = t.frames.map(({ x, y, w, h }) => {
      const id = `frame_${parts.length}`;
      parts.push(`[sub_resource type="AtlasTexture" id="${id}"]\natlas = ExtResource("1")\nregion = Rect2(${x}, ${y}, ${w}, ${h})\n`);
      return `{\n"duration": 1.0,\n"texture": SubResource("${id}")\n}`;
    });
    animations.push(`{\n"frames": [${frames.join(', ')}],\n"loop": true,\n"name": &"${t.name}",\n"speed": ${t.fps.toFixed(3)}\n}`);
  }
  return `[gd_resource type="SpriteFrames" load_steps=${parts.length + 2} format=3]\n\n[ext_resource type="Texture2D" path="${image}" id="1"]\n\n${parts.join('\n')}\n[resource]\nanimations = [${animations.join(', ')}]\n`;
}
