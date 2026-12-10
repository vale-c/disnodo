# Disnodo identity

The mark is two nested hooks with nothing tying them, a knot undone (Italian _disnodare_, to untie). `mark.svg` is canonical, in `currentColor`; every other file draws its path. `app-icon-small.svg` and `favicon.svg` keep the mark on whole pixels for 16 to 32px.

The wordmark is _disnodo_ in Figtree SemiBold, converted to outlines. Figtree is © 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree), under the SIL Open Font License 1.1.

The rasters in `build/` are generated from these files:

```sh
for s in 16 24 32; do rsvg-convert -w $s -h $s assets/brand/app-icon-small.svg -o /tmp/i$s.png; done
for s in 48 64 128 256; do rsvg-convert -w $s -h $s assets/brand/app-icon.svg -o /tmp/i$s.png; done
magick /tmp/i{16,24,32,48,64,128,256}.png build/icon.ico
rsvg-convert -w 256 -h 256 assets/brand/app-icon.svg -o build/icon.png
```
