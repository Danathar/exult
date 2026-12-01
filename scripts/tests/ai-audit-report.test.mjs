import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
    auditPr,
    buildReport,
    classify,
    findSignature,
    hasLinkedIssue,
    main,
    parseArgs,
    renderMarkdown,
} from '../ai-audit-report.mjs';

const SIG = '— hive: agent=docs-writer backend=claude model=opus';

function pr(overrides = {}) {
    return {
        number: 1,
        title: 'docs: something',
        author: { login: 'app/danathar-atomic-hive', is_bot: true },
        body: `Closes #5\n\nBody.\n\n${SIG}`,
        mergedAt: '2026-10-05T10:00:00Z',
        mergedBy: { login: 'Danathar', is_bot: false },
        labels: [],
        url: 'https://github.com/Danathar/exult/pull/1',
        baseRefName: 'master',
        closingIssuesReferences: [
            { number: 5, repository: { name: 'exult', owner: { login: 'Danathar' } } },
        ],
        ...overrides,
    };
}

test('a clean agent PR has no violations', () => {
    assert.deepEqual(auditPr(pr()), []);
});

test('bot author is detected in both gh and REST spellings', () => {
    assert.equal(classify(pr()).reason, 'app-author');
    const rest = pr({ author: { login: 'danathar-atomic-hive[bot]' }, body: '' });
    assert.equal(classify(rest).reason, 'app-author');
});

test('other bots are not agents without a signature', () => {
    const dependabot = pr({
        author: { login: 'app/dependabot', is_bot: true },
        body: 'Bumps x',
    });
    assert.equal(classify(dependabot).agent, false);
});

test('signature-only PR from a human account is classified as agent', () => {
    const p = pr({ author: { login: 'Danathar', is_bot: false } });
    assert.deepEqual(classify(p), { agent: true, reason: 'signature' });
    assert.deepEqual(auditPr(p), []);
});

test('signature must be its own line and name an agent', () => {
    assert.equal(findSignature(`text ${SIG}`), null);
    assert.equal(findSignature('— hive: backend=claude'), null);
    assert.equal(findSignature(`a\r\n${SIG}\r\n`), SIG);
});

test('both the -- and the older em dash spelling count as a signature', () => {
    const ascii = '-- hive: agent=scanner backend=claude model=claude-sonnet-5-5 effort=high';
    const legacy = '\u2014 hive: agent=scanner backend=claude model=claude-sonnet-5-5';
    assert.equal(findSignature(`x\n\n${ascii}\n`), ascii);
    assert.equal(findSignature(`x\r\n${ascii}\r\n`), ascii);
    assert.equal(findSignature(`  ${ascii}  `), ascii);
    assert.equal(findSignature(`x\n${legacy}`), legacy);
    const p = pr({ author: { login: 'Danathar', is_bot: false }, body: ascii });
    assert.deepEqual(classify(p), { agent: true, reason: 'signature' });
    assert.deepEqual(auditPr(p), []);
});

test('near misses of the -- signature do not count', () => {
    for (const line of [
        '- hive: agent=x',
        '--- hive: agent=x',
        '--hive: agent=x',
        '\u2013 hive: agent=x',
        '-- hive: backend=claude',
        '-- hive:',
        'text -- hive: agent=x',
        '-- hive: subagent=x',
        '-- hive: agent=',
        '\u2014 hive: agent=',
    ]) {
        assert.equal(findSignature(line), null, line);
    }
    assert.equal(findSignature('```\n-- hive: agent=x\n```'), null);
});

test('a signature inside a fenced code block is an example, not a signature', () => {
    assert.equal(findSignature(`Example:\n\`\`\`\n${SIG}\n\`\`\`\n`), null);
    assert.equal(findSignature(`~~~\n${SIG}\n~~~\n${SIG}`), SIG);
    const human = pr({
        author: { login: 'Danathar' },
        body: `Docs about the format:\n\`\`\`\n${SIG}\n\`\`\``,
    });
    assert.equal(classify(human).agent, false);
});

test('a longer fence is not closed by a shorter inner fence', () => {
    const body = `\`\`\`\`md\n\`\`\`\n${SIG}\n\`\`\`\n\`\`\`\``;
    assert.equal(findSignature(body), null);
    // closed properly, a later signature counts again
    assert.equal(findSignature(`${body}\n${SIG}`), SIG);
    // different fence character does not close
    assert.equal(findSignature(`\`\`\`\n~~~\n${SIG}`), null);
});

test('missing linked issue is a violation', () => {
    assert.deepEqual(auditPr(pr({ body: SIG, closingIssuesReferences: [] })), ['linked-issue']);
});

test('body references count as a link, but not inside code fences or for other repos', () => {
    const none = (body) => ({ body: `${body}\n${SIG}` });
    for (const body of ['Closes #12', 'Refs #5', 'refs Danathar/exult#7', 'Fixes: #3', 'Related to #9']) {
        assert.equal(hasLinkedIssue(none(body)), true, body);
    }
    for (const body of ['```\nCloses #3\n```', 'exult/exult#5 is related', 'Refs exult/exult#5', 'see #5', 'no link']) {
        assert.equal(hasLinkedIssue(none(body)), false, body);
    }
    const p = pr({ body: `Refs #5\n${SIG}` });
    delete p.closingIssuesReferences;
    assert.deepEqual(auditPr(p), []);
    const q = pr({ body: `No link\n${SIG}` });
    delete q.closingIssuesReferences;
    assert.deepEqual(auditPr(q), ['linked-issue']);
});

test('only resolved references in this repository count', () => {
    const ref = (owner, name) => ({
        number: 5,
        repository: { name, owner: { login: owner } },
    });
    const body = `No link here\n${SIG}`;
    assert.deepEqual(
        auditPr(pr({ body, closingIssuesReferences: [] })),
        ['linked-issue']
    );
    // An issue of another repository does not count.
    assert.deepEqual(
        auditPr(pr({ body: SIG, closingIssuesReferences: [ref('exult', 'exult')] })),
        ['linked-issue']
    );
    assert.deepEqual(
        auditPr(pr({ closingIssuesReferences: [ref('Danathar', 'exult')] })),
        []
    );
});

// A Hive App PR with no issue reference, whose body has `line` above the signature.
const unlinked = (line, overrides = {}) =>
    pr({ body: `${line}\n\n${SIG}`, closingIssuesReferences: [], ...overrides });

test('a Hive App PR that says why it has no issue passes and is reported as such', () => {
    for (const line of [
        'No issue: spotted while reading the guide.',
        'No issue was filed here: the fix is one sentence.',
        'No issue was filed for this gap because it was spotted in passing.',
        'no issue - one sentence removed.',
        'No issue \u2014 one sentence removed.',
        '  NO ISSUE: one sentence removed.',
    ]) {
        for (const login of ['app/danathar-atomic-hive', 'danathar-atomic-hive[bot]']) {
            const p = unlinked(line, { author: { login } });
            assert.deepEqual(auditPr(p), [], line);
            assert.match(renderMarkdown(buildReport([p])), /\| ok \(no issue stated\) \|$/m, line);
        }
        const crlf = unlinked('', { body: `Body.\r\n${line}\r\n${SIG}` });
        assert.deepEqual(auditPr(crlf), [], line);
    }
});

test('"No issue" without a reason, in a code fence or mid-line does not stand in for a link', () => {
    for (const line of [
        'No issue',
        'No issue.',
        'No issue:',
        'No issue -',
        'No issue because',
        'No issue was filed for this follow-up.',
        'No issues: none.',
        'There is no issue with this.',
        'There is no issue: the build passes.',
        'No existing issue tracks this: searched.',
        'No issue\nbecause: the reason is on another line.',
        '```\nNo issue: an example.\n```',
        '~~~\nNo issue was filed here: an example.\n~~~',
    ]) {
        const p = unlinked(line);
        assert.deepEqual(auditPr(p), ['linked-issue'], line);
        assert.match(renderMarkdown(buildReport([p])), /\| violates: linked-issue \|$/m, line);
    }
});

test('only a PR the Hive App opened may state that it has no issue', () => {
    const line = 'No issue was filed here: the fix is one sentence.';
    const signed = unlinked(line, { author: { login: 'Danathar', is_bot: false } });
    assert.deepEqual(auditPr(signed), ['linked-issue']);
    const claude = unlinked(line, {
        author: { login: 'app/github-actions', is_bot: true },
        body: line,
        headRefName: 'claude/issue-5',
    });
    assert.deepEqual(auditPr(claude), ['linked-issue']);
});

test('the no-issue line waives only the link, and a linked PR still reads plain ok', () => {
    const line = 'No issue: one sentence removed.';
    const unsigned = unlinked(line, { body: line });
    assert.deepEqual(auditPr(unsigned), ['signature']);
    assert.match(renderMarkdown(buildReport([unsigned])), /\| violates: signature \|$/m);
    const linked = pr({ body: `Refs #5\n${line}\n${SIG}` });
    assert.match(renderMarkdown(buildReport([linked])), /\| ok \|$/m);
});

test('bot-authored PR without signature line violates signature', () => {
    assert.deepEqual(auditPr(pr({ body: 'Closes #5' })), ['signature']);
});

test('a merge by the Hive App is the allowed Hive lane, in either login spelling', () => {
    for (const login of ['app/danathar-atomic-hive', 'danathar-atomic-hive[bot]']) {
        assert.deepEqual(auditPr(pr({ mergedBy: { login } })), []);
        assert.deepEqual(
            auditPr(pr({ author: { login }, mergedBy: { login } })),
            []
        );
    }
});

test('any other bot merger or an unknown merger is a violation', () => {
    assert.deepEqual(auditPr(pr({ mergedBy: null })), ['human-merge']);
    assert.deepEqual(auditPr(pr({ mergedBy: {} })), ['human-merge']);
    assert.deepEqual(
        auditPr(pr({ mergedBy: { login: 'x', is_bot: true } })),
        ['human-merge']
    );
    assert.deepEqual(
        auditPr(pr({ mergedBy: { login: 'dependabot[bot]' } })),
        ['human-merge']
    );
    assert.deepEqual(
        auditPr(pr({ mergedBy: { login: 'app/some-other-app' } })),
        ['human-merge']
    );
});

test('the report counts Hive-lane merges separately and marks the row', () => {
    const r = buildReport([
        pr({ number: 1 }),
        pr({ number: 2, mergedBy: { login: 'app/danathar-atomic-hive' } }),
    ]);
    assert.equal(r.hiveLane, 1);
    assert.equal(r.violationCount, 0);
    const md = renderMarkdown(r);
    assert.match(md, /app\/danathar-atomic-hive \(Hive lane\)/);
    assert.match(md, /1 of 2 audited agent PR\(s\) were merged by the Hive lane/);
});

test('base must be master of this repository', () => {
    assert.deepEqual(auditPr(pr({ baseRefName: 'release' })), ['base']);
    assert.deepEqual(auditPr(pr({ baseRefName: undefined })), ['base']);
    assert.deepEqual(
        auditPr(pr({ url: 'https://github.com/exult/exult/pull/1' })),
        ['base']
    );
});

test('zero agent PRs is reported loudly and counted, not a silent pass', () => {
    const human = pr({
        author: { login: 'Danathar' },
        body: 'Closes #1',
    });
    const report = buildReport([human, human]);
    assert.equal(report.agent, 0);
    assert.equal(report.nonAgent, 2);
    const md = renderMarkdown(report);
    assert.match(md, /nothing was audited/);
    assert.match(md, /2 classified as non-agent/);
    assert.equal(md.includes('| PR |'), false);
});

test('--since filters by merge date and counts only the window', () => {
    const old = pr({ number: 2, mergedAt: '2026-09-01T00:00:00Z' });
    const report = buildReport([pr(), old], { since: '2026-10-01' });
    assert.equal(report.total, 1);
    assert.equal(report.agent, 1);
});

test('report table shows violations and counts', () => {
    const bad = pr({
        number: 7,
        body: 'no signature',
        closingIssuesReferences: [],
        author: { login: 'app/danathar-atomic-hive' },
    });
    const report = buildReport([pr(), bad]);
    assert.equal(report.violationCount, 1);
    const md = renderMarkdown(report);
    assert.match(md, /violates: linked-issue, signature/);
    assert.match(md, /1 of 2 audited agent PR\(s\) violate/);
});

test('pipes in titles do not break the table', () => {
    const md = renderMarkdown(buildReport([pr({ title: 'a | b' })]));
    assert.match(md, /a \\\| b/);
});

function run(argv, input) {
    let written = null;
    const code = main(
        argv,
        () => (typeof input === 'string' ? input : JSON.stringify(input)),
        (_path, content) => {
            written = content;
        }
    );
    return { code, written };
}

test('exit code: non-strict never fails on violations, strict does', () => {
    const bad = [pr({ mergedBy: { login: 'some-other-app[bot]', is_bot: true } })];
    assert.equal(run(['--output', 'x.md'], bad).code, 0);
    assert.equal(run(['--output', 'x.md', '--strict'], bad).code, 1);
    assert.equal(run(['--output', 'x.md', '--strict'], [pr()]).code, 0);
});

test('exit code: zero agent PRs is not a violation, even in strict mode', () => {
    const none = [pr({ author: { login: 'Danathar' }, body: 'x' })];
    assert.equal(run(['--output', 'x.md', '--strict'], none).code, 0);
});

test('exit code 2 for bad input, bad flags and truncated lists', () => {
    assert.equal(run(['--output', 'x.md'], 'not json').code, 2);
    assert.equal(run(['--output', 'x.md'], { a: 1 }).code, 2);
    assert.equal(run(['--bogus'], []).code, 2);
    assert.equal(run(['--limit', '1', '--output', 'x.md'], [pr()]).code, 2);
    for (const bad of ['2026-13-45', '2026-02-30', '2026-02-29', '2026-1-5']) {
        assert.throws(() => parseArgs(['--since', bad]), /real date/);
    }
    assert.equal(parseArgs(['--since', '2028-02-29']).since, '2028-02-29');
});

// Replaces process.stdout.write / process.stderr.write for one call and
// returns what was written there.
function capture(stream, fn) {
    const original = stream.write;
    let text = '';
    stream.write = (chunk) => {
        text += String(chunk);
        return true;
    };
    try {
        return { result: fn(), text };
    } finally {
        stream.write = original;
    }
}

test('--input names the file that is read; without it stdin (fd 0) is read', () => {
    const paths = [];
    const reader = (p) => {
        paths.push(p);
        return '[]';
    };
    assert.equal(main(['--input', 'merged.json', '--output', 'x.md'], reader, () => {}), 0);
    assert.equal(main(['--output', 'x.md'], reader, () => {}), 0);
    assert.deepEqual(paths, ['merged.json', 0]);
});

test('every flag that takes a value refuses to be last', () => {
    for (const flag of ['--input', '--since', '--limit', '--output']) {
        assert.throws(() => parseArgs([flag]), new RegExp(`${flag} needs a value`));
        assert.throws(() => parseArgs(['--strict', flag]), /needs a value/);
    }
});

test('--limit must be a positive integer, so the truncation guard cannot be switched off', () => {
    for (const bad of ['0', '-1', '1.5', 'abc', '', '1e400']) {
        assert.throws(() => parseArgs(['--limit', bad]), /--limit must be a positive integer/);
    }
    assert.equal(parseArgs(['--limit', '500']).limit, 500);
    assert.equal(parseArgs([]).limit, null);
    // Fewer PRs than the limit is a complete list and is audited.
    assert.equal(run(['--limit', '2', '--output', 'x.md'], [pr()]).code, 0);
});

test('--output writes the rendered report, filtered by --since, to that path', () => {
    const old = pr({ number: 2, mergedAt: '2026-09-30T23:59:59Z' });
    // Merged on the --since day itself is inside the window.
    const sameDay = pr({ number: 3, mergedAt: '2026-10-01T00:00:00Z' });
    const prs = [pr(), old, sameDay];
    const calls = [];
    const { result: code, text } = capture(process.stdout, () =>
        main(
            ['--since', '2026-10-01', '--output', 'report.md'],
            () => JSON.stringify(prs),
            (p, content) => calls.push([p, content])
        )
    );
    assert.equal(code, 0);
    assert.equal(text, '', 'with --output nothing goes to stdout');
    assert.equal(calls.length, 1);
    const [p, content] = calls[0];
    assert.equal(p, 'report.md');
    assert.equal(content, renderMarkdown(buildReport(prs, { since: '2026-10-01' })));
    assert.match(content, /merged since 2026-10-01/);
    assert.match(content, /^2 merged PR\(s\) in the window/m);
    assert.match(content, /\[#3\]/);
    assert.equal(content.includes('[#2]'), false);
});

test('without --output the report goes to stdout and no file is written', () => {
    let wrote = false;
    const { result: code, text } = capture(process.stdout, () =>
        main([], () => JSON.stringify([pr()]), () => {
            wrote = true;
        })
    );
    assert.equal(code, 0);
    assert.equal(wrote, false);
    assert.equal(text, renderMarkdown(buildReport([pr()])) + '\n');
});

test('exit code 2 names the problem on stderr', () => {
    const { result: code, text } = capture(process.stderr, () =>
        main(['--limit', '1', '--output', 'x.md'], () => JSON.stringify([pr()]), () => {})
    );
    assert.equal(code, 2);
    assert.match(text, /^ai-audit-report: 1 PRs reached the --limit of 1; the list may be truncated/);
});

test('run as a script, the exit code reaches the shell the way agent-audit.yml calls it', () => {
    const script = fileURLToPath(new URL('../ai-audit-report.mjs', import.meta.url));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-audit-report-'));
    try {
        const cli = (prs) => {
            const input = path.join(dir, 'merged.json');
            const output = path.join(dir, 'report.md');
            fs.rmSync(output, { force: true });
            fs.writeFileSync(input, JSON.stringify(prs));
            const r = spawnSync(
                process.execPath,
                [script, '--input', input, '--since', '2026-10-01', '--limit', '500', '--strict', '--output', output],
                { encoding: 'utf8' }
            );
            const report = fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : null;
            return { status: r.status, stderr: r.stderr, report };
        };

        const clean = cli([pr()]);
        assert.equal(clean.status, 0, clean.stderr);
        assert.match(clean.report, /All audited agent PRs meet the audit-trail requirements/);

        const bad = cli([pr({ mergedBy: { login: 'some-other-app[bot]', is_bot: true } })]);
        assert.equal(bad.status, 1, bad.stderr);
        assert.match(bad.report, /violates: human-merge/);

        const truncated = cli(Array.from({ length: 500 }, (_, i) => pr({ number: i + 1 })));
        assert.equal(truncated.status, 2);
        assert.equal(truncated.report, null);
        assert.match(truncated.stderr, /reached the --limit of 500/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('Claude workflow PRs are detected by head branch or claude.ai/code link', () => {
    const base = {
        author: { login: 'app/github-actions', is_bot: true },
        body: 'Closes #5',
    };
    assert.deepEqual(classify(pr({ ...base, headRefName: 'claude/issue-5-fix' })), {
        agent: true,
        reason: 'claude-workflow',
    });
    assert.equal(
        classify(pr({ ...base, body: 'Closes #5\n[Create PR](https://claude.ai/code/session_1)' })).reason,
        'claude-workflow'
    );
    assert.equal(
        classify(pr({ ...base, author: { login: 'Danathar' }, headRefName: 'feature/claude-notes' })).agent,
        false
    );
});

test('Claude workflow PRs need no hive signature but still need a link, a non-bot merge and base master', () => {
    const claude = pr({
        author: { login: 'app/github-actions', is_bot: true },
        body: 'Closes #5',
        headRefName: 'claude/issue-5',
    });
    assert.deepEqual(auditPr(claude), []);
    assert.deepEqual(auditPr({ ...claude, body: 'Claude fix', closingIssuesReferences: [] }), ['linked-issue']);
    assert.deepEqual(auditPr({ ...claude, mergedBy: { login: 'github-actions[bot]' } }), ['human-merge']);
    assert.deepEqual(auditPr({ ...claude, baseRefName: 'main' }), ['base']);
});

test('a Co-Authored-By: Claude commit on a human PR marks it as agent work', () => {
    const human = pr({
        author: { login: 'Danathar', is_bot: false },
        body: 'Closes #5',
        commits: [
            { messageHeadline: 'fix typo', messageBody: '' },
            { messageHeadline: 'review fixes', messageBody: 'Details\n\nCo-Authored-By: Claude <noreply@anthropic.com>' },
        ],
    });
    assert.deepEqual(classify(human), { agent: true, reason: 'claude-commit' });
    assert.deepEqual(auditPr(human), []);
    const none = pr({ ...human, commits: [{ messageHeadline: 'x', messageBody: 'about Claude' }] });
    assert.equal(classify(none).agent, false);
    assert.equal(classify({ ...human, commits: undefined }).agent, false);
});

test('PRs authored by github-actions are classified as workflow agent PRs', () => {
    for (const login of ['app/github-actions', 'github-actions[bot]']) {
        assert.deepEqual(classify(pr({ author: { login }, body: 'Refs #5' })), {
            agent: true,
            reason: 'claude-workflow',
        });
    }
});
