// tests/run-unit-tests.sh must build and run the ScaleFX test in the sanitizer
// pass as well as in the plain one. A stand-in compiler records each command and
// "links" a program that records that it ran, so nothing is really compiled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const RUNNER = join(ROOT, 'tests/run-unit-tests.sh');
const SANITIZE_FLAGS = ['-fsanitize=address,undefined', '-fno-omit-frame-pointer', '-fno-sanitize-recover=undefined'];

const FAKE_CXX = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG/compiles"
out= link=1
while [ $# -gt 0 ]; do
    case $1 in
        -c) link=0 ;;
        -o) out=$2; shift ;;
    esac
    shift
done
if [ "$link" = 1 ]; then
    cat > "$out" <<'PROGRAM'
#!/usr/bin/env bash
printf '%s|%s|%s|%s\\n' "$0" "$(pwd -P)" "\${ASAN_OPTIONS-}" "\${UBSAN_OPTIONS-}" >> "$FAKE_LOG/runs"
PROGRAM
    chmod +x "$out"
else
    : > "$out"
fi
`;

// Runs the runner with the stand-in compiler and returns the ScaleFX compile
// commands and the ScaleFX program runs, in order.
function runRunner(extraEnv) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'exult-runner-')));
    try {
        const cxx = join(dir, 'cxx');
        writeFileSync(cxx, FAKE_CXX);
        chmodSync(cxx, 0o755);
        const build = join(dir, 'build');
        const env = { PATH: process.env.PATH, HOME: dir, CXX: cxx, BUILD_DIR: build, FAKE_LOG: dir, ...extraEnv };
        const result = spawnSync('bash', [RUNNER], { env, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        const lines = (name) => readFileSync(join(dir, name), 'utf8').trim().split('\n');
        return {
            build,
            compiles: lines('compiles')
                .filter((line) => line.includes('imagewin/tests/test_scalefx.cc'))
                .map((line) => line.split(' ')),
            runs: lines('runs')
                .map((line) => line.split('|'))
                .filter(([program]) => program.endsWith('/test-scalefx')),
        };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('the ScaleFX test is built and run plain and with the sanitizers', () => {
    const { build, compiles, runs } = runRunner({});
    assert.equal(compiles.length, 2);
    const [plain, sanitized] = compiles;
    for (const flag of SANITIZE_FLAGS) {
        assert.ok(!plain.includes(flag), `plain build has ${flag}`);
        assert.ok(sanitized.includes(flag), `sanitizer build lacks ${flag}`);
    }
    assert.deepEqual(
        runs.map(([program, cwd]) => [program, cwd]),
        [
            [`${build}/test-scalefx`, ROOT],
            [`${build}-asan/test-scalefx`, ROOT],
        ],
    );
    const [, , asan, ubsan] = runs[1];
    assert.match(asan, /abort_on_error=1/);
    assert.doesNotMatch(asan, /detect_leaks=0/, 'the sanitizer pass must also report leaks');
    assert.match(ubsan, /halt_on_error=1/);
});

for (const [name, env] of [
    ['SANITIZE=0', { SANITIZE: '0' }],
    ['COVERAGE=1', { COVERAGE: '1' }],
]) {
    test(`${name} runs the ScaleFX test once, without the sanitizers`, () => {
        const { build, compiles, runs } = runRunner(env);
        assert.equal(compiles.length, 1);
        for (const flag of SANITIZE_FLAGS) {
            assert.ok(!compiles[0].includes(flag), `build has ${flag}`);
        }
        assert.deepEqual(
            runs.map(([program]) => program),
            [`${build}/test-scalefx`],
        );
    });
}
