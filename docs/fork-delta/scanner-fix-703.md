# scanner/fix-703

- **Files:** `tqueue.cc`
- **Reason:** `Time_queue::activate_always` read a freed entry when a handler removed the next one, for example an explosion that kills an actor while a conversation waits for it to finish
- **Upstream status:** not reported
