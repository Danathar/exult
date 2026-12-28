// The text of the automatic notebook notes depends on the language, the fonts
// and the player's own notes file. The unit tests do not build the gumps, so
// check in the source that every reader uses the same loader and that the
// display options mark the text as stale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The body of the function that starts with `signature` in `file`, without comments.
function body(file, signature) {
    const source = fs.readFileSync(path.join(repoRoot, file), 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf(`\n${signature} {\n`);
    assert.notEqual(start, -1, `${file} has no ${signature}`);
    const end = source.indexOf('\n}\n', start);
    assert.notEqual(end, -1, `${signature} has no end`);
    return source
        .slice(start, end)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*/g, '');
}

test('starting a game loads the automatic notes through the notebook', () => {
    const setup = body('gamewin.cc', 'void Game_window::setup_game(bool map_editing)');
    assert.match(setup, /Notebook_gump::load_auto_text\(\);/);
    assert.doesNotMatch(setup, /read_auto_text/);
});

test('a note whose text is not read yet uses the same loader', () => {
    const add = body('gumps/Notebook_gump.cc', 'void Notebook_gump::add_gflag_text(int gflag)');
    assert.match(add, /if \(!initialized_auto_text\) \{\s*load_auto_text\(\);\s*\}/);
    assert.doesNotMatch(add, /read_auto_text/);
});

test('the loader tries the custom file and falls back to the default notes', () => {
    const load = body('gumps/Notebook_gump.cc', 'void Notebook_gump::load_auto_text()');
    assert.match(load, /"\/autonotes"/);
    // A missing file throws nothing, so it has to be looked for before reading.
    assert.match(load, /else if \(!U7exists\(filename\)\) \{[^}]*read_auto_text\(\);\s*\} else \{/);
    assert.match(load, /read_auto_text_file\([^)]*\(\)\);\s*\} catch \(file_open_exception&\) \{[^}]*read_auto_text\(\);/);
});

test('saving the display options marks the automatic notes as stale, after the last text setup', () => {
    const save = body('gumps/GameDisplayOptions_gump.cc', 'void GameDisplayOptions_gump::save_settings()');
    const mark = save.indexOf('\n\tNotebook_gump::mark_auto_text_stale();');
    assert.notEqual(mark, -1, 'save_settings() does not mark the notes as stale on every path');
    assert.ok(mark > save.lastIndexOf('Game::setup_text();'), 'marked before the last setup_text()');
    assert.ok(mark > save.lastIndexOf('Game::setup_fonts();'), 'marked before setup_fonts()');

    const header = fs.readFileSync(path.join(repoRoot, 'gumps/Notebook_gump.h'), 'utf8');
    assert.match(header, /static void mark_auto_text_stale\(\) \{\s*initialized_auto_text = false;\s*\}/);
});
