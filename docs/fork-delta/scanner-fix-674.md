# scanner/fix-674

- **Files:** `tqueue.cc`
- **Reason:** `Time_queue::activate_mapedit` read a freed entry when a handler removed the next one (ported from upstream pull request 1145)
- **Upstream status:** reported `https://github.com/exult/exult/pull/1145`
