// A branch with an open pull request is built by the pull_request event. A push
// trigger without a branch filter builds the same change a second time on every
// platform, and the hosted macOS pool cannot keep up with that.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const WORKFLOWS = [
    'ci-android', 'ci-freebsd', 'ci-ios', 'ci-linux', 'ci-macos',
    'ci-msvc', 'ci-omnios', 'ci-windows',
];

for (const name of WORKFLOWS) {
    test(`${name} builds pushes only for master and tags`, () => {
        const text = readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
        assert.match(text, /^ {2}push:\n {4}branches: \[master\]\n {4}tags: \['\*\*'\]\n {4}paths:\n/m);
    });
}
