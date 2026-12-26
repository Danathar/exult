// The upstream build and check workflows stop a run once a newer commit on the
// same branch starts its own. Runs on master get one group per commit, so none
// of them is cancelled. An upstream sync that takes upstream's copy of one of
// these files would drop the block without a conflict; this fails when it does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const workflows = [
    'ci-android', 'ci-freebsd', 'ci-ios', 'ci-linux', 'ci-macos',
    'ci-msvc', 'ci-omnios', 'ci-windows', 'codeql', 'format-check',
];

const expected = [
    'concurrency:',
    "  group: ${{ github.workflow }}-${{ github.event_name }}-${{ github.ref == 'refs/heads/master' && github.sha || github.ref }}",
    "  cancel-in-progress: ${{ github.ref != 'refs/heads/master' }}",
];

// The top-level concurrency block: its key line and the indented lines below it.
function concurrencyBlock(text) {
    const lines = text.split(/\r?\n/);
    const start = lines.indexOf('concurrency:');
    if (start < 0) return [];
    const end = lines.findIndex((line, i) => i > start && !/^\s+\S/.test(line));
    return lines.slice(start, end < 0 ? lines.length : end);
}

test('upstream pull request workflows cancel superseded runs, but never on master', () => {
    for (const name of workflows) {
        const text = fs.readFileSync(path.join(root, `.github/workflows/${name}.yml`), 'utf8');
        assert.deepEqual(concurrencyBlock(text), expected, name);
    }
});
