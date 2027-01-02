// Every job in a fork-added workflow has a time limit. Without one GitHub lets a
// stalled job run for 360 minutes, which holds a required check pending all that
// time. Upstream workflows are skipped through the same excludeGlobs that
// scripts/check-policies.mjs uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesAny } from '../check-policies.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const policy = JSON.parse(fs.readFileSync(path.join(root, 'policies/workflow-permissions.json'), 'utf8'));

// Job names under `jobs:` that have steps of their own but no timeout-minutes.
// A job that only calls a reusable workflow cannot set one.
function jobsWithoutTimeout(text) {
    const body = text.split(/^jobs:[ \t]*$/m)[1] ?? '';
    const section = body.split(/^(?=[^\s#])/m)[0];
    return section
        .split(/^(?=  [\w-]+:[ \t]*$)/m)
        .filter((job) => /^ {4}steps:/m.test(job) && !/^ {4}timeout-minutes:/m.test(job))
        .map((job) => job.trim().split(':')[0]);
}

test('every job in a fork-added workflow sets timeout-minutes', () => {
    const files = fs.readdirSync(path.join(root, '.github/workflows'))
        .map((name) => `.github/workflows/${name}`)
        .filter((f) => matchesAny(policy.workflowGlobs, f) && !matchesAny(policy.excludeGlobs ?? [], f));
    assert.ok(files.length > 0);
    const missing = files.flatMap((f) =>
        jobsWithoutTimeout(fs.readFileSync(path.join(root, f), 'utf8')).map((job) => `${f}: ${job}`));
    assert.deepEqual(missing, []);
});

// ci-linux and CodeQL come from upstream, so the test above skips them. An
// upstream sync could drop their time limits or the parallel builds without a
// conflict.
for (const name of ['ci-linux', 'codeql']) {
    const text = fs.readFileSync(path.join(root, `.github/workflows/${name}.yml`), 'utf8');

    test(`${name} sets timeout-minutes`, () => {
        assert.deepEqual(jobsWithoutTimeout(text), []);
    });

    test(`${name} builds SDL and Exult on all processors`, () => {
        const builds = text.match(/^[ \t]*(?:run: )?(?:cmake --build|make)\b.*$/gm) ?? [];
        assert.equal(builds.length, 3);
        for (const line of builds) {
            assert.match(line, /(?:--parallel|-j) "\$\(nproc\)"/);
        }
    });
}
