#!/usr/bin/env bash
# End-to-end check of Exult's command-line tools, using only data created here
# (no Ultima VII game data is needed or used):
#
#   1. ucc compiles a small usecode script; a script with a syntax error must be
#      rejected (non-zero exit, no output file). Regression inputs that used to
#      crash ucc or exit 0 must fail cleanly or compile. #include pulls in
#      another file once, searches -I, and fails cleanly when the file is
#      missing, the name is unquoted or nesting passes 21 files.
#   2. expack builds a Flex archive from known files, lists it, extracts it, and
#      the extracted bytes must equal the inputs. A truncated archive must not
#      round-trip.
#   3. tests/e2e/tool-regressions.sh checks expack -i response files, textpack -x
#      and ipack (blank lines, long names, tiled updates) on synthetic input,
#      that ucxt disassembles ucc's output and fails cleanly on missing input, and
#      that smooth and mockup reject malformed config and mapping input.
#
# Usage:
#   tests/e2e/run.sh                      # configure + build ucc and expack, then test
#   EXULT_BIN_DIR=/path tests/e2e/run.sh  # use prebuilt ucc/expack found in that dir
#                                         # (or in its tools/ and tools/compiler/)
#
# Environment: JOBS (make -j, default nproc), BUILD_DIR (default ${TMPDIR:-/tmp}/exult-e2e-build, outside the
# source tree; note autoreconf still writes ignored files into it). Needs the Exult build dependencies (see tests/README.md).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
jobs="${JOBS:-$(nproc)}"

find_tool() { # name dir...
	local name=$1 dir
	shift
	for dir in "$@"; do
		if [ -x "$dir/$name" ]; then
			echo "$dir/$name"
			return 0
		fi
	done
	return 1
}

if [ -n "${EXULT_BIN_DIR:-}" ]; then
	d="$EXULT_BIN_DIR"
	ucc="$(find_tool ucc "$d" "$d/tools/compiler")" || { echo "ucc not found under $d" >&2; exit 2; }
	expack="$(find_tool expack "$d" "$d/tools")" || { echo "expack not found under $d" >&2; exit 2; }
	textpack="$(find_tool textpack "$d" "$d/tools")" || textpack=""
	ipack="$(find_tool ipack "$d" "$d/tools")" || ipack=""
	ucxt="$(find_tool ucxt "$d" "$d/tools/ucxt/src")" || ucxt=""
	ucxt_gen="$d/tools/ucxt/data"
	rip="$(find_tool rip "$d" "$d/tools")" || rip=""
	shp2pcx="$(find_tool shp2pcx "$d" "$d/tools")" || shp2pcx=""
	smooth="$(find_tool smooth "$d" "$d/tools/smooth")" || smooth=""
	mockup="$(find_tool mockup "$d" "$d/tools/mockup")" || mockup=""
else
	build="${BUILD_DIR:-${TMPDIR:-/tmp}/exult-e2e-build}"
	mkdir -p "$build"
	if [ ! -x "$root/configure" ]; then
		(cd "$root" && autoreconf -i)
	fi
	if [ ! -f "$build/Makefile" ]; then
		# Only the tools are needed: no game binary, audio or data files. Zip support
		# stays on because ucxt links the game manager, which needs it to compile.
		(cd "$build" && "$root/configure" --disable-exult --enable-compiler \
			--disable-fluidsynth --disable-alsa --disable-timidity-midi --disable-mt32emu \
			--disable-data)
	fi
	make -C "$build/files" -j"$jobs" libu7file.la
	make -C "$build/usecode" -j"$jobs" libusecode.la
	make -C "$build/tools" -j"$jobs" expack textpack rip shp2pcx
	make -C "$build/tools/compiler" -j"$jobs" ucc
	make -C "$build/conf" -j"$jobs" libconf.la
	make -C "$build/gamemgr" -j"$jobs" libgamemgr.la
	make -C "$build/files/zip" -j"$jobs" libminizip.la
	make -C "$build/tools/ucxt" -j"$jobs" head2data
	make -C "$build/tools/ucxt/src" -j"$jobs" ucxt
	make -C "$build/tools/ucxt/data" u7bgintrinsics.data
	ucc="$build/tools/compiler/ucc"
	expack="$build/tools/expack"
	textpack="$build/tools/textpack"
	rip="$build/tools/rip"
	shp2pcx="$build/tools/shp2pcx"
	ucxt="$build/tools/ucxt/src/ucxt"
	ucxt_gen="$build/tools/ucxt/data"
	# ipack needs libpng and SDL, smooth and mockup need SDL3_image. configure
	# leaves a tool out when its library is missing, and only then are its checks
	# skipped: a tool that configure includes but that does not compile fails here.
	configured() { # automake conditional
		grep -qxF "S[\"$1_TRUE\"]=\"\"" "$build/config.status"
	}
	ipack=""
	if configured HAVE_PNG && configured HAVE_SDL; then
		make -C "$build/shapes" -j"$jobs" libshapes.la
		make -C "$build/imagewin" -j"$jobs" libimagewin.la
		make -C "$build/tools" -j"$jobs" ipack
		ipack="$build/tools/ipack"
	else
		echo "WARN - configure found no libpng or SDL; skipping the ipack checks" >&2
	fi
	smooth=""
	mockup=""
	if configured HAVE_SDL_IMAGE; then
		make -C "$build/tools/smooth" -j"$jobs"
		smooth="$build/tools/smooth/smooth"
		make -C "$build/tools/mockup" -j"$jobs"
		mockup="$build/tools/mockup/mockup"
	else
		echo "WARN - configure found no SDL3_image; skipping the smooth and mockup checks" >&2
	fi
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1" >&2; fail=1; }

# ucxt reads two data files from the source tree and three intrinsics tables that
# head2data generates in the build tree; gather them in one directory for -nc.
ucxt_data=""
if [ -n "$ucxt" ]; then
	ucxt_data="$work/ucxt-data"
	mkdir "$ucxt_data"
	if ! cp "$root/tools/ucxt/data/u7misc.data" "$root/tools/ucxt/data/u7opcodes.data" \
		"$ucxt_gen/u7bgintrinsics.data" "$ucxt_gen/u7siintrinsics.data" "$ucxt_gen/u7sibetaintrinsics.data" \
		"$ucxt_data/"; then
		echo "WARN - ucxt data files not found; skipping the ucxt checks" >&2
		ucxt_data=""
	fi
fi

# --- ucc ---------------------------------------------------------------
cat > "$work/good.uc" <<'UC'
#game "blackgate"
#autonumber 0xC00

var adder (var a, var b)
{
	return a + b;
}
UC
if (cd "$work" && "$ucc" -o good.uco good.uc >ucc-good.log 2>&1) && [ -s "$work/good.uco" ]; then
	ok "ucc compiles a valid usecode script"
else
	bad "ucc failed on a valid script"; cat "$work/ucc-good.log" >&2 || true
fi

cat > "$work/broken.uc" <<'UC'
#game "blackgate"
#autonumber 0xC00

var broken (var a
{
	return a +;
}
UC
if (cd "$work" && "$ucc" -o broken.uco broken.uc >ucc-bad.log 2>&1); then
	bad "ucc accepted a script with a syntax error"
elif [ -e "$work/broken.uco" ] && [ -s "$work/broken.uco" ]; then
	bad "ucc wrote output for a script with a syntax error"
else
	ok "ucc rejects a script with a syntax error"
fi

# ucc_rejects NAME DESC: $work/NAME.uc must fail cleanly: a non-zero exit below 128 (not a
# signal), no output file and no sanitizer report.
ucc_rejects() {
	local name=$1 desc=$2 rc=0
	(cd "$work" && "$ucc" -o "$name.uco" "$name.uc" >"ucc-$name.log" 2>&1) || rc=$?
	if [ "$rc" -eq 0 ]; then
		bad "ucc accepted $desc"
	elif [ "$rc" -ge 128 ]; then
		bad "ucc crashed (exit $rc) on $desc"; cat "$work/ucc-$name.log" >&2 || true
	elif grep -Eq 'AddressSanitizer|runtime error' "$work/ucc-$name.log"; then
		bad "ucc hit a sanitizer error on $desc"; cat "$work/ucc-$name.log" >&2 || true
	elif [ -s "$work/$name.uco" ]; then
		bad "ucc wrote output for $desc"
	else
		ok "ucc rejects $desc cleanly"
	fi
}

# ucc_accepts NAME DESC: $work/NAME.uc must compile (exit 0, output written) with no sanitizer report.
ucc_accepts() {
	local name=$1 desc=$2 rc=0
	(cd "$work" && "$ucc" -o "$name.uco" "$name.uc" >"ucc-$name.log" 2>&1) || rc=$?
	if [ "$rc" -ne 0 ] || [ ! -s "$work/$name.uco" ]; then
		bad "ucc failed (exit $rc) on $desc"; cat "$work/ucc-$name.log" >&2 || true
	elif grep -Eq 'AddressSanitizer|runtime error' "$work/ucc-$name.log"; then
		bad "ucc hit a sanitizer error on $desc"; cat "$work/ucc-$name.log" >&2 || true
	else
		ok "ucc compiles $desc"
	fi
}

# Exactly 256 errors: the exit status must not wrap around to 0.
{
	printf 'void f() {'
	for i in $(seq 0 255); do printf ' x%d = 1;' "$i"; done
	printf ' }\n'
} > "$work/errs256.uc"
ucc_rejects errs256 "a script with exactly 256 errors"

printf 'void f() { var a = 1; var a = 2; }\n' > "$work/redecl.uc"
ucc_rejects redecl "a redeclared local variable with an initializer"

printf 'struct S { var x; }\nvoid f() { struct<S> a; struct<S> a = [1]; }\n' > "$work/redecl_struct.uc"
ucc_rejects redecl_struct "a redeclared struct variable with an initializer"

printf 'struct S { var a; struct<Missing>; }\n' > "$work/struct_missing.uc"
ucc_rejects struct_missing "an undefined struct merged into a struct"

printf 'struct S { var a; struct<Missing> b; }\n' > "$work/struct_missing_named.uc"
ucc_rejects struct_missing_named "an undefined named struct member"

printf 'extern void bar(var a);\nextern void bar(class<Missing> a);\n' > "$work/redecl_class_param.uc"
ucc_rejects redecl_class_param "a function redeclared with an undefined class parameter"

printf 'enum e { a = &foo }\n' > "$work/addressof_enum.uc"
ucc_rejects addressof_enum "'&' of an undeclared function in an enum"

cat > "$work/addressof_const.uc" <<'UC'
#game "blackgate"
#autonumber 0xC00

var foo (var a)
{
	return a;
}

const int FOO_ID = &foo;
UC
ucc_accepts addressof_const "'&function' in a file-scope const"

# Constant folding wraps around at 32 bits (only a UBSan build can see the old undefined behaviour).
cat > "$work/fold_wrap.uc" <<'UC'
#game "blackgate"
#autonumber 0xC00

const int a = -2147483648;
const int b = 2147483647 + 1;
const int c = 0 - (-2147483647 - 1);

var wrap ()
{
	return 2147483647 + 1;
}
UC
ucc_accepts fold_wrap "constant expressions that overflow 32 bits"

# INT32_MIN / -1 and INT32_MIN % -1 are reported as overflow errors (upstream exult#1059).
printf 'const int d = (-2147483647 - 1) / -1;\n' > "$work/fold_div_overflow.uc"
ucc_rejects fold_div_overflow "a constant division that overflows 32 bits"

printf 'const int m = (-2147483647 - 1) %% -1;\n' > "$work/fold_mod_overflow.uc"
ucc_rejects fold_mod_overflow "a constant remainder that overflows 32 bits"

# #include: the included file's code is compiled, a file is included once, -I is
# searched, and a missing file, an unquoted name or nesting past 21 files fail cleanly.
mkdir "$work/incdir"
printf 'var helper (var a)\n{\n\treturn a;\n}\n' > "$work/inc_lib.uc"
printf '#game "blackgate"\n#autonumber 0xC00\n#include "inc_lib.uc"\n\nvar use_helper ()\n{\n\treturn helper(1);\n}\n' > "$work/inc_use.uc"
ucc_accepts inc_use "a script that calls a function from an #include file"

printf '#game "blackgate"\n#autonumber 0xC00\n#include "inc_lib.uc"\n#include "inc_lib.uc"\n\nvar use_helper ()\n{\n\treturn helper(1);\n}\n' > "$work/inc_twice.uc"
ucc_accepts inc_twice "a script that includes the same file twice"

printf 'var dir_helper (var a)\n{\n\treturn a;\n}\n' > "$work/incdir/inc_dirlib.uc"
printf '#game "blackgate"\n#autonumber 0xC00\n#include "inc_dirlib.uc"\n\nvar use_dir_helper ()\n{\n\treturn dir_helper(1);\n}\n' > "$work/inc_dir.uc"
rc=0
(cd "$work" && "$ucc" -I incdir -o inc_dir.uco inc_dir.uc >ucc-inc_dir.log 2>&1) || rc=$?
if [ "$rc" -eq 0 ] && [ -s "$work/inc_dir.uco" ]; then
	ok "ucc finds an #include file through -I"
else
	bad "ucc failed (exit $rc) on an #include file found only through -I"; cat "$work/ucc-inc_dir.log" >&2 || true
fi

printf '#game "blackgate"\n#include "inc_missing.uc"\n' > "$work/inc_nofile.uc"
ucc_rejects inc_nofile "an #include of a file that does not exist"
if grep -q "cannot open include file 'inc_missing.uc'" "$work/ucc-inc_nofile.log"; then
	ok "ucc names the missing #include file"
else
	bad "ucc did not name the missing #include file"; cat "$work/ucc-inc_nofile.log" >&2 || true
fi

printf '#game "blackgate"\n#include inc_lib.uc\n' > "$work/inc_unquoted.uc"
ucc_rejects inc_unquoted "an #include without a quoted filename"

# inc_chainN.uc includes inc_chain(N+1).uc; the last one defines chain_end.
# Starting at 1 nests 21 files deep (the limit), starting at 0 nests 22.
for i in $(seq 0 20); do
	printf '#include "inc_chain%d.uc"\n' "$((i + 1))" > "$work/inc_chain$i.uc"
done
printf 'var chain_end (var a)\n{\n\treturn a;\n}\n' > "$work/inc_chain21.uc"
printf '#game "blackgate"\n#autonumber 0xC00\n#include "inc_chain1.uc"\n' > "$work/inc_deep21.uc"
ucc_accepts inc_deep21 "#include nested 21 files deep"
printf '#game "blackgate"\n#autonumber 0xC00\n#include "inc_chain0.uc"\n' > "$work/inc_deep22.uc"
ucc_rejects inc_deep22 "#include nested 22 files deep"
if grep -q "include nesting exceeds the limit of 21 files" "$work/ucc-inc_deep22.log"; then
	ok "ucc reports the #include nesting limit"
else
	bad "ucc did not report the #include nesting limit"; cat "$work/ucc-inc_deep22.log" >&2 || true
fi

# --- expack ------------------------------------------------------------
mkdir "$work/in" "$work/out"
printf 'first file\n' > "$work/in/a.bin"
head -c 4096 /dev/zero | tr '\0' 'Z' > "$work/in/b.bin"
printf '\x00\x01\x02\xff\xfe\xfd binary \x00 tail' > "$work/in/c.bin"

if (cd "$work" && "$expack" -c test.flx in/a.bin in/b.bin in/c.bin >pack.log 2>&1); then
	ok "expack -c creates a Flex archive"
else
	bad "expack -c failed"; cat "$work/pack.log" >&2
fi

if (cd "$work" && "$expack" -l test.flx >list.log 2>&1); then
	ok "expack -l lists the archive"
else
	bad "expack -l failed"; cat "$work/list.log" >&2
fi
if grep -Eq '^Size: 3$' "$work/list.log" && grep -Eq '^1[[:space:]]+4096$' "$work/list.log"; then
	ok "expack -l reports 3 entries and the 4096-byte length"
else
	bad "expack -l output does not show 3 entries / 4096 bytes"; cat "$work/list.log" >&2
fi

if (cd "$work/out" && "$expack" -x ../test.flx >../extract.log 2>&1); then
	ok "expack -x extracts the archive"
else
	bad "expack -x failed"; cat "$work/extract.log" >&2
fi

# Entries are extracted as 00000.u7o ...; compare against the inputs byte for byte.
i=0
for src in a b c; do
	out="$(printf '%s/%05d.u7o' "$work/out" "$i")"
	if [ -f "$out" ] && cmp -s "$out" "$work/in/$src.bin"; then
		ok "extracted entry $i equals $src.bin"
	else
		bad "extracted entry $i ($out) differs from $src.bin"
	fi
	i=$((i + 1))
done

# Negative control: a truncated archive must not reproduce the originals.
head -c 100 "$work/test.flx" > "$work/trunc.flx"
mkdir "$work/out2"
(cd "$work/out2" && "$expack" -x ../trunc.flx >/dev/null 2>&1) || true
if [ -f "$work/out2/00001.u7o" ] && cmp -s "$work/out2/00001.u7o" "$work/in/b.bin"; then
	bad "truncated archive still round-tripped (comparison is not discriminating)"
else
	ok "truncated archive does not reproduce entry 1"
fi

# expack -i MANIFEST OUTDIR: the manifest and one input sit in a read-only
# "source" dir, another input exists only in OUTDIR (as a generated file does
# in a build tree). The archive and header must land in OUTDIR, nothing may be
# written next to the manifest, and both inputs must be packed.
mkdir -p "$work/msrc/sub" "$work/mbuild/sub" "$work/mout"
cp "$work/in/a.bin" "$work/msrc/sub/a.bin"
cp "$work/in/b.bin" "$work/mbuild/sub/gen.bin"
printf '../pack.flx\na.bin\ngen.bin\n' > "$work/msrc/sub/list.in"
chmod a-w "$work/msrc/sub"
if (cd "$work" && "$expack" -i msrc/sub/list.in mbuild/sub >manifest.log 2>&1) \
	&& [ -s "$work/mbuild/pack.flx" ] && [ -s "$work/mbuild/pack_flx.h" ]; then
	ok "expack -i MANIFEST OUTDIR writes the archive and header under OUTDIR"
else
	bad "expack -i MANIFEST OUTDIR did not write mbuild/pack.flx and mbuild/pack_flx.h"; cat "$work/manifest.log" >&2
fi
if [ "$(ls "$work/msrc/sub")" = "$(printf 'a.bin\nlist.in')" ] && [ ! -e "$work/msrc/pack.flx" ]; then
	ok "expack -i MANIFEST OUTDIR writes nothing next to the manifest"
else
	bad "expack -i MANIFEST OUTDIR wrote into the manifest's directory"
fi
chmod u+w "$work/msrc/sub"
(cd "$work/mout" && "$expack" -x ../mbuild/pack.flx >/dev/null 2>&1) || true
if cmp -s "$work/mout/00000.u7o" "$work/in/a.bin" && cmp -s "$work/mout/00001.u7o" "$work/in/b.bin"; then
	ok "expack -i MANIFEST OUTDIR packs inputs from next to the manifest and from OUTDIR"
else
	bad "expack -i MANIFEST OUTDIR packed the wrong inputs"
fi
if grep -Eq '^#define[[:space:]]+PACK_FLX_GEN_BIN[[:space:]]+1$' "$work/mbuild/pack_flx.h" 2>/dev/null; then
	ok "expack -i MANIFEST OUTDIR names the OUTDIR input in the header"
else
	bad "expack -i MANIFEST OUTDIR header lacks the OUTDIR input"
fi

# --- regressions in expack -i, textpack, ipack and ucxt -----------------------
if EXULT_EXPACK="$expack" EXULT_TEXTPACK="$textpack" EXULT_IPACK="$ipack" \
	EXULT_RIP="$rip" EXULT_SHP2PCX="$shp2pcx" EXULT_SMOOTH="$smooth" EXULT_MOCKUP="$mockup" \
	EXULT_UCXT="$ucxt" EXULT_UCXT_DATA="$ucxt_data" EXULT_UCC="$ucc" "$root/tests/e2e/tool-regressions.sh"; then
	ok "tool regression checks"
else
	bad "tool regression checks"
fi

if [ "$fail" -ne 0 ]; then
	echo "e2e: FAILED" >&2
	exit 1
fi
echo "e2e: all checks passed"
