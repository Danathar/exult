// The Coverage gate fails when line coverage is below the floor, and also when
// the floor has fallen behind it. This runs the "Enforce floor" step of the
// workflow with a stand-in gcovr, so nothing is compiled or measured.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

// The shell script of the "Enforce floor" step, without its YAML indentation.
function enforceFloorScript() {
    const lines = read('.github/workflows/coverage-gate.yml').split(/\r?\n/);
    const step = lines.findIndex((line) => line.trim() === '- name: Enforce floor');
    assert.notEqual(step, -1, 'no "Enforce floor" step');
    const run = lines.findIndex((line, i) => i > step && line.trim() === 'run: |');
    assert.notEqual(run, -1, 'the "Enforce floor" step has no run block');
    const indent = lines[run].indexOf('run:') + 2;
    const body = [];
    for (const line of lines.slice(run + 1)) {
        if (line.trim() !== '' && line.search(/\S/) < indent) break;
        body.push(line.slice(indent));
    }
    return body.join('\n');
}

// Writes the summary where --json-summary asks and, like gcovr, exits 2 when
// the percentage is below --fail-under-line.
const FAKE_GCOVR = `#!/usr/bin/env bash
out= min=0
while [ $# -gt 0 ]; do
    case $1 in
        --json-summary) out=$2; shift ;;
        --fail-under-line) min=$2; shift ;;
    esac
    shift
done
if [ -n "$out" ]; then printf '{"line_percent": %s}\\n' "$FAKE_PERCENT" > "$out"; fi
jq -en --argjson p "$FAKE_PERCENT" --argjson m "$min" '$p >= $m' > /dev/null || exit 2
`;

function enforce(floor, percent) {
    const dir = mkdtempSync(join(tmpdir(), 'exult-coverage-gate-'));
    try {
        const gcovr = join(dir, 'gcovr');
        writeFileSync(gcovr, FAKE_GCOVR);
        chmodSync(gcovr, 0o755);
        writeFileSync(join(dir, '.coverage-thresholds.json'), JSON.stringify({ line_coverage_floor: floor, source_filter: '/' }));
        const env = {
            PATH: `${dir}${delimiter}${process.env.PATH}`,
            BUILD_DIR: dir,
            GITHUB_WORKSPACE: dir,
            FAKE_PERCENT: String(percent),
        };
        // The options the workflow's "shell: bash" runs a step with.
        return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', enforceFloorScript()], {
            cwd: dir,
            env,
            encoding: 'utf8',
        });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('coverage below the floor fails', () => {
    assert.notEqual(enforce(88, 87.9).status, 0);
});

test('coverage within the same whole percent as the floor passes', () => {
    for (const percent of [88.0, 88.9]) {
        const result = enforce(88, percent);
        assert.equal(result.status, 0, result.stdout + result.stderr);
    }
});

test('a floor that has fallen behind fails and names the number to set', () => {
    const result = enforce(86, 88.0);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /::error file=\.coverage-thresholds\.json::.* to 88 in this PR\./);
});

test('the recorded measurement matches the floor', () => {
    const thresholds = JSON.parse(read('.coverage-thresholds.json'));
    assert.equal(thresholds.measured_line_coverage, thresholds.line_coverage_floor);
});
