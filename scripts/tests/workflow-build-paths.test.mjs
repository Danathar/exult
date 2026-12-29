// The iPhone, Mac and Android builds compile the game. A change that touches
// only agent tooling, policies, scripts or the top-level tests cannot change
// what they build, so it must not start them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SKIPPED = [
    '!.claude/**', '!.cursor/**', '!.github/**', '!policies/**',
    '!risk-config.json', '!scripts/**', '!tests/**',
];

for (const name of ['ci-android', 'ci-ios', 'ci-macos']) {
    const text = readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
    for (const event of ['push', 'pull_request']) {
        test(`${name} skips changes that cannot affect the build on ${event}`, () => {
            const block = text.match(new RegExp(`^ {2}${event}:\\n((?: {4,}.*\\n)+)`, 'm'))[1];
            const paths = [...block.matchAll(/^ {6}- "(.+)"$/gm)].map((m) => m[1]);
            for (const pattern of SKIPPED) {
                assert.ok(paths.includes(pattern), `${name} ${event} paths do not skip ${pattern.slice(1)}`);
            }
            // The last matching pattern wins, so the workflow's own file must
            // come after every pattern that skips .github.
            assert.ok(paths.indexOf(`.github/workflows/${name}.yml`) > paths.lastIndexOf('!.github/workflows/*'));
            assert.ok(paths.indexOf('!.github/**') < paths.indexOf(`.github/workflows/${name}.yml`));
        });
    }
}
