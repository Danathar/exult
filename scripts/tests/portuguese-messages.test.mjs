// The Brazilian Portuguese messages are looked up by number, and their accented
// letters are drawn through data/fonts/font_map.txt. A wrong number or an
// unmapped letter shows up only on screen. The wording is not checked.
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

test('the built-in and original fonts map every accented letter in the Portuguese texts', () => {
    const fontMap = read('data/fonts/font_map.txt');
    const files = ['data/exultmsg_pt.txt', 'data/bg/autonotes_pt.txt', 'data/si/autonotes_pt.txt'];
    const letters = new Set(files.flatMap((file) => [...read(file)].filter((ch) => ch.codePointAt(0) > 127)));
    assert.ok(letters.size > 0, 'no accented letters found');
    for (const name of ['builtin', 'original']) {
        const section = new RegExp(`^%%section ${name}\\r?$([\\s\\S]*?)^%%endsection`, 'm').exec(fontMap);
        assert.ok(section, `font_map.txt has no ${name} section`);
        const mapped = new Set([...section[1].matchAll(/^:([0-9A-F]+)\//gm)].map(([, utf8]) => utf8));
        const missing = [...letters].filter((ch) => !mapped.has(Buffer.from(ch).toString('hex').toUpperCase()));
        assert.deepEqual(missing, [], name);
    }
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
