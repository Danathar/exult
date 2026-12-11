# [scanner/fix-564](https://github.com/Danathar/exult/issues/564)

- **Files:** `effects.cc`, `effects.h`, `gamewin.cc`, `gamewin.h`, `objs/egg.cc`, `Makefile.am`, `headers/weather_save.h`
- **Reason:** Savegames now keep the active weather (anti-magic sparkles, storms, snow, fog, clouds) as a block appended to `gamewin.dat` after the infravision byte; older saves without it still load with no weather. Port of the upstream change named in #564, with the record reading and writing moved into `headers/weather_save.h` for unit tests and the map-save flag reset even when a write throws. At sync time take upstream's version once it has merged with the same file layout, keeping the fork's header and tests if upstream reads the block the same way, and check the layout matches so saves stay compatible both ways.
- **Upstream status:** not reported (ported from the upstream pull request linked in #564)
