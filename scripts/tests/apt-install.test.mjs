// Recommended packages (mostly sound fonts and desktop extras) doubled the
// download for the Linux build and CodeQL, so a slow Ubuntu mirror held them
// for up to two hours. An upstream sync could drop the flag without a conflict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

for (const name of ['ci-linux', 'codeql']) {
    test(`${name} installs build dependencies without recommended packages`, () => {
        const text = fs.readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
        assert.match(text, /apt-fast install -y --no-install-recommends \\\r?\n/);
        assert.doesNotMatch(text, /apt-fast install -y \\\r?\n/);
    });
}
