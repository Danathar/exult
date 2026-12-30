// ci-linux and CodeQL are slow builds of the game. Their path lists skip the
// fork's agent and repository tooling, which neither of them reads. An upstream
// sync that takes upstream's copy of one of these files would drop those lines
// without a conflict; this fails when it does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from '../check-policies.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// The `paths` list of one event under `on:`.
function pathList(text, event) {
    const block = text.split(new RegExp(`^  ${event}:\\n`, 'm'))[1]?.split(/^(?! {4})(?=.*\S)/m)[0] ?? '';
    const list = /^ {4}paths:\n((?: {6}- .*\n)+)/m.exec(block)?.[1] ?? '';
    return [...list.matchAll(/^ {6}- "(.*)"$/gm)].map((m) => m[1]);
}

// As GitHub reads it: the last pattern that matches a file decides.
function starts(patterns, file) {
    let included = false;
    for (const pattern of patterns) {
        const negated = pattern.startsWith('!');
        if (globToRegExp(negated ? pattern.slice(1) : pattern).test(file)) included = !negated;
    }
    return included;
}

const SKIPPED = [
    '.claude/hooks/guard-bash.mjs',
    '.claude/settings.json',
    '.cursor/rules/exult.mdc',
    '.github/auto-qa-tuning.json',
    '.github/CODEOWNERS',
    '.github/workflows/ci.yml',
    'policies/repo-target.json',
    'scripts/check-policies.mjs',
    'scripts/tests/workflow-paths.test.mjs',
    'tests/run-unit-tests.sh',
    'tests/unit/test_example.cc',
    'risk-config.json',
];

const BUILT = [
    'exult.cc',
    'configure.ac',
    'Makefile.am',
    'docs/Makefile.am',
    'headers/span.h',
    'imagewin/tests/run_gpu_tests.sh',
    'imagewin/tests/test_scalefx.cc',
    'tools/tests/test_format_usecode.py',
    'usecode/tests/test_intrinsic_args.py',
];

for (const name of ['ci-linux', 'codeql']) {
    for (const event of ['push', 'pull_request']) {
        test(`${name} ${event} skips tooling and still starts for the game`, () => {
            const patterns = pathList(read(`.github/workflows/${name}.yml`), event);
            assert.ok(patterns.length > 0);
            assert.deepEqual(SKIPPED.filter((f) => starts(patterns, f)), []);
            const built = [...BUILT, `.github/workflows/${name}.yml`];
            assert.deepEqual(built.filter((f) => !starts(patterns, f)), []);
        });
    }
}

test('the QA tuner does not watch the switched-off platform builds', () => {
    const { workflows } = JSON.parse(read('.github/auto-qa-tuning.json'));
    assert.deepEqual(workflows.filter((w) => w.startsWith('ci-')), ['ci-linux']);
});
