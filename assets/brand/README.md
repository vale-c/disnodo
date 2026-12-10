# Disnodo identity

The mark is two nested hooks with nothing tying them, a knot undone (Italian _disnodare_, to untie). `mark.svg` is canonical, in `currentColor`. Every other file draws its path. `app-icon-small.svg` and `favicon.svg` keep the mark on whole pixels for 16 to 32px.

The wordmark is _disnodo_ in Figtree SemiBold, converted to outlines. Figtree is © 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree), under the SIL Open Font License 1.1.

The raster in `build/` is generated from the app icon:

```sh
rsvg-convert -w 256 -h 256 assets/brand/app-icon.svg -o build/icon.png
```
