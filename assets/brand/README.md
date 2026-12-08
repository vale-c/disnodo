# Disnodo identity

The mark is two hooks nested inside each other with nothing tying them: a knot that has come
undone, after the name (Italian _disnodare_, to untie). It is monochrome and works without colour,
gradients or a tile.

## Files

| File                 | Use                                                                    |
| -------------------- | ---------------------------------------------------------------------- |
| `mark.svg`           | The canonical mark, in `currentColor`. Every other file draws its path. |
| `lockup.svg`         | Mark and wordmark, ink on light backgrounds.                           |
| `lockup-dark.svg`    | Mark and wordmark, chalk on dark backgrounds.                          |
| `app-icon.svg`       | The desktop icon on every platform. electron-builder converts it.      |
| `app-icon-small.svg` | The desktop icon at 16 to 32px, with the mark on whole pixels.         |
| `favicon.svg`        | The page icon, on whole pixels at 16px; follows the colour scheme.     |

Two rasters in `build/` are generated from these, because their consumers take no SVG:

- `build/icon.ico`, the Windows icon: 16, 24 and 32px from `app-icon-small.svg`, 48 to 256px from `app-icon.svg`.
- `build/icon.png`, the Linux window icon at 256px from `app-icon.svg`.

```sh
for s in 16 24 32; do rsvg-convert -w $s -h $s assets/brand/app-icon-small.svg -o /tmp/i$s.png; done
for s in 48 64 128 256; do rsvg-convert -w $s -h $s assets/brand/app-icon.svg -o /tmp/i$s.png; done
magick /tmp/i{16,24,32,48,64,128,256}.png build/icon.ico
rsvg-convert -w 256 -h 256 assets/brand/app-icon.svg -o build/icon.png
```

## Construction

- A grid of 16 by 16 cells. Each band is 3 cells wide and every gutter is 1 cell.
- Each hook is a semicircle, 5.5 cells to its outer edge and 2.5 to its inner edge, with straight legs and flat ends.
- The two hooks are the same shape turned 180°.
- The outer legs stop halfway down, so neither hook runs the full height.
- The mark spans cells 1 to 16 across and 1 to 15 down. `mark.svg` shifts its view half a cell to centre the mark. `favicon.svg` keeps it on whole pixels, so every straight edge is sharp at 16px.
- In the app icon the mark is 52% of the tile's width, on an 824px tile with corner radius 185 inside a 1024 canvas.

## Colour

| Name     | Hex       | Use                                     |
| -------- | --------- | --------------------------------------- |
| Ink      | `#1c1f25` | The mark on light backgrounds.          |
| Paper    | `#f4f5f7` | The light background.                   |
| Graphite | `#1b1d22` | The app icon's tile.                    |
| Chalk    | `#eceef1` | The mark on graphite and dark backgrounds. |

## Typography

The wordmark is _disnodo_, in lowercase, set in Figtree SemiBold with tracking of −1.5% and
converted to outlines, so no font is needed to show it. The ascender of the _d_ is 80% of the
mark's height, the baseline sits on the mark's lower edge, and the gap between the mark and
the _d_ is 4.25 cells.

Figtree is copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree)
and is licensed under the SIL Open Font License 1.1 (https://openfontlicense.org).
