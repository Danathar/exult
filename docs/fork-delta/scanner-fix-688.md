# Pull request pending (scanner/fix-688)

- **Files:** `gamemap.cc`, `headers/terrain_usage.h`, `Makefile.am`, `ios/Exult.xcodeproj/project.pbxproj`, `docs/exult_studio.txt`, `docs/exult_studio.html`, `docs/xml/exult_studio.xml`
- **Reason:** `Game_map::delete_terrain` deleted a terrain that a map other than the current one still used, which changed the ground there and left loaded chunks pointing at freed memory; it now refuses if any loaded map uses the terrain
- **Upstream status:** not reported
