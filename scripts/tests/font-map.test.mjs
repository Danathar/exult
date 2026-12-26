// Checks the codes that data/fonts/font_map.txt gives to special letters in the
// built-in fonts. It reads the table only; how each glyph looks is not checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fontMap = fs.readFileSync(path.resolve(here, '..', '..', 'data', 'fonts', 'font_map.txt'), 'utf8');

// UTF-8 bytes (hex) to font code, from the `builtin` section.
function builtinMap(text) {
    const section = /^%%section builtin\r?$([\s\S]*?)^%%endsection/m.exec(text);
    assert.ok(section, 'font_map.txt has no builtin section');
    return new Map(
        [...section[1].matchAll(/^:([0-9A-F]+)\/([0-9A-F]{2})\r?$/gm)].map(([, utf8, code]) => [utf8, parseInt(code, 16)]),
    );
}

const map = builtinMap(fontMap);

test('no special letter uses the tab, line feed or carriage return code', () => {
    assert.ok(map.size > 0, 'the builtin section has no entries');
    const broken = [...map].filter(([, code]) => [0x09, 0x0a, 0x0d].includes(code));
    assert.deepEqual(broken, []);
});

test('the inverted marks are keyed on their own UTF-8 bytes and codes', () => {
    assert.equal(map.get('C2A1'), 0x85, 'inverted exclamation mark');
    assert.equal(map.get('C2BF'), 0x86, 'inverted question mark');
});
