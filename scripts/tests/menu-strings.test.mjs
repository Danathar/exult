// The save screens, the audio options and the conversation Escape key look their
// texts up in data/exultmsg.txt by number. A missing or wrong number shows up
// only on screen, so check each lookup against the English text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const messages = read('data/exultmsg.txt').split(/\r?\n/);

// The English text that the function `name` of the Strings class in `file` returns.
function text(file, name) {
    const lookup = new RegExp(`static auto ${name}\\(\\) \\{\\s*return get_text_msg\\((0x[0-9A-F]+) - msg_file_start\\);`);
    const found = lookup.exec(read(file));
    assert.ok(found, `${file} has no Strings::${name}()`);
    const lines = messages.filter((line) => line.startsWith(`${found[1]}:`));
    assert.equal(lines.length, 1, `${found[1]} is not in exultmsg.txt exactly once`);
    return lines[0].slice(found[1].length + 1);
}

const expected = {
    'gumps/Newfile_gump.cc': {
        OkayToOverwrite: 'Okay to write over existing saved game?',
        OkayToDelete: 'Okay to delete saved game?',
        QuickSave: 'Quick Save',
        EmptySlot: 'Empty Slot',
        Unreadable: 'Unreadable',
        Savegame: 'Savegame',
        NoInfo: 'No Info',
        NoScreenshot: 'No Screenshot',
    },
    'gumps/File_gump.cc': {
        OkayToOverwrite: 'Okay to write over existing saved game?',
        OkayToLoad: 'Okay to load over your current game?',
    },
    'gumps/AudioOptions_gump.cc': { None: 'None' },
};

for (const [file, strings] of Object.entries(expected)) {
    test(`${file} finds its texts in the messages`, () => {
        for (const [name, english] of Object.entries(strings)) {
            assert.equal(text(file, name), english, name);
        }
    });
}

test('the Escape key in a conversation also tries the translated "bye"', () => {
    assert.match(read('usecode/ucinternal.cc'), /locate_answer\(get_text_msg\(0xB28 - msg_file_start\)\)/);
    assert.deepEqual(messages.filter((line) => line.startsWith('0xB28:')), ['0xB28:bye']);
});
