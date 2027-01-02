# Tests

Two entry points, both exit non-zero on failure. Neither needs Ultima VII game
data or a display.

## Unit tests: `tests/run-unit-tests.sh`

Builds `tests/unit/*.cc` together with a handful of SDL-free product sources
(`istring.cc`, `files/utils.cc`, `files/listfiles.cc`, `files/msgfile.cc`,
`files/crc.cc`, `files/sha1/sha1.cpp`) and the headers `rect.h`, `hash_utils.h`,
`files/databuf.h`, `files/endianio.h`, then runs them. It needs only a C++17
compiler; autotools is not involved. The build defines `_GLIBCXX_ASSERTIONS`,
so an out-of-range `std::string_view` or `std::vector` access aborts the run.
After the unit tests it builds `imagewin/tests/test_scalefx.cc` (the ScaleFX scaler
compared against the fixtures next to it) as a separate binary and runs it from the
repository root. The SDL-based GPU tests in `imagewin/tests/run_gpu_tests.sh` are not
run here.
`tests/tqueue/test_tqueue_mapedit.cc` is another separate binary: it compiles `tqueue.cc`
against stand-ins for `Cheat`, `Game_window`, `Main_actor` and SDL, and checks map edit mode
when an event handler removes a queued entry, and that the avatar runs once per call when
it is re-added already due while paused.
`tests/effects/test_effects.cc` is one more: the script copies the Death Vortex and lightning
functions out of `effects.cc` and compiles them against stand-ins, to check a target deleted
while followed, the looping sound and its stop, and lightning after a flash is cut short.
`tests/actions/test_actions.cc` does the same with the grouped actions of `actions.cc`, to
check that a finished action in a group does not run again and that a group may be deleted
by one of its own actions.
`tests/cheat/test_grabbed_actor.cc` does the same with the cheat screen's remembered
actor, to check that clearing the world and removing a monster forget it.
`tests/midi/test_midi_thread_init.cc` does the same with the start of a threaded MIDI
driver, to check that a device that does not open returns its error instead of hanging.
`tests/sleep/test_sleep.cc` does the same with the sleep schedule's turn in `schedule.cc`,
to check a bed that is taken or cannot be reached, and the Avatar with no bed at all.
`tests/view/test_area_view.cc` does the same with the state of a `UI_display_area` view left
on another map, to check that saving is refused only while it is up and that ending it goes
back to the avatar's map and position, including before a map save, a background save or a step of the moving barge.
`tests/view/test_display_area.cc` does the same with the intrinsic itself, to check that the
painted area, whatever its size, is centred on the tile asked for.

```sh
tests/run-unit-tests.sh                 # g++
CXX=clang++ tests/run-unit-tests.sh     # clang
COVERAGE=1 tests/run-unit-tests.sh      # add --coverage (used by the coverage gate)
SANITIZE=0 tests/run-unit-tests.sh      # plain pass only
```

The script runs the tests, the ScaleFX test included, twice: the plain build, then the
same tests built with AddressSanitizer and
UndefinedBehaviorSanitizer (`-fsanitize=address,undefined`,
`-fno-sanitize-recover=undefined`) in `<build dir>-asan`, so an out-of-bounds read or
use-after-free that the plain build survives by luck fails the run. So does a leak
(memory still allocated at exit that nothing points to); where the leak checker cannot
run, for example under a debugger, set `ASAN_OPTIONS=detect_leaks=0`. `COVERAGE=1` and `SANITIZE=0` skip the second pass; the
mutation check sets `SANITIZE=0` because it rebuilds once per mutant.

The build goes to `${TMPDIR:-/tmp}/exult-unit-tests` unless `BUILD_DIR` is set.
The harness is a small assert-based one in `tests/unit/harness.h` (`TEST(name)`,
`CHECK`, `CHECK_EQ`). To add a test, create `tests/unit/test_*.cc`; it is picked
up automatically. These tests are not wired into automake `make check`: the
configured build needs SDL3 and friends, which the unit tests deliberately avoid.

## End-to-end tests: `tests/e2e/run.sh`

Builds the command-line tools `ucc`, `expack` and `ucxt` (autoreconf + configure
with `--disable-exult --enable-compiler`, then only the needed targets), then:

- compiles a small usecode script with `ucc` and checks that a script with a
  syntax error is rejected; checks `#include` (the included code compiles, a file
  is included once, `-I` is searched, a missing file, an unquoted name and nesting
  past 21 files are rejected);
- packs files into a Flex archive with `expack -c`, lists it with `-l`,
  extracts it with `-x`, and compares the extracted bytes to the inputs;
- packs a manifest with `expack -i MANIFEST OUTDIR` and checks that the archive
  and header land in `OUTDIR` and nothing is written next to the manifest;
- runs `tests/e2e/tool-regressions.sh`: `expack -i` response files (CRLF, bad `:N` lines),
  `expack -l/-x` on a missing archive, `textpack -x` on entries without a NUL, `ipack`
  (blank script lines, over-long names, `-u` with tiled specs) on synthetic input, and
  `ucxt -nc` (disassembles `ucc` output to stdout and with `-o`; a missing usecode file,
  a missing data file and an unreadable data file each exit 1 with a message), and
  `smooth` and `mockup` on their sample images (malformed `smooth` config sections, CRLF
  line endings, a plugin without `init_plugin`; a `mockup` colour with no chunk number).
  `smooth` and `mockup` need SDL3_image, and `ipack` needs libpng and SDL; when `configure`
  does not find them those checks are skipped with a warning. A tool that `configure`
  includes but that does not compile fails the run.

```sh
tests/e2e/run.sh                          # configure, build, test
EXULT_BIN_DIR=/path/to/build tests/e2e/run.sh   # use prebuilt ucc/expack
```

Build dependencies (Debian 13): `g++ make autoconf automake libtool
autoconf-archive pkg-config bison flex zlib1g-dev libsdl3-dev
libsdl3-image-dev libpng-dev libogg-dev libvorbis-dev`. `autoreconf` writes
generated files into the source tree (they are gitignored).

## Out-of-tree build: `tests/out-of-tree-build.sh`

Copies the checkout, runs `autoreconf` in the copy, makes the copy read-only,
then configures with `--enable-data --enable-mods --enable-compiler` in a
separate directory and builds everything. Any rule that writes into the source
tree fails the build. It then checks that the generated Flex files, headers,
mod usecode and `gitinfo.h` are in the build tree, that `make install` finds
them, that `make` refuses to build while stale generated headers from an
in-tree build sit in the source tree (quoted includes would pick them up before
the build tree's copies), and that `make maintainer-clean` removes every file
the build created.

```sh
tests/out-of-tree-build.sh                # source copy with git metadata
WITH_GIT=0 tests/out-of-tree-build.sh     # source copy without .git, like a tarball
tests/out-of-tree-build.sh --disable-alsa # extra arguments go to configure
```

Run it as a normal user: root ignores the read-only permission bits, and the
script stops if the copy is still writable. Needs the same dependencies as the
end-to-end tests, plus `git`.

## Coverage floor

`.github/workflows/coverage-gate.yml` runs the unit tests with `COVERAGE=1` and
uses `gcovr` to measure line coverage over every product file the unit tests
compile or include (`source_filter` in `.coverage-thresholds.json` excludes
only `tests/`), failing below `line_coverage_floor`. A product file a new unit
test pulls in is counted without being listed anywhere. The check also fails
when coverage, rounded down, is above the floor: raise the floor in the same
change.

## Mutation check: `tests/mutate_changed.py`

Coverage says a line ran, not that a test would fail if it were wrong. This
script makes small edits, one at a time, to the lines a branch changes in
product files the unit tests compile or include (a comparison flipped, `&&`
swapped with `||`, an `if` forced true or false, a statement dropped, ...),
rebuilds and runs the unit tests after each, and fails when they still pass on
an edit that `tests/mutation-equivalents.txt` does not list. Changed files the
unit build never sees are skipped. Changed lines of the Claude Code hooks in
`.claude/hooks/*.mjs` get JavaScript edits (`===` flipped, a string dropped
from an array, an `if` forced, a `return block(...)` dropped) and run
`node --test '.claude/hooks/tests/*.test.mjs'` instead, then
`node --test 'scripts/tests/*.test.mjs'` unless the first already failed.
Changed lines of the repository's own `scripts/*.mjs` (outside
`scripts/tests/`) get the same edits and run only the script tests. Without
`node` hooks and scripts are skipped. It works on temporary copies and
never edits the checkout.

```sh
python3 -B tests/mutate_changed.py                       # compare HEAD with origin/master
python3 -B tests/mutate_changed.py --base master --list  # show the edits without running them
python3 -B -m unittest discover -s tests -p 'test_mutate_changed.py'   # the script's own tests
```

When it reports a survivor, add a unit test that fails on it; only if no test
should (the edit cannot change behaviour, or changes only a message) copy the
printed entry into `tests/mutation-equivalents.txt` with a reason. Each mutant
is a full unit-test rebuild (about 15 seconds), so `--jobs` copies run in
parallel and `--budget-minutes` stops starting new ones after a time limit.

## CI

`.github/workflows/ci.yml` (`CI`) runs `Unit tests (gcc)`, `Unit tests (clang)`,
`E2E (tools)` and `Out-of-tree build (read-only source)` in Debian 13 containers
on every pull request and push to `master`. The upstream `ci-linux.yml`
workflow still performs the full Linux build; the other platform builds are
switched off (see [AGENTS.md](../AGENTS.md)).
