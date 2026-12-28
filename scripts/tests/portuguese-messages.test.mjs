// The Brazilian Portuguese messages are looked up by number. A wrong number
// shows up only on screen. The wording is not checked, and font-map.test.mjs
// checks their accented letters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const numbers = (file) => [...read(file).matchAll(/^0[xX]([0-9A-Fa-f]+):/gm)].map(([, hex]) => parseInt(hex, 16));

test('the Portuguese messages have the same numbers as the English ones', () => {
    const english = numbers('data/exultmsg.txt');
    const portuguese = numbers('data/exultmsg_pt.txt');
    assert.ok(english.length > 0, 'no English messages found');
    assert.equal(new Set(portuguese).size, portuguese.length, 'a number is used twice');
    assert.deepEqual(portuguese.sort((a, b) => a - b), english.sort((a, b) => a - b));
});

test('the Portuguese files are packed last, so no other resource number moves', () => {
    const packed = {
        'data/flx.in': 'exultmsg_pt.txt',
        'data/bg/flx.in': 'autonotes_pt.txt',
        'data/si/flx.in': 'autonotes_pt.txt',
    };
    for (const [list, file] of Object.entries(packed)) {
        assert.equal(read(list).trimEnd().split(/\r?\n/).at(-1), file, list);
    }
});
