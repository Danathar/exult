// Checks the codes that data/fonts/font_map.txt gives to special letters in the
// built-in fonts, and that the fonts have a drawn frame for the newest letters.
// How each glyph looks is not checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fontDir = path.resolve(here, '..', '..', 'data', 'fonts');
const fontMap = fs.readFileSync(path.join(fontDir, 'font_map.txt'), 'utf8');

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

// UTF-8 bytes, code and plain letter of the letters added for Portuguese.
const newLetters = [
    ['C3A3', 0x8e, 'a'],
    ['C3B5', 0x8f, 'o'],
    ['C383', 0x90, 'A'],
    ['C395', 0x91, 'O'],
    ['C38D', 0x92, 'I'],
    ['C394', 0x93, 'O'],
];

test('the letters with a tilde, I acute and O circumflex have their codes and fallbacks', () => {
    const original = /^%%section original\r?$([\s\S]*?)^%%endsection/m.exec(fontMap);
    assert.ok(original, 'font_map.txt has no original section');
    const fallbacks = original[1].split(/\r?\n/);
    for (const [utf8, code, plain] of newLetters) {
        assert.equal(map.get(utf8), code, utf8);
        assert.ok(fallbacks.includes(`:${utf8}/${plain}`), `${utf8} has no fallback to ${plain}`);
    }
});

// Size in bytes of one frame of a .shp file: the file size, then one offset per
// frame, then the frames. A frame of 10 bytes is a header without any pixels.
function frameSize(shp, frame) {
    const count = (shp.readUInt32LE(4) - 4) / 4;
    assert.ok(frame < count, `no frame ${frame}`);
    const start = shp.readUInt32LE(4 + 4 * frame);
    const end = frame + 1 < count ? shp.readUInt32LE(8 + 4 * frame) : shp.length;
    return end - start;
}

test('every font draws the new letters if it draws the plain letter', () => {
    const fonts = fs.readdirSync(fontDir).filter((file) => file.endsWith('.shp'));
    assert.ok(fonts.length > 0, 'no fonts found');
    const missing = [];
    for (const font of fonts) {
        const shp = fs.readFileSync(path.join(fontDir, font));
        for (const [utf8, code, plain] of newLetters) {
            // The Ophidian fonts may have no lower case at all.
            if (frameSize(shp, plain.charCodeAt(0)) > 10 && frameSize(shp, code) <= 10) {
                missing.push(`${font}: ${utf8}`);
            }
        }
    }
    assert.deepEqual(missing, []);
});
