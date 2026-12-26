# scanner/fix-617

- **Files:** `gamewin.cc`, `npcnear.cc`, `npcnear.h`
- **Reason:** A character freed while still in the nearby list left a dangling pointer that could crash combat; the list now holds weak references. Port of exult/exult#1069.
- **Upstream status:** fixed upstream in 0e07633e23cc3e4f2e61a48247c629d11a058dc7
