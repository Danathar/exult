# Branch scanner/fix-673

- **Files:** `cheat.cc`, `cheat.h`, `data/exultmsg.txt`, `drag.cc`, `objs/objs.cc`
- **Reason:** When map editing outside Edit terrain mode, moving, changing, deleting or cutting a terrain object wrote to the chunk template that other chunks share, and dragging one duplicated it
- **Upstream status:** port of the merged upstream pull request 1132; drop this entry once the change arrives by sync
