// Refusals of .claude/hooks/guard-bash.mjs that could each be removed without
// any other test failing (#632). Every case checks the exit code and the text of
// its own refusal, so a different rule catching the same command does not hide
// a broken one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOK_URL = new URL('../guard-bash.mjs', import.meta.url);
const HOOK = fileURLToPath(HOOK_URL);

// Without CLAUDE_PROJECT_DIR the checkout is the directory the hook starts in.
const NO_PROJECT_ENV = { ...process.env };
delete NO_PROJECT_ENV.CLAUDE_PROJECT_DIR;

const input = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command } });

function run(command, { hook = HOOK, cwd } = {}) {
    return spawnSync(process.execPath, [hook], { input: input(command), encoding: 'utf8', cwd, env: NO_PROJECT_ENV });
}

function refused(command, reason, options) {
    const r = run(command, options);
    assert.equal(r.status, 2, `${command}\n${r.stderr}`);
    assert.match(r.stderr, reason, command);
}

test('an internal error blocks the command with exit code 2', () => {
    const code = `import { main } from ${JSON.stringify(HOOK_URL.href)}; main(() => { throw new Error('boom'); });`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { input: input('true'), encoding: 'utf8' });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /guard-bash: internal error \(boom\); blocking \(fail closed\)/);
});

test('a hook started through a symlink still checks the command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-link-'));
    try {
        const link = join(dir, 'linked-hook.mjs');
        symlinkSync(HOOK, link);
        refused('sudo true', /`sudo` \(privilege escalation\)/, { hook: link });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('gh api graphql with the query out of sight is refused', () => {
    const reason = /`gh api graphql` without an inline literal `-f query=\.\.\.`/;
    refused('gh api graphql -F query=@query.graphql', reason);
    refused('gh api graphql --input body.json', reason);
    refused('gh api graphql -f query="$QUERY"', reason);
});

test('a gh write naming the URL of another repository is refused despite --repo', () => {
    refused(
        'gh issue comment https://github.com/exult/exult/issues/1 --repo Danathar/exult --body hello',
        /`gh issue comment` names another repository/
    );
});

test('git config edit is refused', () => {
    refused('git config edit', /`git config edit` could redirect pushes or credentials/);
});

test('git config --edit and -e are refused', () => {
    const reason = /`git config --edit` could redirect pushes or credentials/;
    refused('git config --edit', reason);
    refused('git config -e', reason);
});

test('renaming a config section onto remote.origin is refused', () => {
    const reason = /`git config rename-section` involving a remote\/url\/credential section/;
    refused('git config rename-section foo remote.origin', reason);
    refused('git config --rename-section foo remote.origin', reason);
});

test('the value of git push -o is not read as the remote', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-push-option-'));
    try {
        const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir }).status, 0, args.join(' '));
        git('init', '-q', '-b', 'feature');
        git('remote', 'add', 'origin', 'https://github.com/Danathar/exult');
        for (const option of ['-o', '--push-option']) {
            refused(`git push ${option} x origin master`, /pushing to master/, { cwd: dir });
            const r = run(`git push ${option} x origin feature`, { cwd: dir });
            assert.equal(r.status, 0, r.stderr);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('NODE_OPTIONS in front of node --test is refused', () => {
    const reason = /with NODE_OPTIONS set/;
    refused("NODE_OPTIONS=--require=./x.cjs node --test 'scripts/tests/*.test.mjs'", reason);
    refused("export NODE_OPTIONS=--require=./x.cjs; node --test 'scripts/tests/*.test.mjs'", reason);
});

test('node --test with an option outside the test-runner list is refused', () => {
    const reason = /only test-runner options/;
    refused('node --test --import ./x.mjs', reason);
    refused('node --test --test-reporter=./reporter.mjs', reason);
});
