# Changelog

## Not released yet

- Sprite sheets can come with files for game engines: animations ready to play in Godot 4, and a data file for
  Phaser and other tools that read Aseprite's format.
- An animation can be named even when it is the only one on the sheet.

## 2.0.0 – December 2026

**Looks**
- Handheld redraws the model as pixel art, in its own colors, a fixed palette or one you import.
- Game Boy, Old TV, Bootleg and Capture draw the picture as a machine, play it through a tape and show it on a
  screen. The original looks stay as they were.
- "Stand out from background" keeps the model readable on a busy floor or picture.

**Models**
- Add animations from other FBX and GLB files.
- Blinking eyes, from extra pictures of the model's texture.

**Exports**
- Sprite sheets with every direction and frame, up to eight animations on one sheet.
- Videos are drawn frame by frame at the size you choose, and GIFs last exactly as long as their loop.
- A saved PNG carries its look inside, so opening it applies the look again.

**The app**
- A new panel with Look, Model and Scene tabs, and the export buttons always in view.
- Work survives a reload, and can be saved and opened as a `.dreamwave` file.
- The viewer works with a keyboard and respects the reduced motion setting.

## 1.0.0 – November 2026

First version: PS1, VHS, Game Boy, Arcade, Comic, ASCII, Glitter and Clean looks on your own models, with PNG,
GIF and video export.
