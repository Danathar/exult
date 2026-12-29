# Scanner fix 701

- **Files:** `effects.cc`, `effects.h`
- **Reason:** Death Vortex kept a raw pointer to a target that can be deleted and played its sound at volume 0; a lightning effect removed mid-flash blocked all later lightning (#701).
- **Upstream status:** not reported
