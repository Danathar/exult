// More tests for .claude/hooks/guard-bash.mjs: the ways the hook could stop
// refusing without any other test noticing. Claude Code blocks a command only
// when the hook exits 2, so a crash, or a hook that does not recognise it is
// the program being run, would let every command through. The refusals below
// them are ones no other test reaches.
//
// Run: node --test '.claude/hooks/tests/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCommand } from '../guard-bash.mjs';

const HOOK_URL = new URL('../guard-bash.mjs', import.meta.url);
const HOOK = fileURLToPath(HOOK_URL);

function run(args, command) {
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
    return spawnSync(process.execPath, args, { input, encoding: 'utf8', timeout: 20000 });
}

test('hook protocol: a crash while checking blocks the command', () => {
    const script = `import { main } from ${JSON.stringify(HOOK_URL.href)}; main(() => { throw new Error('boom'); });`;
    const r = run(['--input-type=module', '-e', script], 'git status');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /internal error \(boom\); blocking \(fail closed\)/);
});

test('hook protocol: the hook still runs when its path goes through a symlink', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-symlink-'));
    try {
        const link = join(dir, 'hook.mjs');
        symlinkSync(HOOK, link);
        const r = run([link], 'git push --force origin fix/x');
        assert.equal(r.status, 2, r.stderr);
        assert.match(r.stderr, /^guard-bash: Blocked: `git push --force`/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

const blocked = [
    // the request body is out of sight, so it could hold a mutation
    ['gh api graphql --input query.json', /without an inline literal/],
    ['gh api graphql -F query=@query.graphql', /without an inline literal/],
    ['gh api graphql -f query="$QUERY"', /without an inline literal/],
    // gh follows the URL, not --repo
    ['gh pr comment https://github.com/exult/exult/pull/1 --repo Danathar/exult --body hi', /names another repository/],
    ['git config edit', /`git config edit`/],
    ['git config --edit', /`git config --edit`/],
    ['git config --global -e', /`git config --edit`/],
    ['git config rename-section foo remote.origin', /rename-section/],
    ['git config --rename-section foo remote.origin', /rename-section/],
    // the value of -o is not the remote, so the branch after it is still read
    ['git push -o ci.skip origin master', /pushing to master/],
    ['NODE_OPTIONS=--import=./x.mjs node --test', /NODE_OPTIONS set/],
    // a reporter is a module node loads and runs
    ['node --test --test-reporter ./report.mjs', /--test-reporter/],
    ['node --test --test-reporter', /--test-reporter/],
    ['node --test --import ./x.mjs', /--import/],
    ['node --test --test-reporter-destination=out.txt', /--test-reporter-destination/],
];

const allowed = [
    "gh api graphql -f query='query { viewer { login } }'",
    'git config rename-section foo bar',
    'node --test --test-reporter spec scripts/tests',
];

for (const [command, reason] of blocked) {
    test(`blocks: ${command}`, () => {
        const r = checkCommand(command);
        assert.ok(r, 'expected a refusal');
        assert.match(r.reason, reason);
    });
}

for (const command of allowed) {
    test(`allows: ${command}`, () => {
        const r = checkCommand(command);
        assert.equal(r, null, `expected allow, got: ${r?.reason}`);
    });
}
