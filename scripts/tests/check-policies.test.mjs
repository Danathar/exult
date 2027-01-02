import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    checkAll,
    checkCodeowners,
    checkFileRules,
    checkRiskTiers,
    checkWorkflows,
    classify,
    codeownersPattern,
    codeownersRegExp,
    globToRegExp,
    parseOwnerPaths,
    reviewOf,
    walk,
} from '../check-policies.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const FORK = read('policies/repo-target.json');
const WORKFLOWS = read('policies/workflow-permissions.json');
const GUARDRAILS_POLICY = read('policies/agent-guardrails.json');
const CREDENTIAL_POLICY = read('policies/credential-safety.json');
const GAME_DATA_POLICY = read('policies/game-data.json');
const CODEOWNERS = read('.github/CODEOWNERS');
const SETTINGS = read('.claude/settings.json');
const GUARD = read('.claude/hooks/guard-bash.mjs');
const RISK = read('risk-config.json');
const TABLE = `
| Tier | Name | Covers | Required commands | Review |
| ---- | ---- | ------ | ----------------- | ------ |
| 1 | critical | \`backend/migrations/**\`, \`Dockerfile\` | \`npm run lint\`, \`npm run backend:test\` | \`owner\` |
| 2 | low | \`docs/**\` | none | \`ci\` |
`;
const RISK_FIXTURE = {
    default_tier: 2,
    tiers: [
        {
            tier: 1,
            name: 'critical',
            paths: ['backend/migrations/**', 'Dockerfile'],
            required_commands: ['npm run lint', 'npm run backend:test'],
            review: 'owner',
        },
        {
            tier: 2,
            name: 'low',
            paths: ['docs/**'],
            required_commands: [],
            review: 'ci',
        },
    ],
};

/** Build a fixture repo from { relPath: contents } plus the real policies. */
function fixture(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-policies-'));
    const all = {
        'policies/repo-target.json': FORK,
        'policies/workflow-permissions.json': WORKFLOWS,
        'policies/agent-guardrails.json': GUARDRAILS_POLICY,
        'policies/credential-safety.json': CREDENTIAL_POLICY,
        'policies/game-data.json': GAME_DATA_POLICY,
        '.claude/settings.json': SETTINGS,
        '.claude/hooks/guard-bash.mjs': GUARD,
        'risk-config.json': RISK,
        'docs/risk-tiers.md': read('docs/risk-tiers.md'),
        '.github/CODEOWNERS': CODEOWNERS,
        ...files,
    };
    for (const [rel, body] of Object.entries(all)) {
        const file = path.join(dir, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
    }
    return dir;
}

function run(files, opts) {
    const dir = fixture(files, opts);
    try {
        return checkAll(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const GOOD_AGENTS =
    'Use `gh pr create --repo Danathar/exult --base master`. See AGENTS.md.\n';
const GOOD_WF = `name: x
on:
  pull_request:
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
`;

test('globToRegExp handles **, * and exact names', () => {
    assert.ok(globToRegExp('docs/**').test('docs/a/b.md'));
    assert.ok(globToRegExp('**/x.md').test('x.md'));
    assert.ok(globToRegExp('*.md').test('README.md'));
    assert.ok(!globToRegExp('*.md').test('docs/README.md'));
    assert.ok(!globToRegExp('AGENTS.md').test('AGENTS.mdx'));
    assert.ok(globToRegExp('a.b').test('a.b'));
    assert.ok(!globToRegExp('a.b').test('axb'));
});

test('real repository trees: classify picks the most dangerous tier', () => {
    const config = JSON.parse(RISK);
    const tier = (p) => classify(config, p).tier;
    for (const p of [
        '.github/workflows/ci.yml', '.github/CODEOWNERS', '.claude/hooks/guard-bash.mjs', '.claude/settings.json',
        'policies/repo-target.json', 'scripts/check-policies.mjs', 'risk-config.json', 'COPYING', 'AGENTS.md',
        'configure.ac', 'Makefile.am', 'objs/Makefile.am', 'files/module.mk', 'gamedat.cc', 'objs/egg.cc', 'objs/egg.h', 'objs/contain.cc', 'objs/objs.cc',
        'files/Flex.cc', 'docs/security/SECURITY-AI.md', 'docs/risk-tiers.md', '.github/pull_request_template.md',
    ]) assert.equal(tier(p), 3, p);
    for (const p of ['shapes/shapeinf.cc', 'objs/objnames.cc', 'objs/jawbone.cc', 'objs/objiter.h', 'exult.cc', 'tools/ucc.cc', 'scripts/pr-metrics.mjs', 'tests/run-unit-tests.sh']) {
        assert.equal(tier(p), 2, p);
    }
    for (const p of ['README.md', 'docs/quality.md', 'docs/a/b.md', 'tests/unit/x.txt']) {
        assert.equal(tier(p), 1, p);
    }
    assert.equal(tier('something/unlisted.bin'), 2, 'unlisted paths take default_tier');
    // Who reviews: the owner keeps a short list whatever the tier; the rest of
    // Tier 3 is the hive's reviewer (owner decision 2026-11-23).
    for (const p of ['COPYING', '.github/CODEOWNERS', '.github/rulesets/master.json']) {
        assert.equal(reviewOf(config, p), 'owner', p);
    }
    for (const p of ['gamedat.cc', 'objs/egg.cc', 'files/zip/zip.cc', 'configure.ac', 'Makefile.am', 'AGENTS.md', 'CLAUDE.md', '.claude/settings.json', '.claude/hooks/guard-bash.mjs', 'policies/repo-target.json', 'scripts/check-policies.mjs', 'risk-config.json', '.github/workflows/ci.yml', 'docs/risk-tiers.md']) {
        assert.equal(reviewOf(config, p), 'hive', p);
    }
    assert.equal(reviewOf(config, 'README.md'), 'ci');
});

test('this repository passes its own risk-tier drift check', () => {
    assert.deepEqual(checkRiskTiers(JSON.parse(RISK), read('docs/risk-tiers.md')), []);
});

// ---- repo-target

test('repo-target: compliant tree passes', () => {
    const v = run({ 'AGENTS.md': GOOD_AGENTS, 'docs/notes.md': GOOD_AGENTS });
    assert.deepEqual(v, []);
});

test('repo-target: absent direction files are ignored', () => {
    assert.deepEqual(run({}), []);
});

test('repo-target: direction file without the literal fails', () => {
    const v = run({ '.github/copilot-instructions.md': 'Be nice. AGENTS.md\n' });
    assert.equal(v.length, 1);
    assert.match(v[0], /copilot-instructions\.md.*--repo Danathar\/exult/);
});

test('repo-target: a direction file outside the scanned Markdown is scanned too', () => {
    const v = run({ '.cursor/rules/exult.mdc': `${GOOD_AGENTS}gh pr close 1\n` });
    assert.equal(v.length, 1, v.join('|'));
    assert.match(v[0], /^\.cursor\/rules\/exult\.mdc:2: "gh pr close" without/);
});

test('repo-target: unscoped gh write command fails, with line number', () => {
    const v = run({ 'docs/guide.md': 'x\n\n    gh issue comment 5 --body hi\n' });
    assert.equal(v.length, 1);
    assert.match(v[0], /^docs\/guide\.md:3: "gh issue comment"/);
});

test('repo-target: -R is accepted, GH_REPO alone is not, in markdown', () => {
    assert.deepEqual(run({ 'docs/a.md': 'gh pr merge 3 -R Danathar/exult\n' }), []);
    const v = run({
        'docs/a.md': 'GH_REPO=Danathar/exult gh release create v1\n',
    });
    assert.equal(v.length, 1);
    assert.match(v[0], /docs\/a\.md:1: "gh release create"/);
});

test('repo-target: less common mutating verbs are covered', () => {
    for (const cmd of [
        'gh workflow disable ci.yml',
        'gh workflow enable ci.yml',
        'gh release upload v1 a.zip',
        'gh pr ready 4',
        'gh run rerun 9',
        'gh pr update-branch 4',
    ]) {
        const v = run({ 'docs/a.md': cmd + '\n' });
        assert.equal(v.length, 1, cmd);
    }
});

test('repo-target: flag on a continued line counts, flag on the next command does not', () => {
    const ok = run({
        'docs/a.md':
            '```bash\ngh pr create \\\n  --title t \\\n  --repo Danathar/exult\n```\n',
    });
    assert.deepEqual(ok, []);
    const bad = run({
        'docs/a.md':
            '```bash\ngh pr create --title t\ngh pr list --repo Danathar/exult\n```\n',
    });
    assert.equal(bad.length, 1);
    assert.match(bad[0], /docs\/a\.md:2/);
});

test('repo-target: read-only gh commands and upstream links are allowed', () => {
    const v = run({
        'docs/a.md':
            'gh pr view 3\ngh issue list\nSee https://github.com/octocat/other-repo/issues\n',
    });
    assert.deepEqual(v, []);
});

test('repo-target: targeting octocat/other-repo for a write fails', () => {
    const v = run({
        'docs/a.md': 'gh pr create --repo octocat/other-repo\n',
    });
    assert.ok(v.some((x) => /another repository for a write/.test(x)));
    assert.ok(v.some((x) => /without --repo Danathar\/exult/.test(x)));
});

test('repo-target: markdown outside the scanned dirs is not scanned', () => {
    const v = run({ 'tests/notes.md': 'gh pr create\n' });
    assert.deepEqual(v, []);
});

// ---- workflow-permissions

test('workflows: compliant workflow passes', () => {
    assert.deepEqual(run({ '.github/workflows/a.yml': GOOD_WF }), []);
});

test('workflows: missing top-level permissions fails', () => {
    const wf = GOOD_WF.replace('permissions:\n  contents: read\n', '');
    const v = run({ '.github/workflows/a.yml': wf });
    assert.equal(v.length, 1);
    assert.match(v[0], /a\.yml: no top-level "permissions:"/);
});

test('workflows: job-level permissions alone do not satisfy the rule', () => {
    const wf = GOOD_WF.replace(
        'permissions:\n  contents: read\n',
        '',
    ).replace('    runs-on', '    permissions:\n      contents: read\n    runs-on');
    const v = run({ '.github/workflows/a.yml': wf });
    assert.match(v.join('\n'), /no top-level "permissions:"/);
});

test('workflows: pull_request_target fails, a comment mentioning it does not', () => {
    const bad = run({
        '.github/workflows/a.yml': GOOD_WF.replace('pull_request:', 'pull_request_target:'),
    });
    assert.equal(bad.length, 1);
    assert.match(bad[0], /a\.yml:3: forbidden trigger pull_request_target/);
    const ok = run({
        '.github/workflows/a.yml': `# never use pull_request_target here\n${GOOD_WF}`,
    });
    assert.deepEqual(ok, []);
});

test('workflows: third-party action must be pinned to a 40-hex SHA', () => {
    const sha = 'f87e5991a6d7451dcb8d9637bfbc97413f497069';
    const pinned = GOOD_WF + `      - uses: docker/login-action@${sha} # v4\n`;
    assert.deepEqual(run({ '.github/workflows/a.yml': pinned }), []);

    const tag = GOOD_WF + '      - uses: docker/login-action@v4\n';
    const v = run({ '.github/workflows/a.yml': tag });
    assert.equal(v.length, 1);
    assert.match(v[0], /docker\/login-action must be pinned.*"v4"/);

    const short = GOOD_WF + '      - uses: docker/login-action@f87e599\n';
    assert.equal(run({ '.github/workflows/a.yml': short }).length, 1);

    const noRef = GOOD_WF + '      - uses: some/action\n';
    assert.match(run({ '.github/workflows/a.yml': noRef })[0], /no ref/);
});

test('workflows: actions/, github/, local and docker:// uses need no pin', () => {
    const wf =
        GOOD_WF +
        '      - uses: github/codeql-action/init@v3\n      - uses: ./local\n      - uses: docker://alpine:3\n';
    assert.deepEqual(run({ '.github/workflows/a.yml': wf }), []);
});

const wfWith = (jobs) =>
    `name: x
on:
  pull_request:
permissions:
  contents: read
jobs:
${jobs}`;

test('workflows: gh write command needs an explicit --repo', () => {
    const cmd = GOOD_WF + '      - run: gh issue comment 1 --body hi\n';
    const v = run({ '.github/workflows/a.yml': cmd });
    assert.equal(v.length, 1);
    assert.match(v[0], /a\.yml:\d+: "gh issue comment" has no --repo/);

    // GH_REPO in env: does not substitute for the explicit flag.
    const env = 'env:\n  GH_REPO: ${{ github.repository }}\njobs:';
    assert.equal(run({ '.github/workflows/a.yml': cmd.replace('jobs:', env) }).length, 1);
    assert.equal(run({ '.github/workflows/a.yml': GOOD_WF + '      - run: GH_REPO=Danathar/exult gh pr close 1\n' }).length, 1);
    const lit = GOOD_WF + '      - run: gh pr merge 2 --repo Danathar/exult\n';
    assert.deepEqual(run({ '.github/workflows/a.yml': lit }), []);
});

test('workflows: --repo "$GH_REPO" is not accepted', () => {
    const flag = GOOD_WF + '      - run: gh pr merge 2 --repo "$GH_REPO"\n';
    const v = run({ '.github/workflows/a.yml': flag });
    assert.equal(v.length, 1);
    assert.match(v[0], /targets "\$GH_REPO"/);
});

test('workflows: GH_REPO or --repo pointing at upstream is rejected', () => {
    const cmd = GOOD_WF + '      - run: gh pr merge 2\n';
    const badEnv = run({
        '.github/workflows/a.yml': cmd.replace('jobs:', 'env:\n  GH_REPO: octocat/other-repo\njobs:'),
    });
    assert.ok(badEnv.some((x) => /GH_REPO is "octocat\/other-repo"/.test(x)));
    assert.ok(badEnv.some((x) => /has no --repo/.test(x)));
    const badFlag = run({
        '.github/workflows/a.yml': GOOD_WF + '      - run: gh pr merge 2 -R octocat/other-repo\n',
    });
    assert.equal(badFlag.length, 1);
    assert.match(badFlag[0], /targets "octocat\/other-repo"/);
});

test('workflows: an unrelated --repo elsewhere does not scope another write', () => {
    const wf =
        GOOD_WF +
        '      - run: gh pr view 1 --repo Danathar/exult\n      - run: gh pr close 1\n';
    const v = run({ '.github/workflows/a.yml': wf });
    assert.equal(v.length, 1);
    assert.match(v[0], /"gh pr close" has no --repo/);
});

const ALLOWED_TOOLS =
    '      - run: claude --allowedTools "Bash(gh pr create --repo Danathar/exult:*),Bash(gh issue comment --repo Danathar/exult:*),Bash(gh pr merge -R Danathar/exult)"\n';

test('workflows: --allowedTools strings with several scoped gh commands pass', () => {
    assert.deepEqual(run({ '.github/workflows/a.yml': GOOD_WF + ALLOWED_TOOLS }), []);
});

test('workflows: each gh command in one line is judged on its own flag', () => {
    const v = run({
        '.github/workflows/a.yml':
            GOOD_WF +
            '      - run: claude --allowedTools "Bash(gh pr create --repo Danathar/exult:*),Bash(gh issue comment:*)"\n',
    });
    assert.equal(v.length, 1);
    assert.match(v[0], /"gh issue comment" has no --repo/);
});

test('workflows: upstream repo in an --allowedTools string still fails', () => {
    for (const bad of [
        'Bash(gh pr create --repo octocat/other-repo:*)',
        'Bash(gh pr create -R octocat/other-repo)',
        'Bash(gh pr create --repo Danathar/exult-other:*)',
    ]) {
        const v = run({
            '.github/workflows/a.yml': GOOD_WF + `      - run: claude --allowedTools "${bad}"\n`,
        });
        assert.equal(v.length, 1, bad);
        assert.match(v[0], /targets "/);
    }
});

test('repo-target: markdown allowedTools shape passes, upstream and lookalike fail', () => {
    const ok = 'Bash(gh pr create --repo Danathar/exult:*),Bash(gh issue comment --repo Danathar/exult:*)\n';
    assert.deepEqual(run({ 'docs/a.md': ok }), []);
    assert.ok(run({ 'docs/a.md': 'Bash(gh pr create --repo octocat/other-repo:*)\n' }).length > 0);
    assert.ok(run({ 'docs/a.md': 'gh pr create --repo Danathar/exult-fork\n' }).length > 0);
});

test('workflows: command-local GH_REPO overrides are checked', () => {
    const scopedJob = (cmd) =>
        wfWith(`  a:
    runs-on: ubuntu-latest
    env:
      GH_REPO: \${{ github.repository }}
    steps:
      - run: ${cmd}
`);
    for (const bad of [
        'GH_REPO=octocat/other-repo gh pr close 1',
        'env GH_REPO=octocat/other-repo gh issue create',
        'echo hi && GH_REPO="octocat/other-repo" gh pr merge 2',
    ]) {
        const v = run({ '.github/workflows/a.yml': scopedJob(bad) });
        assert.equal(v.length, 1, bad);
        assert.match(v[0], /is preceded by GH_REPO=/);
    }
    // A correct local GH_REPO is still not an explicit --repo.
    assert.equal(run({ '.github/workflows/a.yml': scopedJob('GH_REPO=Danathar/exult gh pr close 1') }).length, 1);
    assert.deepEqual(
        run({ '.github/workflows/a.yml': scopedJob('GH_REPO=Danathar/exult gh pr close 1 --repo Danathar/exult') }),
        [],
    );
    // A local value does not leak into the next command after a separator.
    const v = run({
        '.github/workflows/a.yml': wfWith(`  a:
    runs-on: ubuntu-latest
    steps:
      - run: GH_REPO=Danathar/exult gh pr close 1; gh pr close 2
`),
    });
    assert.equal(v.length, 2);
    assert.match(v[1], /"gh pr close" has no --repo/);
});

test('policies cover gh pr revert and gh label clone in markdown and workflows', () => {
    for (const cmd of ['gh pr revert 12', 'gh label clone other/repo']) {
        assert.equal(run({ 'docs/a.md': cmd + '\n' }).length, 1, cmd);
        assert.equal(
            run({ '.github/workflows/a.yml': GOOD_WF + `      - run: ${cmd}\n` }).length,
            1,
            cmd,
        );
    }
    assert.deepEqual(run({ 'docs/a.md': 'gh pr revert 12 --repo Danathar/exult\n' }), []);
});

test('workflows: index-syntax and mixed-case event expressions are rejected', () => {
    for (const expr of [
        "github['event']['issue']['title']",
        'github["event"].issue.title',
        'GitHub.Event.Comment.Body',
        "github['head_ref']",
    ]) {
        const v = run({
            '.github/workflows/a.yml': GOOD_WF + `      - run: echo "\${{ ${expr} }}"\n`,
        });
        assert.equal(v.length, 1, expr);
        assert.match(v[0], /in a run script/);
    }
    const safe = GOOD_WF + "      - run: echo \"${{ github['event']['pull_request']['number'] }}\"\n";
    assert.deepEqual(run({ '.github/workflows/a.yml': safe }), []);
});

test('workflows: top-level write permissions are rejected', () => {
    const all = GOOD_WF.replace('permissions:\n  contents: read', 'permissions: write-all');
    assert.match(run({ '.github/workflows/a.yml': all }).join('\n'), /write-all/);
    const scoped = GOOD_WF.replace('contents: read', 'contents: read\n  issues: write');
    const v = run({ '.github/workflows/a.yml': scoped });
    assert.equal(v.length, 1);
    assert.match(v[0], /a\.yml:6: top-level permissions grant write/);
    // A blank line does not end the block.
    const spaced = GOOD_WF.replace('contents: read', 'contents: read\n\n  issues: write');
    assert.match(run({ '.github/workflows/a.yml': spaced }).join('\n'), /a\.yml:7: top-level permissions grant write/);
    const readAll = GOOD_WF.replace('permissions:\n  contents: read', 'permissions: read-all');
    assert.deepEqual(run({ '.github/workflows/a.yml': readAll }), []);
    const empty = GOOD_WF.replace('permissions:\n  contents: read', 'permissions: {}');
    assert.deepEqual(run({ '.github/workflows/a.yml': empty }), []);
});

test('workflows: job-level write permissions are allowed', () => {
    const wf = GOOD_WF.replace('    runs-on', '    permissions:\n      packages: write\n    runs-on');
    assert.deepEqual(run({ '.github/workflows/a.yml': wf }), []);
});

test('workflows: event expressions in run scripts are rejected, env use is not', () => {
    const inline = GOOD_WF + '      - run: echo "${{ github.event.issue.title }}"\n';
    const v = run({ '.github/workflows/a.yml': inline });
    assert.equal(v.length, 1);
    assert.match(v[0], /a\.yml:11:.*github\.event\.issue\.title.*env:/);

    const block = GOOD_WF + '      - name: n\n        run: |\n          echo ok\n          echo "${{ github.head_ref }}"\n';
    const vb = run({ '.github/workflows/a.yml': block });
    assert.equal(vb.length, 1);
    assert.match(vb[0], /a\.yml:14:/);

    const spaced = GOOD_WF + '      - run: |\n          echo ok\n\n          echo "${{ github.head_ref }}"\n';
    assert.match(run({ '.github/workflows/a.yml': spaced }).join('\n'), /a\.yml:14:/, 'a blank line does not end the script');

    // A key after the script is not part of it.
    const after = GOOD_WF + '      - name: n\n        run: echo "$TITLE"\n        env:\n          TITLE: ${{ github.event.issue.title }}\n';
    assert.deepEqual(run({ '.github/workflows/a.yml': after }), []);

    const viaEnv =
        GOOD_WF +
        '      - env:\n          TITLE: ${{ github.event.issue.title }}\n        run: echo "$TITLE"\n';
    assert.deepEqual(run({ '.github/workflows/a.yml': viaEnv }), []);

    const safe = GOOD_WF + '      - run: echo "${{ github.event.pull_request.number }} ${{ github.sha }}"\n';
    assert.deepEqual(run({ '.github/workflows/a.yml': safe }), []);
});

// ---- risk tiers

test('risk tiers: matching table and JSON pass', () => {
    assert.deepEqual(checkRiskTiers(RISK_FIXTURE, TABLE), []);
    assert.deepEqual(run({}, { risk: true }), []);
});

test('risk tiers: checkAll reports drift between risk-config.json and the table', () => {
    const cfg = JSON.parse(RISK);
    cfg.tiers[0].paths.push('no/such/path');
    const v = run({ 'risk-config.json': JSON.stringify(cfg) });
    assert.ok(v.some((x) => /"no\/such\/path" is in risk-config\.json but not in the table/.test(x)), v.join('|'));
});

test('risk tiers: the highest matching tier wins whatever order the tiers are listed in', () => {
    const tiers = [
        { tier: 1, paths: ['**'], review: 'ci' },
        { tier: 3, paths: ['COPYING'], review: 'owner' },
    ];
    for (const order of [tiers, [...tiers].reverse()]) {
        assert.equal(classify({ default_tier: 1, tiers: order }, 'COPYING').tier, 3);
    }
});

test('risk tiers: a path only in the JSON is reported', () => {
    const cfg = structuredClone(RISK_FIXTURE);
    cfg.tiers[0].paths.push('LICENSE');
    const v = checkRiskTiers(cfg, TABLE);
    assert.equal(v.length, 1);
    assert.match(v[0], /tier 1 paths: "LICENSE" is in risk-config\.json but not in the table/);
});

test('risk tiers: a path only in the doc is reported', () => {
    const v = checkRiskTiers(
        RISK_FIXTURE,
        TABLE.replace('`Dockerfile`', '`Dockerfile`, `LICENSE`'),
    );
    assert.equal(v.length, 1);
    assert.match(v[0], /"LICENSE" is in the table but not in risk-config\.json/);
});

test('risk tiers: name, review and command drift are reported', () => {
    const cfg = structuredClone(RISK_FIXTURE);
    cfg.tiers[0].name = 'severe';
    cfg.tiers[0].review = 'ci';
    cfg.tiers[0].required_commands = ['npm run lint'];
    const v = checkRiskTiers(cfg, TABLE).join('\n');
    assert.match(v, /named "critical"/);
    assert.match(v, /review is "owner"/);
    assert.match(v, /"npm run backend:test" is in the table but not in risk-config\.json/);
});

test('risk tiers: tier missing from the table, and extra tier in the table', () => {
    const cfg = structuredClone(RISK_FIXTURE);
    cfg.tiers.push({
        tier: 3,
        name: 'extra',
        paths: [],
        required_commands: [],
        review: 'ci',
    });
    assert.match(checkRiskTiers(cfg, TABLE).join('\n'), /tier 3 \(extra\) is in risk-config\.json but not in the table/);
    const extraRow = TABLE + '| 5 | odd | `x/**` | none | `ci` |\n';
    assert.match(checkRiskTiers(RISK_FIXTURE, extraRow).join('\n'), /tier 5 is in the table but not in risk-config\.json/);
});

test('risk tiers: owner_paths must match the doc\'s Owner review list', () => {
    const doc = `${TABLE}\n## Owner review\n\nThe owner keeps:\n\n- \`COPYING\`\n- \`.github/rulesets/**\`: the ruleset\n\n## Next\n\n- \`not/this\`\n`;
    assert.deepEqual(parseOwnerPaths(doc), ['COPYING', '.github/rulesets/**']);
    const cfg = { ...structuredClone(RISK_FIXTURE), owner_paths: ['COPYING', '.github/rulesets/**'] };
    assert.deepEqual(checkRiskTiers(cfg, doc), []);
    const extra = { ...cfg, owner_paths: [...cfg.owner_paths, 'LICENSE'] };
    assert.match(checkRiskTiers(extra, doc).join('\n'), /owner path "LICENSE" is in risk-config\.json but not under "## Owner review"/);
    assert.match(checkRiskTiers(RISK_FIXTURE, doc).join('\n'), /owner path "COPYING" is under "## Owner review" but not in risk-config\.json/);
    assert.match(checkRiskTiers({ ...cfg, owner_paths: 'COPYING' }, doc).join('\n'), /"owner_paths" must be an array/);
});

test('risk tiers: default_tier must exist and rows need five columns', () => {
    const cfg = structuredClone(RISK_FIXTURE);
    cfg.default_tier = 9;
    assert.match(checkRiskTiers(cfg, TABLE).join('\n'), /default_tier 9/);
    const v = checkRiskTiers(RISK_FIXTURE, TABLE + '| 3 | short | `a` |\n');
    assert.match(v.join('\n'), /malformed tier row/);
});

test('missing policy files are violations', () => {
    const dir = fixture({});
    fs.rmSync(path.join(dir, 'policies'), { recursive: true });
    fs.rmSync(path.join(dir, 'risk-config.json'));
    fs.rmSync(path.join(dir, '.github/CODEOWNERS'));
    try {
        const v = checkAll(dir).join('\n');
        assert.match(v, /policies\/repo-target\.json: missing/);
        assert.match(v, /policies\/workflow-permissions\.json: missing/);
        assert.match(v, /policies\/agent-guardrails\.json: missing/);
        assert.match(v, /policies\/credential-safety\.json: missing/);
        assert.match(v, /policies\/game-data\.json: missing/);
        assert.match(v, /risk-config\.json: missing/);
        assert.match(v, /\.github\/CODEOWNERS: missing/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ---- CLI

test('cli: exits 1 with violations and 0 when clean; --classify prints tiers', () => {
    const script = path.join(repoRoot, 'scripts', 'check-policies.mjs');
    const bad = fixture({ 'docs/a.md': 'gh pr create\n' });
    const good = fixture({ 'docs/a.md': GOOD_AGENTS });
    try {
        const r1 = spawnSync('node', [script, '--root', bad], { encoding: 'utf8' });
        assert.equal(r1.status, 1);
        assert.match(r1.stderr, /docs\/a\.md:1/);
        const r2 = spawnSync('node', [script, '--root', good], { encoding: 'utf8' });
        assert.equal(r2.status, 0, r2.stderr);
        const r3 = spawnSync(
            'node',
            [script, '--root', good, '--classify', 'COPYING', 'docs/a.md', 'exult.cc'],
            { encoding: 'utf8' },
        );
        assert.equal(r3.status, 0);
        assert.match(r3.stdout, /COPYING: tier 3 \(critical\), review: owner/);
        assert.match(r3.stdout, /docs\/a\.md: tier 1 \(low\), review: ci/);
        assert.match(r3.stdout, /exult\.cc: tier 2 \(standard\)/);
    } finally {
        fs.rmSync(bad, { recursive: true, force: true });
        fs.rmSync(good, { recursive: true, force: true });
    }
});

// ---- repo-target: other repositories

test('repo-target: GH_REPO and set-default for another repo fail', () => {
    assert.ok(run({ 'docs/a.md': 'export GH_REPO=octocat/other-repo\n' }).length > 0);
    assert.ok(run({ 'docs/a.md': 'gh repo set-default octocat/other-repo\n' }).length > 0);
    assert.deepEqual(run({ 'docs/a.md': 'gh repo set-default Danathar/exult\n' }), []);
    assert.deepEqual(run({ 'docs/a.md': 'gh repo set-default --view\n' }), []);
    assert.deepEqual(run({ 'docs/a.md': 'gh repo set-default -v\n' }), []);
});

test('repo-target: read-only gh on another repo is allowed', () => {
    assert.deepEqual(run({ 'docs/a.md': 'gh pr view 3 --repo octocat/other-repo\n' }), []);
});

test('repo-target: write naming both repos still fails', () => {
    const v = run({
        'docs/a.md': 'gh pr create --repo octocat/other-repo --repo Danathar/exult\n',
    });
    assert.ok(v.some((x) => /another repository for a write/.test(x)));
});

test('real repository: all policies pass on this tree', () => {
    assert.deepEqual(checkAll(repoRoot), []);
});


// ---- agent-guardrails

/** Run the policies on a tree where `file` has `from` replaced by `to`. */
function mutated(file, from, to) {
    const real = read(file);
    assert.ok(real.includes(from), `${file} no longer contains ${JSON.stringify(from)}`);
    return run({ [file]: real.replace(from, to) });
}
test('agent-guardrails: the real settings and hook pass', () => {
    assert.deepEqual(run({}), []);
});

test('agent-guardrails: removing a deny rule or the hook registration fails', () => {
    const cases = [
        ['"Bash(sudo:*)",', /sudo must stay denied/],
        ['"Bash(git push --force:*)",', /force pushes must stay denied/],
        ['"Bash(make install:*)",', /make install must stay denied/],
        ['"Bash(git remote add:*)",', /upstream remote\) must stay denied/],
        ['"Bash(gh pr merge:*)",', /must not merge pull requests/],
        ['"matcher": "Bash"', /Bash PreToolUse hook must stay registered/],
        ['guard-bash.mjs', /must run guard-bash\.mjs/],
    ];
    for (const [from, want] of cases) {
        const real = read('.claude/settings.json');
        assert.ok(real.includes(from), from);
        assert.match(run({ '.claude/settings.json': real.split(from).join('') }).join('\n'), want, from);
    }
});

test('agent-guardrails: the guard must keep pinning the repository and refusing other remotes', () => {
    assert.match(mutated('.claude/hooks/guard-bash.mjs', "REPO = 'danathar/exult'", "REPO = 'exult/exult'").join('\n'), /pin the repository/);
    assert.match(mutated('.claude/hooks/guard-bash.mjs', 'remote may be pushed to', 'remote is fine').join('\n'), /refusing pushes/);
});

test('agent-guardrails: a missing guarded file is a violation, not a pass', () => {
    const dir = fixture({});
    fs.rmSync(path.join(dir, '.claude/hooks/guard-bash.mjs'));
    try {
        assert.match(checkAll(dir).join('\n'), /guard-bash\.mjs: missing/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('agent-guardrails: a commented-out rule does not count', () => {
    const v = mutated('.claude/hooks/guard-bash.mjs', "export const REPO = 'danathar/exult';", "// export const REPO = 'danathar/exult';");
    assert.match(v.join('\n'), /pin the repository/);
});

test('file rules: each rule kind reports its violation and passes when met', () => {
    const rule = { pattern: '^use', why: 'WHY' };
    const kinds = {
        required: { rule, ok: 'use\n', bad: ['other\n', '# use\n'] },
        forbidden: { rule, ok: 'other\n  # use\n', bad: ['other\nuse\n'] },
        // The guard has to come first; neither half may be missing.
        everyAfter: { rule: { ...rule, after: '^guard' }, ok: 'guard\nuse\nuse\n', bad: ['use\nguard\n', 'use\nguard\nuse\n', 'use\n', 'guard\n'] },
        followedWithin: { rule: { ...rule, expect: '^check', within: 2 }, ok: 'use\nx\ncheck\n', bad: ['use\nx\nx\ncheck\n', 'check\nuse\n', 'x\n'] },
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-policies-rules-'));
    const check = (kind, text) => {
        fs.writeFileSync(path.join(dir, 'f'), text);
        return checkFileRules(dir, { files: [{ path: 'f', [kind]: [kinds[kind].rule] }] }, 'p');
    };
    try {
        for (const [kind, { ok, bad }] of Object.entries(kinds)) {
            assert.deepEqual(check(kind, ok), [], `${kind}: ${JSON.stringify(ok)}`);
            for (const text of bad) {
                const v = check(kind, text);
                assert.equal(v.length, 1, `${kind}: ${JSON.stringify(text)}: ${v.join('|')}`);
                assert.match(v[0], /^f(:\d+)?: WHY/);
            }
        }
        assert.match(check('forbidden', 'other\nuse\n')[0], /^f:2: /);
        assert.match(check('everyAfter', 'use\nguard\n')[0], /^f:1: /);
        assert.match(check('followedWithin', 'check\nuse\n')[0], /^f:2: /);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ---- game-data

test('game-data: original game layout and savegames fail, case-insensitively', () => {
    for (const f of ['gamedat/u7map', 'GAMEDAT/x', 'static/u7chunks', 'save/exult00.sav', 'a/b/U7SPEECH.SPC', 'x/u7voice.flx']) {
        const v = run({ [f]: 'x\n' });
        assert.equal(v.length, 1, `${f}: ${v.join('|')}`);
        assert.match(v[0], new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `));
    }
});

test('game-data: data Exult ships itself is allowed', () => {
    const ok = {
        'content/demo/static/u7chunks': 'x\n',
        'content/bgkeyring/data/u7map': 'x\n',
        'data/midisfx.flx': 'x\n',
        'docs/static/notes.md': 'x\n',
        'tools/gamedat.txt': 'x\n',
    };
    assert.deepEqual(run(ok), []);
});

test('game-data: the real tree has none', () => {
    const files = walk(repoRoot);
    assert.deepEqual(files.filter((f) => /^gamedat\/|^static\/|\.sav$/i.test(f)), []);
});

// ---- workflow scope: upstream workflows are excluded

test('workflows: upstream workflows are not held to the policy, fork additions are', () => {
    const bad = 'name: x\non:\n  pull_request_target:\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: some/action@v1\n';
    for (const f of ['ci-linux.yml', 'codeql.yml', 'coverity-scan.yml', 'format-check.yml', 'notify.yml', 'released.yml', 'snapshots.yml', 'snapshots-windows.yml']) {
        assert.deepEqual(run({ [`.github/workflows/${f}`]: bad }), [], f);
    }
    for (const f of ['ci.yml', 'auto-qa.yml', 'agent-tooling.yml', 'new-upstream.yml']) {
        assert.ok(run({ [`.github/workflows/${f}`]: bad }).length >= 2, f);
    }
});

// Secret-shaped fixtures are built at run time so this file stays clean.
const fake = (...parts) => parts.join('');

test('secret scan: credential-shaped strings fail, without echoing the value', () => {
    const cases = [
        fake('gh', 'p_', 'a'.repeat(36)),
        fake('github', '_pat_', 'A1'.repeat(20)),
        fake('sk', '-ant-', 'x'.repeat(40)),
        fake('AK', 'IA', 'ABCDEFGHIJKLMNOP'),
        fake('-----BEGIN ', 'PRIVATE KEY-----'),
        fake('https://discord', '.com/api/webhooks/', '1234567890/', 'a'.repeat(30)),
    ];
    for (const body of cases) {
        const v = run({ 'notes.txt': body + '\n' });
        assert.equal(v.length, 1, body);
        assert.match(v[0], /^notes\.txt:1: credential-shaped string/);
        assert.ok(!v[0].includes(body), 'the matched text must not be echoed');
    }
});

test('secret scan: placeholders and prose pass', () => {
    const ok = [
        'Set ANTHROPIC_API_KEY as a repository secret.',
        'Tokens start with ghp_ and are shown once.',
        'sk-short',
        'https://discord.com/api/webhooks is the API root',
    ];
    assert.deepEqual(run({ 'notes.txt': ok.join('\n') + '\n' }), []);
});

test('secret scan: binary files are skipped', () => {
    const dir = fixture({});
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.concat([Buffer.from([0]), Buffer.from(fake('gh', 'p_', 'a'.repeat(36)))]));
    try {
        assert.deepEqual(checkAll(dir), []);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ---- CODEOWNERS

test('codeowners: directory and any-depth globs map to the entries CODEOWNERS uses', () => {
    assert.equal(codeownersPattern('policies/**'), '/policies/');
    assert.equal(codeownersPattern('.claude/hooks/**'), '/.claude/hooks/');
    assert.equal(codeownersPattern('COPYING'), '/COPYING');
    assert.equal(codeownersPattern('**/*.mk'), '*.mk');
    assert.equal(codeownersPattern('**/Makefile.am'), 'Makefile.am');
});

test('codeowners: every owner-review path of this repository is listed', () => {
    const config = JSON.parse(RISK);
    assert.deepEqual(checkCodeowners(config, CODEOWNERS, config.owner), []);
});

test('codeowners: a dropped entry, a wrong owner and a catch-all fail', () => {
    const config = JSON.parse(RISK);
    const without = (line) => CODEOWNERS.split('\n').filter((l) => !l.startsWith(line)).join('\n');
    assert.match(checkCodeowners(config, without('/COPYING'), '@Danathar').join('\n'), /owner path "COPYING" needs an entry "\/COPYING @Danathar"/);
    assert.match(checkCodeowners(config, without('/.github/'), '@Danathar').join('\n'), /owner path "\.github\/rulesets\/\*\*" needs an entry "\/\.github\/rulesets\/ @Danathar"/);
    // An entry for another directory, or one that only shares a prefix, does not cover it.
    for (const entry of ['/docs/ @Danathar', '/COPY @Danathar']) {
        assert.match(checkCodeowners({ ...config, tiers: [], owner_paths: ['COPYING'] }, `${entry}\n`, '@Danathar').join('\n'), /owner path "COPYING" needs an entry/, entry);
    }
    // A hive-reviewed Tier 3 path needs no entry of its own.
    assert.deepEqual(checkCodeowners(config, without('/policies/'), '@Danathar'), []);
    assert.deepEqual(checkCodeowners(config, without('*.mk'), '@Danathar'), []);
    // An owner path under an owned directory entry is covered by it.
    assert.deepEqual(checkCodeowners({ ...config, tiers: [], owner_paths: ['.github/rulesets/**'] }, '/.github/ @Danathar\n', '@Danathar'), []);
    assert.match(checkCodeowners({ ...config, tiers: [], owner_paths: ['.github/rulesets/**'] }, '/.github/ @someone-else\n', '@Danathar').join('\n'), /owner path "\.github\/rulesets\/\*\*" needs an entry "\/\.github\/rulesets\/ @Danathar"/);
    // An any-depth owner glob (`**/x`) needs its unanchored entry (`x`).
    const anyDepth = { ...config, owner_paths: [...config.owner_paths, '**/*.mk'] };
    assert.match(checkCodeowners(anyDepth, without('*.mk'), '@Danathar').join('\n'), /owner path "\*\*\/\*\.mk" needs an entry "\*\.mk @Danathar"/);
    assert.match(checkCodeowners(config, CODEOWNERS.replace('/COPYING ', '/COPYING @someone-else # '), '@Danathar').join('\n'), /COPYING/);
    assert.match(checkCodeowners(config, `* @Danathar\n${CODEOWNERS}`, '@Danathar').join('\n'), /no "\*" entry/);
});

test('codeowners: checkAll reports a drop in a real tree and a bad owner field', () => {
    const v = run({ '.github/CODEOWNERS': CODEOWNERS.replace(/^\/COPYING .*$/m, '') });
    assert.ok(v.some((x) => /owner path "COPYING"/.test(x)), v.join('|'));
    const cfg = { ...JSON.parse(RISK), owner: 'Danathar' };
    assert.ok(run({ 'risk-config.json': JSON.stringify(cfg) }).some((x) => /"owner" must be/.test(x)));
});

test('codeowners: patterns match the way GitHub applies them', () => {
    // Leading or inner `/` anchors to the root; otherwise any depth.
    assert.ok(codeownersRegExp('/COPYING').test('COPYING'));
    assert.ok(!codeownersRegExp('/COPYING').test('docs/COPYING'));
    assert.ok(codeownersRegExp('*.mk').test('files/module.mk'));
    assert.ok(codeownersRegExp('*.mk').test('a.mk'));
    assert.ok(codeownersRegExp('Makefile.am').test('objs/Makefile.am'));
    assert.ok(!codeownersRegExp('Makefile.am').test('objs/Makefile.amx'));
    assert.ok(codeownersRegExp('.github/prompts/').test('.github/prompts/a/b.md'));
    assert.ok(!codeownersRegExp('.github/prompts/').test('x/.github/prompts/a.md'));
    // A trailing `/` covers only what is under the directory.
    assert.ok(codeownersRegExp('/policies/').test('policies/a.json'));
    assert.ok(!codeownersRegExp('/policies/').test('policies'));
    assert.ok(codeownersRegExp('docs/').test('x/docs/a.md'));
    // A directory named without the trailing `/` covers its contents too.
    assert.ok(codeownersRegExp('/files').test('files/Flex.cc'));
    // `*` stays inside one path segment.
    assert.ok(!codeownersRegExp('/docs/*.md').test('docs/security/SECURITY-AI.md'));
    // A wildcard last segment does not reach nested files (GitHub's `docs/*`
    // example), while `**` still does.
    assert.ok(codeownersRegExp('/.claude/hooks/*').test('.claude/hooks/guard-bash.mjs'));
    assert.ok(!codeownersRegExp('/.claude/hooks/*').test('.claude/hooks/tests/guard-bash.test.mjs'));
    assert.ok(!codeownersRegExp('docs/*').test('docs/security/SECURITY-AI.md'));
    assert.ok(codeownersRegExp('/.claude/hooks/**').test('.claude/hooks/tests/guard-bash.test.mjs'));
});

test('codeowners: every owner-review file of this repository ends up with the owner', () => {
    const config = JSON.parse(RISK);
    assert.deepEqual(checkCodeowners(config, CODEOWNERS, config.owner, walk(repoRoot)), []);
});

test('codeowners: a later entry that takes a Tier 3 file off the owner fails', () => {
    // GitHub applies the last matching entry, so each of these removes the
    // owner's review from files whose own entries above are still intact.
    const config = JSON.parse(RISK);
    const files = walk(repoRoot);
    const cases = [
        ['COPY*', /tier 3 file "COPYING" ends up with no owner: .*"COPY\*"/],
        ['/.github/rulesets/ @someone-else', /tier 3 file "\.github\/rulesets\/master\.json" ends up with @someone-else/],
        ['/.github/', /tier 3 file "\.github\/rulesets\/master\.json" ends up with no owner/],
        ['/.github/', /tier 3 file "\.github\/CODEOWNERS" ends up with no owner/],
        ['COPYING @someone-else', /tier 3 file "COPYING" ends up with @someone-else/],
        ['CODEOWNERS @someone-else', /tier 3 file "\.github\/CODEOWNERS" ends up with @someone-else/],
    ];
    for (const [line, want] of cases) {
        const v = checkCodeowners(config, `${CODEOWNERS}${line}\n`, config.owner, files);
        assert.match(v.join('\n'), want, line);
    }
    // A one-level owner entry after an unowned one does not win back nested
    // files: GitHub's `dir/*` stops at that depth, so `*.json` still applies.
    // The real ruleset directory is one level deep, so a nested file is added.
    const deep = [...files, '.github/rulesets/sub/x.json'];
    const nested = checkCodeowners(config, `${CODEOWNERS}*.json\n/.github/rulesets/* @Danathar\n`, config.owner, deep);
    assert.match(nested.join('\n'), /tier 3 file "\.github\/rulesets\/sub\/x\.json" ends up with no owner: .*"\*\.json"/);
    assert.ok(!nested.some((x) => /file "\.github\/rulesets\/master\.json"/.test(x)), nested.join('|'));
    // The same entry placed before the owner's entries is overridden by them.
    assert.deepEqual(checkCodeowners(config, `*.py\n${CODEOWNERS}`, config.owner, files), []);
    // A later entry that keeps the owner, or only covers Tier 3 files, is fine.
    assert.deepEqual(checkCodeowners(config, `${CODEOWNERS}*.py @someone-else @Danathar\n`, config.owner, files), []);
    assert.deepEqual(checkCodeowners(config, `${CODEOWNERS}/tests/ @someone-else\n`, config.owner, files), []);
});

test('codeowners: an owner-reviewed tier needs an entry for each path and for each file', () => {
    // The real risk-config.json has no tier with review "owner" (Tier 3 is
    // reviewed by the hive), so this is the only test that feeds checkCodeowners
    // such a tier. RISK_FIXTURE tier 1 is owner-reviewed, tier 2 is ci-reviewed.
    const owned = '/backend/migrations/ @Danathar\n/Dockerfile @Danathar\n';
    assert.deepEqual(checkCodeowners(RISK_FIXTURE, owned, '@Danathar'), []);
    // Tier path with no entry at all.
    const noMigrations = checkCodeowners(RISK_FIXTURE, '/Dockerfile @Danathar\n', '@Danathar');
    assert.deepEqual(noMigrations, ['.github/CODEOWNERS: tier 1 path "backend/migrations/**" needs an entry "/backend/migrations/ @Danathar"']);
    // Tier path whose entry names someone else.
    const wrongOwner = checkCodeowners(RISK_FIXTURE, '/backend/migrations/ @someone-else\n/Dockerfile @Danathar\n', '@Danathar');
    assert.match(wrongOwner.join('\n'), /tier 1 path "backend\/migrations\/\*\*" needs an entry/);
    // A ci-reviewed tier path needs no entry.
    assert.ok(!checkCodeowners(RISK_FIXTURE, owned, '@Danathar').some((x) => /docs/.test(x)));
    assert.ok(!noMigrations.some((x) => /docs/.test(x)), noMigrations.join('|'));
    // A file of the owner-reviewed tier whose last matching entry has no owner.
    const files = ['backend/migrations/001.sql', 'Dockerfile', 'docs/index.md'];
    assert.deepEqual(checkCodeowners(RISK_FIXTURE, owned, '@Danathar', files), []);
    const unowned = checkCodeowners(RISK_FIXTURE, `${owned}*.sql\n`, '@Danathar', files);
    assert.equal(unowned.length, 1, unowned.join('|'));
    assert.match(unowned[0], /tier 1 file "backend\/migrations\/001\.sql" ends up with no owner: .*"\*\.sql"/);
    const taken = checkCodeowners(RISK_FIXTURE, `${owned}/backend/ @someone-else\n`, '@Danathar', files);
    assert.match(taken.join('\n'), /tier 1 file "backend\/migrations\/001\.sql" ends up with @someone-else/);
    // A file of that tier that no entry matches.
    const unmatched = checkCodeowners(RISK_FIXTURE, '/Dockerfile @Danathar\n', '@Danathar', files);
    assert.match(unmatched.join('\n'), /tier 1 file "backend\/migrations\/001\.sql" matches no entry/);
    // A ci-reviewed file is never reported, whatever its entries say.
    assert.ok(!checkCodeowners(RISK_FIXTURE, `${owned}/docs/ @someone-else\n`, '@Danathar', files).some((x) => /docs\/index\.md/.test(x)));
});

test('codeowners: an owner-review file no entry matches fails', () => {
    const config = JSON.parse(RISK);
    const v = checkCodeowners(config, '/COPYING @Danathar\n', config.owner, ['COPYING', '.github/rulesets/master.json', 'gamedat.cc', 'AGENTS.md', 'README.md']);
    assert.match(v.join('\n'), /tier 3 file "\.github\/rulesets\/master\.json" matches no entry/);
    assert.ok(!v.some((x) => /"README\.md"/.test(x)), v.join('|'));
    // gamedat.cc and AGENTS.md are Tier 3 but reviewed by the hive, so they need no entry.
    assert.ok(!v.some((x) => /file "gamedat\.cc"/.test(x)), v.join('|'));
    assert.ok(!v.some((x) => /file "AGENTS\.md"/.test(x)), v.join('|'));
    assert.ok(!v.some((x) => /file "COPYING"/.test(x)), v.join('|'));
});

test('codeowners: checkAll reports a later entry that overrides the owner', () => {
    const v = run({ '.github/CODEOWNERS': `${CODEOWNERS}COPY*\n`, COPYING: 'licence text\n' });
    assert.ok(v.some((x) => /file "COPYING" ends up with no owner/.test(x)), v.join('|'));
});

test('codeowners: a wildcard before the last segment still reaches nested files', () => {
    // `*/hooks` and `*/rulesets` name a directory, so each covers everything
    // under it even though an earlier segment is a wildcard; only a wildcard in
    // the last segment stops at that depth.
    assert.ok(codeownersRegExp('*/hooks').test('.claude/hooks/tests/guard-bash.test.mjs'));
    const config = JSON.parse(RISK);
    const v = checkCodeowners(config, `${CODEOWNERS}*/rulesets\n`, config.owner, walk(repoRoot));
    assert.match(v.join('\n'), /tier 3 file "\.github\/rulesets\/master\.json" ends up with no owner: .*"\*\/rulesets"/);
});

test('codeowners: a ? in a later owner entry does not win back a file across a /', () => {
    // `?` matches one character inside a segment, as in GitHub, so this owner
    // entry covers nothing and the unowned `/.github/rulesets/` line still applies.
    const config = JSON.parse(RISK);
    const text = `${CODEOWNERS}/.github/rulesets/\n/.github/rulesets?master.json @Danathar\n`;
    const v = checkCodeowners(config, text, config.owner, walk(repoRoot));
    assert.match(v.join('\n'), /tier 3 file "\.github\/rulesets\/master\.json" ends up with no owner: .*"\/\.github\/rulesets\/"/);
});

test('globToRegExp: ? matches exactly one character and never a /', () => {
    assert.ok(globToRegExp('obj-?.cc').test('obj-a.cc'));
    assert.ok(!globToRegExp('obj-?.cc').test('obj-ab.cc'));
    assert.ok(!globToRegExp('obj-?.cc').test('obj-.cc'));
    assert.ok(!globToRegExp('a?b').test('a/b'));
});

test('workflows: an inline top-level permissions map that grants write fails', () => {
    const flow = GOOD_WF.replace('permissions:\n  contents: read', 'permissions: { contents: write }');
    const v = run({ '.github/workflows/a.yml': flow });
    assert.equal(v.length, 1, v.join('|'));
    assert.match(v[0], /a\.yml:4: top-level permissions grant write$/);
    const readOnly = GOOD_WF.replace('permissions:\n  contents: read', 'permissions: { contents: read }');
    assert.deepEqual(run({ '.github/workflows/a.yml': readOnly }), []);
    // write-all is reported once, not again as an inline write grant.
    const all = GOOD_WF.replace('permissions:\n  contents: read', 'permissions: write-all');
    assert.equal(run({ '.github/workflows/a.yml': all }).length, 1);
});

test('a policy file that is not valid JSON is a violation', () => {
    const v = run({ 'policies/agent-guardrails.json': '{ "rules": [' });
    assert.ok(v.some((x) => /^policies\/agent-guardrails\.json: invalid JSON \(/.test(x)), v.join('|'));
});

test('a missing docs/risk-tiers.md is a violation', () => {
    const dir = fixture({});
    fs.rmSync(path.join(dir, 'docs/risk-tiers.md'));
    try {
        assert.ok(checkAll(dir).includes('docs/risk-tiers.md: missing'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('risk tiers: an empty tier list and a repeated tier number fail', () => {
    assert.deepEqual(checkRiskTiers({ ...RISK_FIXTURE, tiers: [] }, TABLE), [
        'risk-config.json: "tiers" must be a non-empty array',
    ]);
    assert.deepEqual(checkRiskTiers({ default_tier: 2 }, TABLE), [
        'risk-config.json: "tiers" must be a non-empty array',
    ]);
    const cfg = structuredClone(RISK_FIXTURE);
    cfg.tiers[1].tier = 1;
    assert.match(checkRiskTiers(cfg, TABLE).join('\n'), /risk-config\.json: duplicate tier numbers/);
    assert.ok(!checkRiskTiers(RISK_FIXTURE, TABLE).some((x) => /duplicate/.test(x)));
});

test('risk tiers: a pipe in a command is escaped in the table and compared unescaped', () => {
    const cfg = structuredClone(RISK_FIXTURE);
    cfg.tiers[0].required_commands.push("git ls-files '*.sh' | xargs shellcheck");
    const row = TABLE.replace('`npm run backend:test`', "`npm run backend:test`, `git ls-files '*.sh' \\| xargs shellcheck`");
    assert.deepEqual(checkRiskTiers(cfg, row), []);
    assert.match(checkRiskTiers(cfg, TABLE).join('\n'), /xargs shellcheck/);
});

test('run expressions: a " # " inside a quoted run scalar does not hide an event expression', () => {
    const wf = GOOD_WF + '      - run: "echo # ${{ github.event.issue.title }}"\n';
    assert.match(run({ '.github/workflows/a.yml': wf }).join('\n'), /github\.event\.issue\.title/);
});

test('repo-target: one --repo does not cover a second gh write on the same line', () => {
    const ok = 'gh pr create --repo Danathar/exult && gh pr merge 3 --repo Danathar/exult\n';
    assert.deepEqual(run({ 'docs/a.md': ok }), []);
    const v = run({ 'docs/a.md': 'gh pr create --repo Danathar/exult && gh pr merge 3\n' });
    assert.ok(v.some((x) => /"gh pr merge" without/.test(x)), v.join('|'));
});

test('git checkouts: ignored local files (gamedat/, saves) are not scanned; fixture trees are', () => {
    const dir = fixture({ '.gitignore': 'gamedat\n*.sav\n', 'gamedat/u7map': 'x\n', 'a.sav': 'x\n' });
    try {
        assert.ok(checkAll(dir).some((x) => /^gamedat\/u7map: /.test(x)), 'a plain tree is walked');
        const git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
        git('init', '-q');
        assert.deepEqual(checkAll(dir), []);
        fs.writeFileSync(path.join(dir, 'b.sav'), 'x\n');
        fs.mkdirSync(path.join(dir, 'static'));
        fs.writeFileSync(path.join(dir, 'static/x'), 'x\n');
        assert.ok(checkAll(dir).some((x) => /^static\/x: /.test(x)), 'untracked, unignored files still count');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ------------------------------------------------ shared regression corpus
//
// policies/check-policies-corpus.json is the one table every copy of this
// checker in the owner's repositories shares. Each row is a workflow and the
// run-expression violations the checker has to report for it, so a bypass
// fixed in one copy becomes a row, and every copy without the fix fails here.
// The canonical copy lives in Danathar/dns-failover, so the file is pinned by
// hash and never edited here.

const CORPUS_FILE = '.github/workflows/check-policies-corpus.yml';
const CORPUS_SHA256 = '131f4f0b65bb35f1292bed76ba32c58b7bb4e07f24bee3166e045d19187fd12a';
const corpusRaw = fs.readFileSync(path.join(repoRoot, 'policies/check-policies-corpus.json'));
const corpus = JSON.parse(corpusRaw.toString('utf8'));

/** The run-expression violations checkWorkflows reports for one corpus workflow. */
function corpusFindings(workflow) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-policies-corpus-'));
    try {
        const file = path.join(dir, CORPUS_FILE);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${workflow.join('\n')}\n`);
        return checkWorkflows(dir, JSON.parse(WORKFLOWS), [CORPUS_FILE])
            .map((v) => v.match(/^(.+?):(\d+): \$\{\{\s*(.*?)\s*\}\} in a run script/))
            .filter((m) => m && m[1] === CORPUS_FILE)
            .map((m) => ({ line: Number(m[2]), expression: m[3] }));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('corpus: the file is the dns-failover copy', () => {
    assert.equal(
        createHash('sha256').update(corpusRaw).digest('hex'),
        CORPUS_SHA256,
        'policies/check-policies-corpus.json differs from the pinned copy; change it in Danathar/dns-failover and copy it again',
    );
});

test('corpus: every row is well formed and has a unique id', () => {
    assert.equal(corpus.schema, 1);
    assert.ok(corpus.rows.length > 0);
    const ids = new Set();
    for (const row of corpus.rows) {
        assert.match(row.id, /^[a-z0-9-]+$/);
        assert.ok(!ids.has(row.id), `duplicate corpus id ${row.id}`);
        ids.add(row.id);
        assert.equal(typeof row.why, 'string', `${row.id}: why`);
        assert.ok(row.workflow.every((l) => typeof l === 'string'), `${row.id}: workflow`);
        for (const v of row.violations) {
            assert.ok(Number.isInteger(v.line) && v.line >= 1 && v.line <= row.workflow.length, `${row.id}: line`);
            // from its line on, since an expression may end on a later one
            const from = row.workflow.slice(v.line - 1);
            assert.ok(from[0].includes('${{'), `${row.id}: line ${v.line} starts an expression`);
            assert.ok(from.join(' ').replace(/\s+/g, ' ').includes(v.expression), `${row.id}: line ${v.line} names ${v.expression}`);
        }
    }
});

for (const row of corpus.rows) {
    test(`corpus ${row.id}`, () => {
        assert.deepEqual(corpusFindings(row.workflow), row.violations, `${row.id}: ${row.why}`);
    });
}
