# Contributing

Thanks for taking a look. There is no build step and nothing to install: edit a file, reload the page.

    npx serve .        # then open the printed URL
    npm test           # needs Node 22

It has to be served over http; double-clicking `index.html` won't load the model.

## Where to make common changes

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
| Change how models are posed or oriented | the *model* section of `src/app.js` |
| Support another game engine | `src/io/engine-files.js`, then its steps in `docs/sprite-sheets.md` |
| Change PNG / GIF / video output | the *export rendering* section of `src/app.js`, and the encoders in `src/io/` |

New here? Adding a sprite palette or retuning a preset is one entry in one file.

## How the code is laid out

`src/app.js` is cut into labelled sections: search for a banner like `/* ---------- model ---------- */`
to jump to one. A map of the sections and modules sits at the top. Code that needs no page or GPU lives
in its own module, so the tests can run it directly.

Two ideas carry most of the design:

- **`S` is the state.** One flat object holds every user-facing setting. `SCHEMA` is a declarative
  list describing each control, and the panel, the saved looks and undo/redo are all generated from
  it. Nothing keeps a second copy of a setting.
- **`applyAll()` pushes `S` into the scene and shader; `syncUI()` pushes `S` back into the controls.**
  After changing state, call both.

[docs/how-it-works.md](docs/how-it-works.md) explains every feature, and
[docs/privacy-and-hosting.md](docs/privacy-and-hosting.md) covers the content security policy and why
the page never contacts another site.

## Files

- `index.html`, `styles.css` – the page and its look.
- `config.js` – settings for a website that embeds the viewer.
- `src/app.js` – everything that touches the page or the live scene.
- `src/state/` – settings, presets, undo, projects, looks in PNGs and autosave.
- `src/engine/` – the signal chain, the classic look, materials and export timing.
- `src/io/` – GIF, video, sprite sheets, PNG notes, palettes, zip and .gltf packing.
- `tests/` – run with `npm test` (needs Node 22, installs nothing).
- `assets/dreamwave-studio.svg` – original logo.
- `docs/` – how each part works, and notes on privacy and hosting.
- `model.glb` – the sample character (Glitter), loaded on start and by "Sample character".
- `vendor/three/` – three.js r170, only the 11 files this app imports, with its MIT license.
- `vendor/fonts/` – the VT323 web font (latin and latin-ext subsets).
- `assets/icon-32.png`, `assets/icon-180.png` – favicon and home-screen icon, resized from `DreamwaveIcon.png`.
- `assets/social.png` – the picture shown when someone shares the link.
- `.gitignore` – keeps `.DS_Store`, `Icon`, `.claude/`, `review/` and the duplicate root logo out of a repo.

## Before you open a pull request

- Run `npm test`.
- Try the change with the sample character and, if you can, with a model of your own.
- If you changed a look, add a before and after picture.
- Don't add anything that loads from another site. The page promises that models never leave the computer.

Code you contribute is shared under the MIT license, like the rest of the code. Only add models, textures or
palettes that you made or that are free to share, and say where they came from.
