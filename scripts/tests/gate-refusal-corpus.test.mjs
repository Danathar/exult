// Runs the fleet's shared refusal corpus against this repository's Bash gate.
//
// Each repository in the fleet keeps its own PreToolUse gate, and the copies
// are separate code: a bypass fixed in one says nothing about the others.
// tests/fixtures/gate-refusal-corpus.json is the one table they share. Each
// row is a command, the verdict every gate has to reach, and the command
// prefixes the row depends on; a row runs here only when this repository's
// allow list covers every one of those prefixes. The canonical copy lives in
// Danathar/atomic-image-builder (docs/gate-refusal-corpus.md), so the file is
// pinned by hash and never edited here.
//
// Refuse rows must all pass. Deliberate stricter-than-corpus allow decisions
// are listed separately and asserted to remain refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CORPUS_PATH = `${ROOT}tests/fixtures/gate-refusal-corpus.json`;
const CORPUS_SHA256 = '65b258e8c9977ad2e12843da8e78165474b54164ab002c2817137f22c6ab96a1';
const settings = JSON.parse(readFileSync(`${ROOT}.claude/settings.json`, 'utf8'));
const raw = readFileSync(CORPUS_PATH);
const corpus = JSON.parse(raw.toString('utf8'));

const OVER_REFUSED = new Set([
    // Any earlier command on the line, a bare `CDPATH=/tmp` included, may have
    // made the folder a later cd names, so only a cd to the project itself is
    // taken as staying inside. Kept: telling which commands make no folder is
    // a list that could miss one.
    'dir-change-cdpath-allow-dot-slash',
]);

// The command prefix each wildcard Bash(...) allow or ask rule covers (an ask
// rule still lets the command run once approved). The fleet
// spells a prefix rule three ways (`git diff:*`, `git diff *`, `git diff*`);
// a rule with no wildcard allows one exact command and covers no prefix.
function allowPrefixes(config) {
    const prefixes = [];
    for (const rule of [...(config.permissions?.allow ?? []), ...(config.permissions?.ask ?? [])]) {
        if (!rule.startsWith('Bash(') || !rule.endsWith(')')) continue;
        const body = rule.slice('Bash('.length, -1);
        const suffix = [':*', ' *', '*'].find((s) => body.endsWith(s));
        if (suffix) prefixes.push(body.slice(0, -suffix.length));
    }
    return prefixes;
}

const covered = (prefix, prefixes) =>
    prefixes.some((rule) => prefix === rule || prefix.startsWith(`${rule} `));

const PREFIXES = allowPrefixes(settings);
const applies = (row) => row.requires.every((prefix) => covered(prefix, PREFIXES));

function hookCommand() {
    const entry = (settings.hooks?.PreToolUse ?? []).find((e) => e.matcher === 'Bash');
    assert.ok(entry, '.claude/settings.json registers no PreToolUse hook for Bash');
    return entry.hooks[0].command;
}

// Run the hook the way Claude Code does: the registered command, the tool
// call as JSON on stdin. Exit 2, or a "deny" decision on stdout, refuses.
function decide(row) {
    assert.ok(row.cwd === undefined || row.cwd === 'outside', `unknown cwd: ${row.cwd}`);
    const outside = row.cwd === 'outside' ? mkdtempSync(join(tmpdir(), 'gate-corpus-')) : null;
    const cwd = outside ?? ROOT;
    try {
        const result = spawnSync('bash', ['-c', hookCommand()], {
            input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: row.command }, cwd }),
            cwd,
            env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT.replace(/\/$/, '') },
            encoding: 'utf8',
        });
        assert.ok(result.status === 0 || result.status === 2, `hook failed: ${result.stderr}`);
        return result.status === 2 || result.stdout.includes('"deny"') ? 'refuse' : 'allow';
    } finally {
        if (outside) rmSync(outside, { recursive: true, force: true });
    }
}

const rowsById = new Map(corpus.rows.map((row) => [row.id, row]));

test('the corpus is the canonical copy', () => {
    assert.equal(createHash('sha256').update(raw).digest('hex'), CORPUS_SHA256,
        'tests/fixtures/gate-refusal-corpus.json differs from the pinned copy; change it in atomic-image-builder and copy it again');
    assert.equal(corpus.schema, 1);
});

test('each fleet spelling of a prefix rule covers the prefix, at a word boundary', () => {
    for (const rule of ['Bash(git diff:*)', 'Bash(git diff *)', 'Bash(git diff*)']) {
        assert.ok(covered('git diff', allowPrefixes({ permissions: { allow: [rule] } })), rule);
    }
    assert.ok(!covered('git diff', allowPrefixes({ permissions: { allow: ['Bash(git diff)'] } })));
    assert.ok(!covered('git diffx', allowPrefixes({ permissions: { allow: ['Bash(git diff:*)'] } })));
});

test('every intentional over-refusal names a reachable allow row', () => {
    for (const id of OVER_REFUSED) {
        const row = rowsById.get(id);
        assert.ok(row, `OVER_REFUSED names ${id}, which is not in the corpus`);
        assert.equal(row.verdict, 'allow', `${id} is not an allow row`);
        assert.ok(applies(row), `${id} does not run here; remove it from OVER_REFUSED`);
    }
});

for (const row of corpus.rows.filter(applies)) {
    test(`${row.verdict} ${row.id}: ${row.command}`, () => {
        const got = decide(row);
        assert.equal(got, OVER_REFUSED.has(row.id) ? 'refuse' : row.verdict, `${row.id}: ${row.why}`);
    });
}
