# Using a sprite sheet in your game

1. Pick the **Handheld** look and set the camera framing to **Full body** in the Scene tab.
2. Open **Export**, and under **Sprite sheet for games** choose the directions, animations and frames.
3. Give each animation a name, such as `Walk`. Press **Preview** to check it, and set the **Playback speed**.
4. Turn on **Add files for game engines** and press **Save sprite sheet**.

You get a `.zip` with three files that share one name:

| File | For |
| --- | --- |
| `.png` | The sheet itself. Works anywhere. |
| `.tres` | Godot 4. All animations, ready to play. |
| `.json` | Phaser, and any tool that reads Aseprite's sprite sheet format. |

Unzip it and **keep the files together with the same names**, because the other two look for the picture by name.

## How animations are named

Each row of the sheet is one direction, and becomes one animation: `walk-down`, `walk-right`, `walk-up`, `walk-left`.
With eight directions there are also `walk-down-right` and so on. The direction is where the character looks on
screen, so `down` faces you. With one direction, the name is just `walk`.

If they come out wrong, the model isn't facing forward in the app. Fix that under **Orientation** in the Model tab.

## Godot 4

1. Copy the `.png` and the `.tres` into the same folder of your project.
2. Add an **AnimatedSprite2D** and drag the `.tres` onto its **Sprite Frames**.
3. For sharp pixels, set **Texture > Filter** to **Nearest** on the node, or for the whole project under
   **Project Settings > Rendering > Textures**.

```gdscript
$AnimatedSprite2D.play("walk-down")
```

## Unity

Unity has no built-in reader for the data file, but every cell is the same size, so its own slicer does the job:

1. Add the `.png` to your project and select it. Set **Sprite Mode** to **Multiple**, **Filter Mode** to
   **Point (no filter)** and **Compression** to **None**, then **Apply**.
2. Open the **Sprite Editor** and choose **Slice**, type **Grid By Cell Size**. The size is at the end of the file name:
   `cells-40x112` means 40 by 112. Set **Pivot** to **Bottom**, then slice and apply.
3. Select the frames of one row and drag them into the scene to make an animation.

## Phaser 3

```js
// preload
this.load.aseprite('hero', 'sheet.png', 'sheet.json');

// create
this.anims.createFromAseprite('hero');
this.add.sprite(100, 100, 'hero').play({ key: 'walk-down', repeat: -1 });
```

Set `pixelArt: true` in the game config for sharp pixels.

## Aseprite

To retouch the frames, use **File > Import Sprite Sheet**, choose the `.png`, set the type to **By Rows** and enter the cell size
from the file name. Animation names are not brought in this way.

## Reading the data file yourself

- `frames` holds every frame by number: where it is on the picture, and its `duration` in milliseconds.
- `meta.frameTags` holds every animation: its `name`, and its first and last frame (`from`, `to`).
- `meta.grid` has the cell size and the number of columns and rows.
- `meta.rows` says which animation and direction each row holds.

An animation with fewer frames than the others leaves empty cells at the end of its rows. They are not in the list.
