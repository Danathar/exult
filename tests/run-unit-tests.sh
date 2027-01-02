#!/usr/bin/env bash
# Build and run the Exult unit tests. Needs only a C++17 compiler: no SDL,
# no game data, no autotools run.
#
#   tests/run-unit-tests.sh              # build with $CXX (default g++) and run
#   CXX=clang++ tests/run-unit-tests.sh
#   COVERAGE=1 tests/run-unit-tests.sh   # add --coverage (used by coverage-gate.yml)
#   BUILD_DIR=/some/dir tests/run-unit-tests.sh   # default: ${TMPDIR:-/tmp}/exult-unit-tests
#   SANITIZE=0 tests/run-unit-tests.sh   # skip the AddressSanitizer pass (see below)
#
# Runs the tests twice: a plain build, then the same tests built with
# AddressSanitizer and UndefinedBehaviorSanitizer in "$BUILD_DIR-asan", so an
# out-of-bounds access or use-after-free that the plain build survives by luck
# fails the run. So does a leak: memory still allocated at exit that nothing
# points to. The second pass is skipped when SANITIZE=0 and for COVERAGE=1 runs
# (the coverage gate, which only measures lines). The mutation check
# (tests/mutate_changed.py) sets SANITIZE=0 because it
# rebuilds once per mutant.
#
# Exits non-zero if the build fails or any check fails.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
build="${BUILD_DIR:-${TMPDIR:-/tmp}/exult-unit-tests}"
cxx="${CXX:-g++}"

# _GLIBCXX_ASSERTIONS turns an out-of-range std::string_view / std::vector
# access into an abort instead of a silent out-of-bounds read, so a bounds bug
# fails the test even when the bytes it reads happen to give the right answer.
# -MMD writes a .d file per object, listing the headers it includes; the
# mutation check (tests/mutate_changed.py) reads them to know which files the
# unit build sees.
flags=(-DEXULT_DATADIR=\"/usr/share/exult\" -MMD -D_GLIBCXX_ASSERTIONS -std=c++17 -O0 -g -Wall -Wextra -Wno-unused-parameter -Werror=return-type)
coverage=()
if [ "${COVERAGE:-0}" = 1 ]; then
	coverage=(--coverage)
fi

includes=(-I"$root" -I"$root/headers" -I"$root/files" -I"$root/files/sha1" -I"$root/shapes" -I"$root/imagewin" -I"$root/objs" -I"$root/tests/unit")

# Product sources compiled into the test binary (all are free of SDL and game data).
sources=(
	"$root/istring.cc"
	"$root/files/utils.cc"
	"$root/files/listfiles.cc"
	"$root/files/msgfile.cc"
	"$root/files/crc.cc"
	"$root/files/sha1/sha1.cpp"
	"$root/conf/Configuration.cc"
	"$root/conf/XMLEntity.cc"
)

# Needed to load a shape file, and also free of SDL and game data. The tests use
# a small part of these, so they are built without --coverage: the coverage
# floor keeps measuring the sources above.
support_sources=(
	"$root/shapes/vgafile.cc"
	"$root/imagewin/imagebuf.cc"
	"$root/imagewin/ibuf8.cc"
	"$root/files/Flex.cc"
	"$root/files/Flat.cc"
	"$root/files/IFF.cc"
	"$root/files/Table.cc"
	"$root/files/U7file.cc"
	"$root/files/U7fileman.cc"
	"$root/files/U7obj.cc"
)
tests=("$root"/tests/unit/*.cc)

# build_and_run DIR [FLAG...]: build every source with the common flags plus FLAG...,
# then run the tests from DIR. --coverage applies to the product sources only.
build_and_run() {
	local dir=$1
	shift
	local extra=("$@")
	mkdir -p "$dir"
	# Stale coverage counters from a previous run would skew the measurement.
	rm -f "$dir"/*.gcda

	local objs=() src obj
	for src in "${sources[@]}" "${tests[@]}"; do
		obj="$dir/$(basename "$src").o"
		"$cxx" "${flags[@]}" ${extra[@]+"${extra[@]}"} ${coverage[@]+"${coverage[@]}"} "${includes[@]}" -c "$src" -o "$obj"
		objs+=("$obj")
	done
	for src in "${support_sources[@]}"; do
		obj="$dir/$(basename "$src").o"
		"$cxx" "${flags[@]}" ${extra[@]+"${extra[@]}"} "${includes[@]}" -c "$src" -o "$obj"
		objs+=("$obj")
	done

	"$cxx" "${flags[@]}" ${extra[@]+"${extra[@]}"} ${coverage[@]+"${coverage[@]}"} "${objs[@]}" -o "$dir/unit-tests"

	# Run from the build dir: some tests create temporary files in the CWD.
	(cd "$dir" && ./unit-tests)
}

build_and_run "$build"

# The ScaleFX scaler regression test has its own main() and opens its fixtures
# (imagewin/tests/*.txt) by repository-relative path, so it is a separate binary
# run from the repository root. It asserts, so NDEBUG must stay undefined. -MMD is
# left off so the mutation check's view of the unit build does not change.
scalefx_flags=()
for flag in "${flags[@]}"; do
	[ "$flag" = -MMD ] || scalefx_flags+=("$flag")
done

# run_scalefx DIR [FLAG...]: build the ScaleFX test into DIR with FLAG... and run it.
run_scalefx() {
	local dir=$1
	shift
	echo "== ScaleFX scaler regression test =="
	mkdir -p "$dir"
	"$cxx" "${scalefx_flags[@]}" "$@" "${includes[@]}" "$root/imagewin/tests/test_scalefx.cc" -o "$dir/test-scalefx"
	(cd "$root" && "$dir/test-scalefx")
}

run_scalefx "$build"

# The time queue test compiles tqueue.cc against stand-ins for the engine
# classes and SDL it uses (tests/tqueue). It is a separate binary for that, and
# without -MMD, so the mutation check does not take the engine headers it skips
# as covered by the unit build.
# run_tqueue DIR [FLAG...]: build the time queue test into DIR with FLAG... and run it.
run_tqueue() {
	local dir=$1
	shift
	echo "== Time queue map edit test =="
	mkdir -p "$dir"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$root/tests/tqueue/stubs" "${includes[@]}" "$root/tests/tqueue/test_tqueue_mapedit.cc" \
		-o "$dir/test-tqueue"
	"$dir/test-tqueue"
}

run_tqueue "$build"

# The effects test compiles the Death Vortex and lightning functions, copied out
# of effects.cc, against stand-ins for the engine classes they use
# (tests/effects): the whole file would need most of the engine.
# run_effects DIR [FLAG...]: build the effects test into DIR with FLAG... and run it.
run_effects() {
	local dir=$1
	shift
	echo "== Special effects test =="
	mkdir -p "$dir"
	# Each definition runs from its unindented first line to the next unindented '}'.
	awk '/^([^ \t\/].*)?(Homing_projectile|Lightning_effect)::/ && !/;/ {copy = 1} copy {print} copy && /^}/ {copy = 0}' \
		"$root/effects.cc" >"$dir/effects_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$dir" "${includes[@]}" "$root/tests/effects/test_effects.cc" -o "$dir/test-effects"
	"$dir/test-effects"
}

run_effects "$build"

# The action test does the same for the grouped actions of actions.cc
# (tests/actions).
# run_actions DIR [FLAG...]: build the action test into DIR with FLAG... and run it.
run_actions() {
	local dir=$1
	shift
	echo "== Grouped actions test =="
	mkdir -p "$dir"
	awk '/^([^ \t\/].*)?(Actor_action::handle_event_safely|(Group|Sequence|Object_animate|Play_sfx)_actor_action::)/ && !/;/ {copy = 1} copy {print} copy && (/^}/ || /^\t.*\{\}$/) {copy = 0}' \
		"$root/actions.cc" >"$dir/actions_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$dir" "${includes[@]}" "$root/tests/actions/test_actions.cc" -o "$dir/test-actions"
	"$dir/test-actions"
}

run_actions "$build"

# The grabbed actor test does the same for the cheat screen's remembered actor
# and the places that must forget it (tests/cheat).
# run_grabbed DIR [FLAG...]: build the grabbed actor test into DIR with FLAG... and run it.
run_grabbed() {
	local dir=$1
	shift
	echo "== Cheat screen grabbed actor test =="
	mkdir -p "$dir"
	# The member and its two methods, from inside class CheatScreen.
	awk '/^\tActor\* +grabbed = nullptr;/ {print} /^\tvoid (Set|ClearThis)GrabbedActor\(/ {copy = 1} copy {print} copy && /^\t}/ {copy = 0}' \
		"$root/cheat_screen.h" >"$dir/cheat_screen_under_test.inc"
	awk '/^void (Cheat::(set_grabbed|clear_this_grabbed|clear_grabbed)_actor|Game_window::clear_world|Npc_actor::remove_this)\(/ {copy = 1} copy {print} copy && /^}/ {copy = 0}' \
		"$root/cheat.cc" "$root/gamewin.cc" "$root/actors.cc" >"$dir/grabbed_actor_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$dir" "${includes[@]}" "$root/tests/cheat/test_grabbed_actor.cc" -o "$dir/test-grabbed"
	"$dir/test-grabbed"
}

run_grabbed "$build"

# The MIDI thread test does the same for the start of a threaded MIDI driver
# (tests/midi).
# run_midi DIR [FLAG...]: build the MIDI thread test into DIR with FLAG... and run it.
run_midi() {
	local dir=$1
	shift
	echo "== MIDI thread start test =="
	mkdir -p "$dir"
	awk '/^(int|void|sint32) +LowLevelMidiDriver::(peekComMessageType|sendComMessage|initThreadedSynth|threadMain_Static|threadMain)\(/ {copy = 1} copy {print} copy && /^}/ {copy = 0}' \
		"$root/audio/midi_drivers/LowLevelMidiDriver.cpp" >"$dir/midi_thread_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -pthread -I"$dir" "${includes[@]}" "$root/tests/midi/test_midi_thread_init.cc" -o "$dir/test-midi"
	"$dir/test-midi"
}

run_midi "$build"

# The sleep test does the same for the sleep schedule's turn in schedule.cc
# (tests/sleep).
# run_sleep DIR [FLAG...]: build the sleep test into DIR with FLAG... and run it.
run_sleep() {
	local dir=$1
	shift
	echo "== Sleep schedule test =="
	mkdir -p "$dir"
	awk '/^void Sleep_schedule::now_what\(/ {copy = 1} copy {print} copy && /^}/ {copy = 0}' \
		"$root/schedule.cc" >"$dir/sleep_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$dir" "${includes[@]}" "$root/tests/sleep/test_sleep.cc" -o "$dir/test-sleep"
	"$dir/test-sleep"
}

run_sleep "$build"

# The area view tests do the same for the state of a UI_display_area view left
# on another map, and for where the intrinsic paints (tests/view).
# run_area_view DIR [FLAG...]: build the area view tests into DIR with FLAG... and run them.
run_area_view() {
	local dir=$1
	shift
	echo "== Area view test =="
	mkdir -p "$dir"
	# The member and can_save(), from inside class Game_window.
	awk '/^\tbool +area_view_other_map =/ {print} /^\tbool can_save\(/ {copy = 1} copy {print} copy && /^\t}/ {copy = 0}' \
		"$root/gamewin.h" >"$dir/area_view_members_under_test.inc"
	awk '/^(void|bool) (Game_window::((begin|end)_area_view|write_map|lose_focus)|Barge_object::step)\(/ {copy = 1} copy {print} copy && /^}/ {copy = 0}' \
		"$root/gamewin.cc" "$root/objs/barge.cc" >"$dir/area_view_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$dir" "${includes[@]}" "$root/tests/view/test_area_view.cc" -o "$dir/test-area-view"
	"$dir/test-area-view"
	awk '/^USECODE_INTRINSIC\(display_area\)/ {copy = 1} copy {print} copy && /^}/ {copy = 0}' \
		"$root/usecode/intrinsics.cc" >"$dir/display_area_under_test.inc"
	"$cxx" "${scalefx_flags[@]}" "$@" -I"$dir" "${includes[@]}" "$root/tests/view/test_display_area.cc" -o "$dir/test-display-area"
	"$dir/test-display-area"
}

run_area_view "$build"

if [ "${SANITIZE:-1}" != 0 ] && [ "${COVERAGE:-0}" != 1 ]; then
	echo "== Second pass: AddressSanitizer and UndefinedBehaviorSanitizer =="
	# Leak checking stays at the compiler's default, which is on for Linux; naming
	# it here would abort the run where it is not supported. abort_on_error and
	# halt_on_error make the first report fail the run.
	export ASAN_OPTIONS="abort_on_error=1${ASAN_OPTIONS:+:$ASAN_OPTIONS}"
	export UBSAN_OPTIONS="halt_on_error=1:print_stacktrace=1${UBSAN_OPTIONS:+:$UBSAN_OPTIONS}"
	sanitize_flags=(-fsanitize=address,undefined -fno-omit-frame-pointer -fno-sanitize-recover=undefined)
	build_and_run "$build-asan" "${sanitize_flags[@]}"
	run_scalefx "$build-asan" "${sanitize_flags[@]}"
	run_tqueue "$build-asan" "${sanitize_flags[@]}"
	run_effects "$build-asan" "${sanitize_flags[@]}"
	run_actions "$build-asan" "${sanitize_flags[@]}"
	run_grabbed "$build-asan" "${sanitize_flags[@]}"
	run_midi "$build-asan" "${sanitize_flags[@]}"
	run_sleep "$build-asan" "${sanitize_flags[@]}"
	run_area_view "$build-asan" "${sanitize_flags[@]}"
fi
