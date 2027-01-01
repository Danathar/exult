// tests/e2e/run.sh may skip a tool's checks only when configure left the tool
// out. A tool that configure includes but that does not compile must fail the
// run. A stand-in make records each call and fails for one directory and
// target, so nothing is really built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = fileURLToPath(new URL('../../tests/e2e/run.sh', import.meta.url));
const CONDITIONALS = ['HAVE_PNG', 'HAVE_SDL', 'HAVE_SDL_IMAGE'];

const FAKE_MAKE = `#!/usr/bin/env bash
call="\${2#"$FAKE_BUILD"/} \${*: -1}"
printf '%s\\n' "$call" >> "$FAKE_LOG"
case $call in
    "$FAKE_FAIL"*) echo "stand-in compile error" >&2; exit 2 ;;
esac
`;

// Runs the script with a build directory that is already configured, without the
// conditionals in `missing`, and with make failing for calls that start with `fail`.
function runE2e({ missing = [], fail = 'none' }) {
    const dir = mkdtempSync(join(tmpdir(), 'exult-e2e-'));
    try {
        const bin = join(dir, 'bin');
        const build = join(dir, 'build');
        mkdirSync(bin);
        mkdirSync(build);
        for (const [name, body] of [['make', FAKE_MAKE], ['autoreconf', '#!/bin/sh\n']]) {
            writeFileSync(join(bin, name), body);
            chmodSync(join(bin, name), 0o755);
        }
        writeFileSync(join(build, 'Makefile'), '');
        writeFileSync(
            join(build, 'config.status'),
            CONDITIONALS.map((name) => `S["${name}_TRUE"]="${missing.includes(name) ? '#' : ''}"\n`).join(''),
        );
        const log = join(dir, 'calls');
        const result = spawnSync('bash', [RUNNER], {
            env: {
                PATH: `${bin}:${process.env.PATH}`,
                HOME: dir,
                TMPDIR: dir,
                BUILD_DIR: build,
                JOBS: '1',
                FAKE_BUILD: build,
                FAKE_LOG: log,
                FAKE_FAIL: fail,
            },
            encoding: 'utf8',
        });
        return { status: result.status, stderr: result.stderr, calls: readFileSync(log, 'utf8').trim().split('\n') };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

for (const [tool, fail] of [
    ['ipack', 'tools ipack'],
    ['the library ipack uses', 'shapes libshapes.la'],
    ['smooth', 'tools/smooth '],
    ['mockup', 'tools/mockup '],
]) {
    test(`a compile error in ${tool} stops the run`, () => {
        const { status, stderr, calls } = runE2e({ fail });
        assert.equal(status, 2, stderr);
        assert.ok(calls.at(-1).startsWith(fail), `the run went on after the error: ${calls.at(-1)}`);
        assert.doesNotMatch(stderr, /WARN/);
    });
}

for (const [library, missing, skipped, built] of [
    ['libpng', 'HAVE_PNG', /^tools ipack/, /^tools\/smooth /],
    ['SDL', 'HAVE_SDL', /^tools ipack/, /^tools\/smooth /],
    ['SDL3_image', 'HAVE_SDL_IMAGE', /^tools\/(smooth|mockup) /, /^tools ipack/],
]) {
    test(`without ${library} its tools are skipped with a warning`, () => {
        const { stderr, calls } = runE2e({ missing: [missing] });
        assert.match(stderr, /^WARN - configure found no /m);
        assert.ok(!calls.some((call) => skipped.test(call)), calls.join('\n'));
        assert.ok(calls.some((call) => built.test(call)), calls.join('\n'));
    });
}
