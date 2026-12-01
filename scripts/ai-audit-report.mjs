#!/usr/bin/env node
/**
 * Audit trail report for merged agent-authored pull requests.
 *
 * Input: JSON array from
 *   gh pr list --repo Danathar/exult --state merged --limit 500 \
 *     --json number,title,author,body,mergedAt,mergedBy,labels,url,baseRefName,headRefName,closingIssuesReferences
 * `closingIssuesReferences` and `baseRefName` are required; a PR without them is reported as
 * a violation, not assumed to be linked or to target master. `commits` (messageHeadline, messageBody) is read
 * when present, for the Claude trailer; asking `gh` for it with --limit 500
 * exceeds GitHub's GraphQL node limit, so agent-audit.yml uses a smaller limit.
 *
 * A PR is agent-authored when its author is the Hive GitHub App
 * (`app/danathar-atomic-hive` in `gh` output, `danathar-atomic-hive[bot]` in
 * REST/webhook output) or its body has a `-- hive: agent=<name> ...` signature
 * line (the Hive lane; the older `— hive:` spelling also counts), or it was opened by the Claude workflow (claude.yml, ai-fix.yml):
 * head branch `claude/...` or a `claude.ai/code` link in the body, an author of `github-actions` (a PR opened by a workflow), or any commit with a `Co-Authored-By: Claude` trailer (claude.yml pushes onto
 * existing PR branches, so the PR author alone does not show it; this needs the
 * `commits` field, so the input must be fetched with a smaller --limit). Everything else is counted as non-agent and listed only as a number,
 * so a window with zero agent PRs reads as "nothing was audited", not as a pass.
 *
 * Requirements checked per agent PR (see docs/agent-boundaries.md and AGENTS.md):
 *   linked-issue   GitHub's resolved closingIssuesReferences name an issue of
 *                  Danathar/exult, or the body (outside code fences) has a
 *                  `Closes|Fixes|Refs|... #N` reference to this repository.
 *                  A PR the Hive App opened also passes with a body line
 *                  (outside code fences) that starts with `No issue` and gives
 *                  a reason after a colon, a dash or `because`; the report
 *                  shows it as `ok (no issue stated)`
 *   signature      Hive-lane PRs only: body has a `-- hive: agent=...` line (Claude
 *                  workflow PRs carry no such line and are not checked for it)
 *   human-merge    merged by a human account or by the Hive App itself. This
 *                  repository uses the `hive-serialized` merge strategy: the
 *                  App (`app/danathar-atomic-hive`) merges agent PRs once the
 *                  required checks pass, so that merge is the Hive lane, which
 *                  is allowed and counted separately ("Hive lane" in the
 *                  report, also when the App authored the PR). A merge by any
 *                  other bot, or with no recorded merger, is a violation.
 *   base           base branch is `master` of Danathar/exult
 *
 * Usage:
 *   node scripts/ai-audit-report.mjs --input merged.json [--since YYYY-MM-DD]
 *        [--strict]
 *        [--limit N] [--output report.md]
 *   gh pr list ... | node scripts/ai-audit-report.mjs --strict
 *
 * Exit codes: 0 report written (and, with --strict, no violations);
 * 1 --strict and at least one violation (zero agent PRs is reported, never a
 * violation); 2 bad usage or unreadable/truncated input.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REPO = 'Danathar/exult';
export const PR_URL_PREFIX = `https://github.com/${REPO}/pull/`;
const CLAUDE_BODY = /claude\.ai\/code/i;
const CLAUDE_TRAILER = /^co-authored-by:\s*claude\b/im;

/** True when any commit carries the `Co-Authored-By: Claude` trailer (claude.yml and ai-fix.yml are told to add it). */
export function hasClaudeCommit(pr) {
    if (!Array.isArray(pr?.commits)) return false;
    return pr.commits.some((c) =>
        CLAUDE_TRAILER.test(`${c?.messageHeadline ?? ''}\n${c?.messageBody ?? ''}`)
    );
}

export const WORKFLOW_BOT_LOGINS = ['app/github-actions', 'github-actions[bot]'];

export const AGENT_LOGINS = [
    'app/danathar-atomic-hive',
    'danathar-atomic-hive[bot]',
];

// The hive writes `-- hive:` (two ASCII hyphens) since v5.322.0; earlier PRs carry `— hive:`.
const SIGNATURE_LINE = /^(?:--|\u2014) hive:.*(^|\s)agent=\S+/;

function lines(body) {
    return String(body ?? '').split(/\r?\n/);
}

/**
 * First `-- hive: agent=...` (or older `— hive: agent=...`) line of the body, or null. Lines inside fenced
 * code blocks are examples, not a signature, and are skipped.
 */
export function findSignature(body) {
    let fence = null;
    for (const line of lines(body)) {
        const trimmed = line.trim();
        const open = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
        if (open) {
            const [, marker, rest] = open;
            if (fence === null) {
                fence = marker;
                continue;
            }
            // CommonMark: a closing fence is the same character, at least as
            // long as the opener, and has no info string.
            if (
                marker[0] === fence[0] &&
                marker.length >= fence.length &&
                rest.trim() === ''
            ) {
                fence = null;
            }
            continue;
        }
        if (fence === null && SIGNATURE_LINE.test(trimmed)) {
            return trimmed;
        }
    }
    return null;
}

/** @returns {{agent: boolean, reason: 'app-author'|'signature'|'claude-workflow'|'claude-commit'|null}} */
export function classify(pr) {
    if (AGENT_LOGINS.includes(pr?.author?.login)) {
        return { agent: true, reason: 'app-author' };
    }
    if (findSignature(pr?.body)) {
        return { agent: true, reason: 'signature' };
    }
    if (
        String(pr?.headRefName ?? '').startsWith('claude/') ||
        CLAUDE_BODY.test(String(pr?.body ?? ''))
    ) {
        return { agent: true, reason: 'claude-workflow' };
    }
    if (WORKFLOW_BOT_LOGINS.includes(pr?.author?.login)) {
        return { agent: true, reason: 'claude-workflow' };
    }
    if (hasClaudeCommit(pr)) {
        return { agent: true, reason: 'claude-commit' };
    }
    return { agent: false, reason: null };
}

const ISSUE_REF = new RegExp(
    String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?|references?|related to)\s*:?\s+(?:${REPO.replace('/', '\\/')})?#\d+`,
    'i'
);

/** Body text with fenced code blocks removed (examples are not references). */
export function stripFences(body) {
    const kept = [];
    let fence = null;
    for (const line of lines(body)) {
        const open = /^(`{3,}|~{3,})(.*)$/.exec(line.trim());
        if (open) {
            const [, marker, rest] = open;
            if (fence === null) fence = marker;
            else if (marker[0] === fence[0] && marker.length >= fence.length && rest.trim() === '') fence = null;
            continue;
        }
        if (fence === null) kept.push(line);
    }
    return kept.join('\n');
}

/**
 * True when the PR is linked to an issue of this repository: either GitHub's
 * resolved `closingIssuesReferences` name one, or the body (outside code fences)
 * has a `Closes|Fixes|Resolves|Refs|Related to #N` line, with `#N` unqualified
 * or `Danathar/exult#N`. Hive v6 PRs do not auto-close issues and often say
 * `Refs #N`, so the resolved list alone would flag every one of them. A
 * reference qualified with another repository (`exult/exult#5`) never counts.
 * The issue number is not looked up, so a typo passes; the audit reads text,
 * it does not verify existence.
 */
export function hasLinkedIssue(pr) {
    if (
        Array.isArray(pr?.closingIssuesReferences) &&
        pr.closingIssuesReferences.some(
            (ref) =>
                `${ref?.repository?.owner?.login}/${ref?.repository?.name}`.toLowerCase() ===
                REPO.toLowerCase()
        )
    ) {
        return true;
    }
    return ISSUE_REF.test(stripFences(pr?.body));
}

export function isBotAccount(user) {
    if (!user || !user.login) return false;
    return (
        user.is_bot === true ||
        user.login.endsWith('[bot]') ||
        user.login.startsWith('app/')
    );
}

/** True for the Hive GitHub App, in either `gh` or REST spelling. */
export function isHiveApp(user) {
    return AGENT_LOGINS.includes(user?.login);
}

// `No issue` at the start of a line, then a reason after a colon, a dash or
// `because`. An ASCII hyphen counts only when spaces set it apart, so the one
// in `follow-up` does not introduce a reason.
const NO_ISSUE_LINE = /^No issue\b.*?(?:(?::|\u2014|\s--?(?=\s))\s*\S|\bbecause\b\s*\S)/i;

/**
 * True when a PR the Hive App opened says why it has no issue, on a line of
 * the body outside code fences. Any other author still needs a reference.
 */
export function statesNoIssue(pr) {
    return (
        isHiveApp(pr?.author) &&
        stripFences(pr?.body)
            .split('\n')
            .some((line) => NO_ISSUE_LINE.test(line.trim()))
    );
}

/**
 * Checks one agent PR. Returns the list of violated requirement ids.
 * @param {object} pr
 */
export function auditPr(pr) {
    const violations = [];

    if (!hasLinkedIssue(pr) && !statesNoIssue(pr)) violations.push('linked-issue');
    if (!String(classify(pr).reason).startsWith('claude-') && !findSignature(pr.body)) {
        violations.push('signature');
    }

    // The Hive App merging an agent PR is the hive-serialized lane: allowed.
    // Any other bot, or no recorded merger, is a violation.
    const mergedBy = pr.mergedBy;
    if (!mergedBy || !mergedBy.login) {
        violations.push('human-merge');
    } else if (isBotAccount(mergedBy) && !isHiveApp(mergedBy)) {
        violations.push('human-merge');
    }

    const urlOk =
        typeof pr.url === 'string' && pr.url.startsWith(PR_URL_PREFIX);
    if (pr.baseRefName !== 'master' || !urlOk) violations.push('base');

    return violations;
}

/**
 * @param {object[]} prs merged PRs
 * @param {{since?: string}} [options]
 */
export function buildReport(prs, options = {}) {
    const since = options.since ?? null;
    const inWindow = prs.filter(
        (pr) => !since || (pr.mergedAt ?? '').slice(0, 10) >= since
    );
    const rows = [];
    let nonAgent = 0;
    for (const pr of inWindow) {
        const c = classify(pr);
        if (!c.agent) {
            nonAgent += 1;
            continue;
        }
        rows.push({
            number: pr.number,
            title: pr.title ?? '',
            url: pr.url ?? '',
            detected: c.reason,
            author: pr.author?.login ?? 'unknown',
            mergedBy: pr.mergedBy?.login ?? 'unknown',
            mergedAt: (pr.mergedAt ?? '').slice(0, 10),
            violations: auditPr(pr),
            noIssueStated: !hasLinkedIssue(pr) && statesNoIssue(pr),
            hiveLane: isHiveApp(pr.mergedBy),
        });
    }
    const violating = rows.filter((r) => r.violations.length > 0);
    return {
        since,
        total: inWindow.length,
        agent: rows.length,
        nonAgent,
        rows,
        violationCount: violating.length,
        hiveLane: rows.filter((r) => r.hiveLane).length,
    };
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function renderMarkdown(report) {
    const out = [];
    out.push(
        `### Agent audit trail${report.since ? `: merged since ${report.since}` : ''}`,
        '',
        `${report.total} merged PR(s) in the window: ${report.agent} classified as agent-authored and audited, ${report.nonAgent} classified as non-agent and not audited.`,
        ''
    );
    if (report.agent === 0) {
        out.push(
            '**No agent-authored PRs were found, so nothing was audited.** This is not a pass of the audit-trail rules; check the window and the classification (author `app/danathar-atomic-hive` or a `-- hive: agent=...` body line, head branch `claude/...`, a claude.ai/code link or a `Co-Authored-By: Claude` commit trailer).',
            ''
        );
        return out.join('\n');
    }
    out.push(
        '| PR | Merged | Detected by | Author | Merged by | Result |',
        '| --- | --- | --- | --- | --- | --- |'
    );
    for (const r of report.rows) {
        let result = r.noIssueStated ? 'ok (no issue stated)' : 'ok';
        if (r.violations.length > 0) result = `violates: ${r.violations.join(', ')}`;
        out.push(
            `| [#${r.number}](${r.url}) ${cell(r.title)} | ${r.mergedAt} | ${r.detected} | ${cell(r.author)} | ${cell(r.mergedBy)}${r.hiveLane ? ' (Hive lane)' : ''} | ${result} |`
        );
    }
    out.push(
        '',
        `${report.hiveLane} of ${report.agent} audited agent PR(s) were merged by the Hive lane (the Hive App itself, allowed under the hive-serialized merge strategy).`,
        '',
        report.violationCount === 0
            ? 'All audited agent PRs meet the audit-trail requirements.'
            : `${report.violationCount} of ${report.agent} audited agent PR(s) violate at least one requirement.`,
        ''
    );
    return out.join('\n');
}

/** YYYY-MM-DD that round-trips, so 2026-02-30 is rejected, not read as March. */
export function isRealDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function parseArgs(argv) {
    const opts = {
        input: null,
        since: null,
        strict: false,
        limit: null,
        output: null,
    };
    const need = (i, name) => {
        if (i + 1 >= argv.length) throw new Error(`${name} needs a value`);
        return argv[i + 1];
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        switch (a) {
            case '--input':
                opts.input = need(i++, a);
                break;
            case '--since':
                opts.since = need(i++, a);
                if (!isRealDate(opts.since)) {
                    throw new Error('--since must be a real date, YYYY-MM-DD');
                }
                break;
            case '--strict':
                opts.strict = true;
                break;
            case '--limit': {
                const n = Number(need(i++, a));
                if (!Number.isInteger(n) || n < 1) {
                    throw new Error('--limit must be a positive integer');
                }
                opts.limit = n;
                break;
            }
            case '--output':
                opts.output = need(i++, a);
                break;
            default:
                throw new Error(`unknown argument ${a}`);
        }
    }
    return opts;
}

/** Runs the CLI; returns the exit code. */
export function main(argv, readInput = readFileSync, write = writeFileSync) {
    let opts;
    let prs;
    try {
        opts = parseArgs(argv);
        const raw = readInput(opts.input ?? 0, 'utf8');
        prs = JSON.parse(raw);
        if (!Array.isArray(prs)) throw new Error('input must be a JSON array');
        if (opts.limit !== null && prs.length >= opts.limit) {
            throw new Error(
                `${prs.length} PRs reached the --limit of ${opts.limit}; the list may be truncated, audit a narrower window`
            );
        }
    } catch (err) {
        process.stderr.write(`ai-audit-report: ${err.message}\n`);
        return 2;
    }
    const report = buildReport(prs, opts);
    const md = renderMarkdown(report);
    if (opts.output) write(opts.output, md);
    else process.stdout.write(md + '\n');
    if (opts.strict && report.violationCount > 0) return 1;
    return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    process.exitCode = main(process.argv.slice(2));
}
