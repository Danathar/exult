# Branch `scanner/fix-717` (issue [#717](https://github.com/Danathar/exult/issues/717))

- **Files:** `actors.cc`, `cheat.cc`, `cheat_screen.h`, `gamewin.cc`
- **Reason:** The cheat screen kept a pointer to a freed actor after loading a game or removing a monster
- **Upstream status:** not reported
