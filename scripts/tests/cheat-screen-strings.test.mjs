// The cheat screen looks its labels up in data/exultmsg.txt by number, so an
// entry under the wrong number, or a label pointing at the wrong number, shows
// up only on screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const messages = read('data/exultmsg.txt').split(/\r?\n/);
const entries = (id) => messages.filter((line) => line.startsWith(`${id}:`));

test('the Met flag label is in its NPC flags menu slot', () => {
    assert.deepEqual(entries('0xA2F'), ['0xA2F:U Met....']);
});

test('the South label uses the number of the South message', () => {
    const [, id] = read('cheat_screen_strings.h').match(/String<0x([0-9A-F]+)>\s+South;/);
    assert.deepEqual(entries(`0x${id}`), [`0x${id}:South`]);
});

test('the Schedules label and the flag commands come from the messages', () => {
    const [, id] = read('cheat_screen_strings.h').match(/String<0x([0-9A-F]+)>\s+Schedules;/);
    assert.deepEqual(entries(`0x${id}`), [`0x${id}:Schedules:`]);
    assert.doesNotMatch(read('cheat_screen_actors.cc'), /"(Schedules:| Change Flag|Scroll Flags)"/);
});
