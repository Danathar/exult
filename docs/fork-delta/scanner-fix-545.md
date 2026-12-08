# [scanner/fix-545](https://github.com/Danathar/exult/issues/545)

- **Files:** `gamewin.cc`
- **Reason:** `Game_window::~Game_window()` deleted the shortcut bar through `close_all_gumps(true)` but left `g_shortcutBar` set, so `clear_world()` could call into the freed gump. The pointer is now set to null in between. Port of exult/exult#1107. At sync time drop this entry once upstream has the same line.
- **Upstream status:** upstream exult/exult#1107
