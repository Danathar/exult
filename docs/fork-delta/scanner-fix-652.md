# Outline a selected flat tile (scanner/fix-652)

- **Files:** `shapes/vgafile.cc`
- **Reason:** Selecting a flat 8x8 tile in map editing hit `assert(rle)` in `Shape_frame::paint_rle_outline` (#652)
- **Upstream status:** reported https://github.com/exult/exult/pull/1128
