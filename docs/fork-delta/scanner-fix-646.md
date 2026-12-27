# scanner/fix-646

- **Files:** `readnpcs.cc`, `headers/schedule_table.h`, `Makefile.am`, `ios/Exult.xcodeproj/project.pbxproj`
- **Reason:** Check the NPC number and offsets against the `schedule.dat` table; reverting the schedule of an NPC the file does not cover could crash the game (#646).
- **Upstream status:** not reported
