# [scanner/fix-691](https://github.com/Danathar/exult/issues/691)

- **Files:** `gamemap.cc`, `gamewin.cc`, `headers/terrain_usage.h`, `docs/exult_studio.txt`, `docs/exult_studio.html`, `docs/xml/exult_studio.xml`
- **Reason:** Deleting, inserting or swapping terrains renumbered only the loaded maps, so a map not opened yet kept old numbers and showed the wrong ground; every existing map is now loaded first, `Game_map::write_static` creates the map's patch folder, and `Game_window::setup_game` reads again every map already loaded
- **Upstream status:** not reported
