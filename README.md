# DreamWave_Studio

Drop in a 3D model, give it a VHS / PS1 look, and export a PNG, GIF or video.
Everything runs in the browser: models never leave the user's computer.

## Run it
It needs to be served over http (double-clicking index.html won't load the model):

    npx serve .        # then open the printed URL

## Files
- `index.html`, `styles.css` – the page and its look.
- `config.js` – settings for a website that embeds the viewer.
- `src/app.js` – everything that touches the page or the live scene.
- `src/state/` – settings, presets, undo, projects, looks in PNGs and autosave.
- `src/engine/` – the signal chain, the classic look, materials and export timing.
- `src/io/` – GIF, video, PNG notes, palettes, zip and .gltf packing.
- `tests/` – run with `npm test` (needs Node 22, installs nothing).
- `assets/dreamwave-studio.svg` – original logo.
- `model.glb` – the sample character (Glitter), loaded on start and by "Sample character".
- `vendor/three/` – three.js r170, only the 11 files this app imports, with its MIT license.
- `vendor/fonts/` – the VT323 web font (latin and latin-ext subsets).
- `assets/icon-32.png`, `assets/icon-180.png` – favicon and home-screen icon, resized from `DreamwaveIcon.png`.
- `.gitignore` – keeps `.DS_Store`, `Icon`, `.claude/`, `review/` and the duplicate root logo out of a repo.

There is no build step and no dependencies to install. Edit a file, reload the page.

## Working on the code
`src/app.js` is cut into labelled sections: search for a banner like `/* ---------- model ---------- */`
to jump to one. A map of the sections and modules sits at the top. Code that needs no page or GPU lives
in its own module, so the tests can run it directly.

Two ideas carry most of the design:

- **`S` is the state.** One flat object holds every user-facing setting. `SCHEMA` is a declarative
  list describing each control, and the panel, the saved looks and undo/redo are all generated from
  it. Nothing keeps a second copy of a setting.
- **`applyAll()` pushes `S` into the scene and shader; `syncUI()` pushes `S` back into the controls.**
  After changing state, call both.

Where to make common changes:

| To do this | Go here |
| --- | --- |
| Add or retune a preset (VHS, PS1, …) | `PRESETS` in `src/state/settings.js` |
| Add a signal chain combination | `COMBOS` in `src/state/settings.js`, and its button in `index.html` |
| Add a sprite palette | `SPRITE_COLORS` in `src/engine/sprite-colors.js` |
| Add a machine, tape or screen | `src/engine/devices.js`, then its branch in `signal-chain.js` |
| Add something a project should remember | `describe` and `resolve` in `src/state/project.js`, and `snapshotProject` in `src/app.js` (a new `SCHEMA` entry needs nothing; a scene setting needs its range or choices listed at the top of `project.js`) |
| Move a control to another tab | the `page-look`, `page-model` and `page-scene` blocks in `index.html` |
| Add a slider, toggle or dropdown | add one entry to `SCHEMA` in `src/state/settings.js`, then read it in `applyAll` |
| Change the look itself | `src/engine/signal-chain.js` (`classic-look.js` is V1, kept as it was) |
| Change how models are posed or oriented | *model* |
| Change PNG / GIF / video output | *export rendering*, and the encoders in `src/io/` |

## Privacy and hosting
The page makes no third-party requests: three.js and VT323 are served from `vendor/`, so there is
no CDN or font host to log visitors, and the app works offline once loaded. To move to a newer
three.js, replace `vendor/three/` and keep the import map in `index.html` pointing at it.

A `Content-Security-Policy` meta tag limits the page to its own origin plus `blob:`/`data:` for the
user's files and the canvas. No inline scripts or styles are allowed; the one exception is the import
map, by its hash. If you edit the import map, `npm test` prints the new hash to paste in. `frame-ancestors`
is omitted on purpose: it is ignored in a meta tag and only works as a real HTTP header, so add it at
the host if you want to stop other sites from framing the studio.

The site is hosted on GitHub Pages at https://rehsari.github.io/dreamwave-studio/ and the link-preview
tags (`og:url`, `og:image`, `twitter:image`) point there. If the site moves, update them in `index.html`.

Autosave stores the model and images in the visitor's own browser, so on a shared computer the next
person to open the page sees them. Clearing the site's data removes them. A browser may also clear them
itself when space runs low, so anything that matters should be saved as a project file.

Dropped models never reach the network. A `.gltf`, `.obj` or `.mtl` can reference an absolute URL,
which would hand the visitor's IP address to that host, so only files dropped alongside the model are
served to the loaders; anything else is skipped, logged to the console and left as a missing texture.

## How it works
- **Undo and redo:** the panel header has **Undo**/**Redo**, with <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd>
  and <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> (or <kbd>Ctrl</kbd>+<kbd>Y</kbd>).
  History stores snapshots of every setting: effects, presets, saved looks, background and floor
  options, and model position/rotation/scale. One slider drag is one step, and 60 steps are kept.
  Text and number fields keep the browser's own undo while they have focus. Camera orbit is not
  undoable, loading a file is not undoable, and loading a model clears the history because it
  re-frames and re-poses the scene.
- **Loading:** GLB, GLTF (+ .bin + textures), FBX, OBJ (+ .mtl + textures). Dropped files are read
  locally; companion files are served to the loaders by file name through a LoadingManager URL modifier.
  A .gltf and its .bin files are packed into an in-memory GLB first.
- **Blinking eyes:** no 3D format can store pictures that take turns, so they are added next to the model:
  copies of its texture where only the eyes change (half closed, closed). Drop them together with the
  model, or use **Add eye pictures** in the Model tab. `src/engine/blink.js` finds which texture they
  belong to, orders them by how much changed and keeps only the eye area, as one small strip that is saved
  in the project. Exported loops open and close with open eyes and always contain a blink, unless they are shorter
  than 1.5 seconds. The sample's strip is `assets/glitter-eyes.png`.
- **Animations from other files:** **Add animations** in the Model tab, or dropping the file on the viewer, puts
  the movement of another .fbx or .glb onto the model. Skeletons rarely agree on which way a bone points, so
  `src/engine/retarget.js` recognises the body parts by name (Mixamo, Unreal, Unity, Rigify, VRM and Biped styles) and
  carries over how far each has turned from its resting pose. The size of steps follows the length of the legs, and
  steady travel is taken out so a walk loops in place. The model needs a skeleton with hips, a head and arms or legs.
  The files are saved in the project.
- **Orientation:** for rigged characters the first animation frame is posed and the model is rotated so
  the head is above the feet and it faces the camera. Static models are centered with their base on the floor.
- **Position:** choose **Move model** to drag world-space X/Y/Z handles, or type positions in model
  units. Drag outside the handles to orbit. **Reset position** returns to the original placement;
  **Place on ground** lowers the current pose to the ground while keeping X/Z. Position survives
  animation and orientation changes; loading a new model resets it. Turntable exports spin around
  the positioned model, and editing handles are never exported. Resizing the panel and switching
  animation preserve the camera; loading, framing changes and the flip/turn buttons re-frame it.
- **Rotate and scale:** **Rotate model** shows rotation rings and degree fields; **Scale model**
  shows scale handles and X/Y/Z factors (1 = original size, supported range 0.01–100).
  Both use the model's center. Use **Place on ground** after a tilt or scale change if needed.
  Reset buttons affect the selected transform only. Rotation/scale survive animation changes and
  are included in exports and viewer configuration; loading another model resets them.
- **Keyboard:** G selects Move, R selects Rotate, S selects Scale; then drag a handle or type an
  amount. X/Y/Z constrain an axis (press it again to clear). For typed movement or rotation,
  choose an axis first: `G X 0.5 Enter` moves 0.5 model units; `R Y 90 Enter` adds 90° around
  world Y. `S 2 Enter` doubles all scale factors; `S X 0.5 Enter` halves local X only.
  Enter commits a typed command; Escape cancels the current command or handle drag, and a second
  Escape returns to Orbit. Shortcuts are inactive while typing in form fields or exporting.
  These are tool-selection and numeric-command shortcuts, not Blender's free-mouse modal transforms.
- **Accessibility:** the viewer can be focused: arrow keys orbit, <kbd>+</kbd>/<kbd>-</kbd> zoom,
  <kbd>Home</kbd> resets the camera and <kbd>Space</kbd> plays or pauses, on websites that embed it too.
  Messages, load errors and export progress are read out through one hidden status line (`say()`), and
  focus returns to the export button afterwards. If the system asks for reduced motion, the studio starts
  paused with the grain and tape noise held still until Play is pressed, and an embedded viewer gets a
  Play button. Exports are never affected.
- **Materials:** every material is converted to an unlit flat material (texture or color) or a stepped
  toon material. Models without textures switch to toon automatically.
- **The look list:** looks are grouped by what they resemble (art styles, game consoles, TV and tape). Two
  engines draw them, described below; which one a look uses decides which controls the Look tab shows.
- **Signal chain (V2):** the picture passes through three stages in the order it really travelled.
  The *machine* (PS1, Game Boy, Game Boy Color, clean 480p) draws at its own fixed resolution and color depth. The
  *tape* (none, composite, VHS) smears color, shifts lines and drops out; **Copied** really replays the
  tape stage that many times. The *screen* (flat, CRT, handheld LCD) does the enlarging, by whole
  pixels except on a CRT, which has no pixel grid. The PLAY text is drawn before the tape stage, so it
  wears with the picture and is in every export. Tape motion repeats exactly over an exported loop.
- **Handheld (sprite):** redraws the model as a Game Boy Color artist would have (`src/engine/sprite.js`).
  Its main colors are read once from its own textures (up to eight), and each gets a shadow and a highlight.
  The seven fixed palettes use white, two tints and black instead. The model alone is drawn once more as
  surface direction and distance; light, cast shadows and lines come from that. Textured models are lit as if
  their few faces were round, painted details such as eyes keep their dark lines, and single stray pixels are
  tidied away. A model with no color of its own gets the orange palette.
  **Import palette** draws the sprite with nothing but the colors in a file (up to 64): each main color of
  the model gets the shadow, body and highlight in it that suit it best (`fitRamps` in
  `src/engine/sprite-colors.js`). Palettes of two to four colors carry the light instead, like the fixed ones.
- **Sprite sheet:** with Handheld on, the export options can save every direction (rows) and animation frame
  (columns) in one transparent PNG at its true size. Cells share one size, in multiples of 8 pixels, and it
  is in the file name (`src/io/sheet.js`). **Preview** plays every direction of that same sheet at once.
  **Start** and **End** choose the part of the animation it covers. **Add another animation** puts up to eight on one
  sheet, each with its own part, frame count and name and its own block of rows; the list says which rows, and the
  names go into the file name. Shorter animations leave the end of their rows empty. Its eyes stay open unless **Eyes** is set
  to Half closed or Closed, which gives a matching second sheet for the game to blink with. The floor, backdrop, tape and screen are left out.
- **Stand out from background:** keeps the model readable when a floor or image behind it lands on the same
  few tones. The scene is drawn once more without the model to find its exact pixels; the ground behind it
  is then calmed, moved away from the model's brightness and given a one-pixel dark outline
  (`src/engine/separate.js`). The model's own pixels never change. It runs before either look, so both
  get it, and is skipped at 0 or over a plain color. Game Boy and ASCII start with it on.
- **Classic look (V1):** the scene renders into a low-resolution render target (nearest filtering), then one
  full-screen shader adds line jitter + rolling tracking band, red/cyan split, YIQ chroma bleed,
  saturation/contrast, posterize with 4×4 Bayer dither, scanlines, grain and vignette.
  PS1 vertex wobble snaps vertices to a screen grid (injected with onBeforeCompile).
  The effect is defined for a 900px-tall view and scales with height, so exports match the screen.
  Set `fixedScale: false` in the viewer configuration to keep the effect at a constant pixel size instead.
- **Exports:** PNG (1080/2048/720 px tall, optional transparent background), GIF (built-in encoder:
  per-frame median-cut palette + LZW, frames rendered deterministically so the loop is seamless:
  one full turn and/or whole animation cycles), video (30 fps H.264 in an MP4, drawn and encoded frame
  by frame with WebCodecs at the chosen shape and height). A browser that can't encode that way records
  the viewer live instead, at the viewer's own size.
  Inside Claude, saving goes through the platform's downloads capability; elsewhere it's a normal download.
- **Styles:** presets VHS, PS1, Game Boy, Arcade, Comic, ASCII, Glitter (the default), Clean.
  Palettes (Game Boy, 4-gray, 1-bit, CGA, PICO-8, or imported .hex/.txt/.gpl/.pal/image) matched by color or
  brightness with Bayer dithering. ASCII (glyph atlas, one character per cell) and CMYK halftone styles.
  CRT curve, glow and phosphor mask. PS1 affine texture warping (uv*w / w trick injected into the
  materials) and draw-distance fog. Toon outlines from a depth texture (Laplacian of 1/z, so flat
  surfaces don't outline).
- **Scene:** backdrop color, flat image (cover-fit), or panoramic sky. Load a seamless 2:1
  equirectangular panorama through **Backdrop image…**, choose **Panoramic sky**, and adjust
  **Sky rotation**. This is a surrounding background, not environment lighting; regular photos may
  stretch or show seams. Flat image and sky modes reuse the same loaded image.
  The floor supports off / grid / checker / image and a soft contact shadow that follows placement.
  **Ground tile size** ranges from 0.1× to 10×; larger values enlarge each tile while preserving
  the image's aspect ratio. Backdrop and floor render inside the scene, so effects apply to them.
- **Autosave:** the project on screen (model files, images, settings, camera and export options) is kept
  in the browser's IndexedDB about a second after each change, and comes back when the page opens.
  Undo history does not. The project before it is kept too: loading another model, starting a new
  project or working in a second tab sets the current one aside, and **Reopen** in the Model tab brings
  it back. If the page dies while reopening a project, the next visit starts fresh and offers it there.
  An embedded viewer neither saves nor restores anything.
- **Project files:** **Save** (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd>) downloads a `.dreamwave` file, and
  **Open** or a drop reads it back. It is an uncompressed zip with a `project.json` and the original
  files, so renaming it to `.zip` gets them out again. Only the files the model really used are kept.
  Settings are checked one by one on the way in (`cleanSettings`), since a project may come from someone
  else. If a change would make older versions misread a file, raise `FORMAT` in `src/state/project.js`.
- **Looks in PNGs:** an exported PNG carries its look as a text note (an `iTXt` chunk named
  `DreamWave_Studio`), and opening or dropping that PNG applies it. The note holds the `LOOK_KEYS`
  settings only: nothing about the model, its files or the person. Settings are checked on the way in,
  as for projects. **Keep the look inside the PNG** in the export options turns it off. Most social sites
  and chat apps re-encode pictures and drop the note, so send the file itself. A saved PNG can still be a
  backdrop through the **Backdrop image** button.
- **My looks:** saved to localStorage (older saved looks are migrated automatically), including ground tile size, backdrop mode and sky rotation.
  A look never holds the image files themselves; projects do. Looks do not change model position.
  The **Embed on a website** section of the Scene tab contains "Copy viewer configuration", which outputs a
  VIEWER_CONFIG block for `config.js` (including position) for websites running this viewer; it does not include model or image files.
- **Interface:** classic gray desktop controls, beveled buttons and an inset viewport. The panel has a
  toolbar, three folder tabs (Look, Model, Scene) and an export section that stays in view on every tab.
  Each section is a raised card with a title strip, lying in a darker tray that scrolls. The ones with a
  plus or minus box, such as Pixels, Tape and Transform, fold and start closed. On small screens the panel
  sits below the viewer, and opening the export options covers the page until you close them.

## License
Two licenses, in `LICENSE`:

- **Code** (everything except the artwork) — MIT. Do what you like with it.
- **Artwork** (`model.glb`, the logo, the icons) — CC BY-NC 4.0. Free to use, remix and share with
  credit, but not for anything commercial. The character "Glitter", the logo and the icon were made
  by Rafael C Sanchez and belong to him.

Renders you make from your own models are yours.

## Ideas for next steps
- Save / reopen a complete project (model, images, camera, transforms and effects)
- Camera angle and output-size presets
- Share links (settings encoded in the URL hash)
- Sprite-sheet export (8 directions) for game developers
- Background video, lighting controls, camera angle presets
- Hosted embeds (needs storage, accounts, moderation)
