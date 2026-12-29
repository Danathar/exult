# [scanner/fix-687](https://github.com/Danathar/exult/issues/687)

- **Files:** `party.cc`
- **Reason:** `Party_manager::move_followers` picked the row of the `followers` table by party ID although the table holds indices into `valid`, so companions could stop following when another one was unable to walk
- **Upstream status:** not reported
