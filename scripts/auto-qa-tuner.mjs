#!/usr/bin/env node
// Self-tuning QA signal check. Reads recent GitHub Actions runs and the rules in
// .github/auto-qa-tuning.json, and proposes follow-ups: workflows that fail
// often, are flaky (a re-run of the same commit passed), or run slower than
// their budget. It never edits a workflow or the tuning file and never
// commits; output goes to --out-dir for the workflow to publish as a step
// summary and a tracking issue.
//
// A re-run that passed (attempt > 1, success) counts as flaky: the earlier
// attempt is not in `gh run list` output, but a re-run is only worth doing after
// a failure. A re-run of a cancelled run would be counted too; that is a known
// over-count.
//
// "Slow" is judged from job times, not run times: a run's createdAt/startedAt
// is when it was queued, so updatedAt minus startedAt includes every minute
// its jobs waited for a runner. A run's execution time is its longest job's
// started_at..completed_at, which is also what a job's timeout-minutes limits.
// The longest wait for a runner (job created_at..started_at) is reported
// alongside it, for information only.
//
// The runs are fetched one workflow at a time, because one list query returns at
// most 1000 runs, which is less than all workflows together make in the window.
// A workflow that reaches the limit on its own is reported with the date its
// figures start at. Jobs are read for a bounded number of runs (--select-runs
// picks them), because the workflow token allows 1000 API requests an hour.
//
// A failed run whose failed jobs all ran no step and say the job was not
// acquired by a runner is named as such next to the failing flag. It still
// counts as failed.
//
// Inputs:
//   --runs: JSON array of the runs of each workflow in the tuning file, from
//     gh run list --repo Danathar/exult --workflow <name> --all --limit 1000 --created ">=YYYY-MM-DD" \
//       --json workflowName,conclusion,status,headSha,event,headBranch,attempt,createdAt,startedAt,updatedAt,databaseId,url
//   --jobs: JSON array of the jobs of those runs, from
//     gh api repos/Danathar/exult/actions/runs/<databaseId>/jobs --paginate \
//       --jq '.jobs[] | {id, run_id, name, conclusion, created_at, started_at, completed_at, steps: (.steps | length)}'
//     A failed job with no steps also has `annotations`: the messages from
//     repos/Danathar/exult/check-runs/<id>/annotations, or null when they
//     could not be read.
//
// Usage: node scripts/auto-qa-tuner.mjs --runs runs.json --jobs jobs.json [--root <dir>] [--out-dir <dir>] [--now <ISO date>]
//        node scripts/auto-qa-tuner.mjs --runs runs.json --select-runs [--root <dir>]   (prints the ids of the runs to read jobs of)
// Exit: 0 report written (findings or not); 2 bad usage or unreadable input.
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const COMPLETED = new Set(['success', 'failure', 'timed_out']);
/** The most runs one list query returns; the --limit in auto-qa.yml. */
export const FETCH_LIMIT = 1000;
/** Successful runs per workflow whose jobs are read, for timing. */
export const TIMED_RUNS = 50;
/** Newest failed runs per workflow whose jobs are read, for the cause. */
export const CHECKED_FAILURES = 20;
const NOT_ACQUIRED = 'was not acquired by Runner';
const NUMERIC_RULES = [
    ['window_days', 1],
    ['min_runs', 1],
    ['failure_rate_threshold', 0],
    ['flaky_rate_threshold', 0],
    ['slow_p95_minutes', 1],
    ['timeout_headroom_factor', 1],
];

/** Validates the tuning file; throws a readable error for a bad value. */
export function validateTuning(t) {
    if (!t || typeof t !== 'object') throw new Error('tuning file must be a JSON object');
    for (const [key, min] of NUMERIC_RULES) {
        if (typeof t[key] !== 'number' || !Number.isFinite(t[key]) || t[key] < min) {
            throw new Error(`tuning ${key} must be a number >= ${min}`);
        }
    }
    if (t.failure_rate_threshold > 1 || t.flaky_rate_threshold > 1) {
        throw new Error('rate thresholds must be at most 1');
    }
    if (!Array.isArray(t.workflows) || t.workflows.length === 0 || t.workflows.some((w) => typeof w !== 'string')) {
        throw new Error('tuning workflows must be a non-empty array of workflow names');
    }
    return t;
}

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Minutes from ISO time `from` to ISO time `to`, or null when either is unusable or `to` is earlier. */
function spanMinutes(from, to) {
    const a = Date.parse(from ?? '');
    const b = Date.parse(to ?? '');
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
    return (b - a) / 60000;
}

/**
 * Timing of one run from its jobs (GitHub API job objects). `execMinutes` is
 * the longest job's started_at..completed_at; `waitMinutes` is the longest any
 * job waited for a runner (created_at..started_at). Skipped jobs never ran and
 * are ignored. A field is null when no job has usable times for it.
 */
export function runTiming(jobs) {
    let execMinutes = null;
    let waitMinutes = null;
    for (const j of jobs) {
        if (j.conclusion === 'skipped') continue;
        const exec = spanMinutes(j.started_at, j.completed_at);
        if (exec !== null && (execMinutes === null || exec > execMinutes)) execMinutes = exec;
        const wait = spanMinutes(j.created_at, j.started_at);
        if (wait !== null && (waitMinutes === null || wait > waitMinutes)) waitMinutes = wait;
    }
    return { execMinutes, waitMinutes };
}

/** Nearest-rank percentile (p in 0..100) of a numeric array; null when empty. */
export function percentile(values, p) {
    if (values.length === 0) return null;
    const s = [...values].sort((x, y) => x - y);
    const rank = Math.max(1, Math.ceil((p / 100) * s.length));
    return s[rank - 1];
}

const withinWindow = (runs, tuning, now) => {
    const cutoff = now.getTime() - tuning.window_days * 86400000;
    return runs.filter((r) => {
        const t = Date.parse(r.createdAt ?? '');
        return Number.isFinite(t) && t >= cutoff;
    });
};

/**
 * Ids of the runs whose jobs are worth a request: per workflow, up to
 * TIMED_RUNS successful runs spread evenly over the window (oldest and newest
 * included) and the CHECKED_FAILURES newest failed ones.
 */
export function selectRuns(runs, tuning, now = new Date()) {
    const ids = [];
    for (const name of tuning.workflows) {
        const done = withinWindow(runs, tuning, now)
            .filter((r) => r.workflowName === name && COMPLETED.has(r.conclusion))
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        const ok = done.filter((r) => r.conclusion === 'success');
        const timed =
            ok.length <= TIMED_RUNS
                ? ok
                : Array.from({ length: TIMED_RUNS }, (_, i) => ok[Math.round((i * (ok.length - 1)) / (TIMED_RUNS - 1))]);
        const failed = done.filter((r) => r.conclusion !== 'success').slice(0, CHECKED_FAILURES);
        ids.push(...[...timed, ...failed].map((r) => r.databaseId));
    }
    return ids;
}

/**
 * Why a failed run failed, as far as its jobs tell: 'no-runner' when every
 * failed job ran no step and says no runner acquired it, 'unreadable' when
 * that cannot be told because annotations could not be read, else 'other'.
 */
export function failureCause(jobs) {
    const bad = jobs.filter((j) => j.conclusion !== 'success' && j.conclusion !== 'skipped');
    if (bad.length === 0 || bad.some((j) => j.steps !== 0)) return 'other';
    if (bad.some((j) => j.annotations === null)) return 'unreadable';
    return bad.every((j) => j.annotations?.some((m) => m.includes(NOT_ACQUIRED))) ? 'no-runner' : 'other';
}

/**
 * Stats for the completed runs of one workflow.
 * @param {object[]} runs gh run list output for one workflow
 * @param {Map<string, object[]>} jobsByRun jobs keyed by String(run id)
 */
export function workflowStats(runs, jobsByRun = new Map()) {
    const done = runs.filter((r) => COMPLETED.has(r.conclusion));
    const failed = done.filter((r) => r.conclusion !== 'success');
    const groups = new Map();
    for (const r of done) {
        const key = `${r.headSha}\u0000${r.event}`;
        const g = groups.get(key) ?? { ok: false, bad: false, retried: false };
        if (r.conclusion === 'success') {
            g.ok = true;
            // `gh run list` shows only the latest attempt of a run: a re-run
            // that passed replaces the failed attempt, so it appears as a
            // success with attempt > 1.
            if (Number(r.attempt) > 1) g.retried = true;
        } else g.bad = true;
        groups.set(key, g);
    }
    const flaky = [...groups.values()].filter((g) => (g.ok && g.bad) || g.retried).length;
    const timings = done
        .filter((r) => r.conclusion === 'success')
        .map((r) => runTiming(jobsByRun.get(String(r.databaseId)) ?? []));
    const notNull = (v) => v !== null;
    const causes = failed.filter((r) => jobsByRun.has(String(r.databaseId))).map((r) => failureCause(jobsByRun.get(String(r.databaseId))));
    return {
        completed: done.length,
        failed: failed.length,
        checkedFailures: causes.length,
        noRunner: causes.filter((c) => c === 'no-runner').length,
        unreadableCauses: causes.filter((c) => c === 'unreadable').length,
        failureRate: done.length ? failed.length / done.length : 0,
        groups: groups.size,
        flakyGroups: flaky,
        flakyRate: groups.size ? flaky / groups.size : 0,
        p95Minutes: percentile(timings.map((t) => t.execMinutes).filter(notNull), 95),
        waitP95Minutes: percentile(timings.map((t) => t.waitMinutes).filter(notNull), 95),
    };
}

/** Next multiple of 5 at or above n. */
const roundUp5 = (n) => Math.ceil(n / 5) * 5;

/**
 * @param {object[]} runs gh run list output
 * @param {object[]} jobs GitHub API job objects of those runs (each has run_id)
 * @param {object} tuning validated .github/auto-qa-tuning.json
 * @param {Date} now
 * @returns {{window: string, rows: object[], findings: object[], truncated: object[]}}
 */
export function analyze(runs, jobs, tuning, now = new Date()) {
    const recent = withinWindow(runs, tuning, now);
    const jobsByRun = new Map();
    for (const j of jobs) {
        const key = String(j.run_id);
        if (!jobsByRun.has(key)) jobsByRun.set(key, []);
        jobsByRun.get(key).push(j);
    }
    const rows = [];
    const findings = [];
    const truncated = [];
    for (const name of tuning.workflows) {
        // A list that came back full may have left older runs out.
        const fetched = runs.filter((r) => r.workflowName === name);
        if (fetched.length >= FETCH_LIMIT) {
            const oldest = Math.min(...fetched.map((r) => Date.parse(r.createdAt ?? '')).filter(Number.isFinite));
            if (oldest > now.getTime() - tuning.window_days * 86400000) {
                truncated.push({ workflow: name, since: new Date(oldest).toISOString() });
            }
        }
        const stats = workflowStats(
            recent.filter((r) => r.workflowName === name),
            jobsByRun
        );
        const row = { name, stats, insufficient: stats.completed < tuning.min_runs };
        rows.push(row);
        if (row.insufficient) continue;
        if (stats.failureRate > tuning.failure_rate_threshold) {
            const causes = [];
            if (stats.noRunner) causes.push(`no runner was acquired in ${stats.noRunner} of ${stats.checkedFailures} failed runs checked`);
            if (stats.unreadableCauses) {
                causes.push(`the cause could not be read for ${stats.unreadableCauses} of ${stats.checkedFailures} failed runs checked`);
            }
            const cause = causes.join('; ');
            findings.push({
                cause,
                workflow: name,
                kind: 'failing',
                detail: `${stats.failed} of ${stats.completed} completed runs failed (${round(stats.failureRate * 100, 1)}%, threshold ${round(tuning.failure_rate_threshold * 100, 1)}%).${cause ? ` Cause: ${cause}.` : ''}`,
                suggestion: 'Find the common cause in the failed runs and fix it, or fix the workflow itself if it is the broken part.',
            });
        }
        if (stats.flakyRate > tuning.flaky_rate_threshold) {
            findings.push({
                workflow: name,
                kind: 'flaky',
                detail: `${stats.flakyGroups} of ${stats.groups} commit/event groups were flaky (failed and passed, or passed only on a re-run) (${round(stats.flakyRate * 100, 1)}%, threshold ${round(tuning.flaky_rate_threshold * 100, 1)}%).`,
                suggestion: 'A re-run changed the result, so something is nondeterministic (network fetches, timing, runner image drift). Find it. A flaky check that is required for merging blocks and misleads.',
            });
        }
        if (stats.p95Minutes !== null && stats.p95Minutes > tuning.slow_p95_minutes) {
            const timeout = roundUp5(stats.p95Minutes * tuning.timeout_headroom_factor);
            findings.push({
                workflow: name,
                kind: 'slow',
                detail: `p95 of the longest job in successful runs is ${round(stats.p95Minutes, 1)} min (threshold ${tuning.slow_p95_minutes} min). Time spent waiting for a runner is not counted.`,
                suggestion: `Look for caching or parallelism gains first. If the time is expected, compare timeout-minutes in the workflow with ${timeout} (p95 x ${tuning.timeout_headroom_factor}, rounded up to 5).`,
            });
        }
    }
    return { window: `${tuning.window_days} days up to ${now.toISOString().slice(0, 10)}`, rows, findings, truncated };
}

export function renderReport(result, tuning) {
    const out = ['## Auto-QA signal check', ''];
    out.push(
        `Window: ${result.window}. Rules from \`.github/auto-qa-tuning.json\`: failure rate > ${round(tuning.failure_rate_threshold * 100, 1)}%, flaky rate > ${round(tuning.flaky_rate_threshold * 100, 1)}%, longest-job p95 > ${tuning.slow_p95_minutes} min, at least ${tuning.min_runs} completed runs. Nothing is changed automatically.`,
        '',
        ...result.truncated.flatMap((t) => [
            `**Incomplete window:** the run list of ${t.workflow} stops at the ${FETCH_LIMIT}-run limit, so its figures only cover runs created from ${t.since} on.`,
            '',
        ]),
        `Jobs are read for at most ${TIMED_RUNS} successful runs per workflow, spread over the window, and for its ${CHECKED_FAILURES} newest failed runs.`,
        '',
        'Job p95 is the 95th percentile, over the successful runs read, of the longest job (started to completed). Runner wait p95 is the same for the longest time a job waited for a runner; it is shown for information and never flagged.',
        '',
        '| Workflow | Completed | Failed | Flaky groups | Job p95 (min) | Runner wait p95 (min) | Result |',
        '| --- | ---: | ---: | ---: | ---: | ---: | --- |'
    );
    for (const row of result.rows) {
        const s = row.stats;
        const flagged = result.findings
            .filter((f) => f.workflow === row.name)
            .map((f) => (f.cause ? `${f.kind} (${f.cause})` : f.kind));
        const verdict = row.insufficient
            ? `insufficient data (< ${tuning.min_runs} runs)`
            : flagged.length
              ? `flagged: ${flagged.join(', ')}`
              : 'ok';
        const min = (v) => (v === null ? '-' : round(v, 1));
        out.push(
            `| ${row.name} | ${s.completed} | ${s.failed} | ${s.flakyGroups}/${s.groups} | ${min(s.p95Minutes)} | ${min(s.waitP95Minutes)} | ${verdict} |`
        );
    }
    out.push('');
    if (result.findings.length === 0) {
        out.push('No follow-up warranted.');
    } else {
        out.push('### Proposed follow-ups', '');
        for (const f of result.findings) {
            out.push(`- **${f.workflow}** (${f.kind}): ${f.detail} ${f.suggestion}`);
        }
    }
    return out.join('\n') + '\n';
}

function main(argv) {
    const arg = (name, dflt) => {
        const i = argv.indexOf(name);
        return i >= 0 ? argv[i + 1] : dflt;
    };
    const root = resolve(arg('--root', process.cwd()));
    const outDir = resolve(arg('--out-dir', 'auto-qa-out'));
    const runsPath = arg('--runs', null);
    const jobsPath = arg('--jobs', null);
    let tuning;
    let runs;
    let jobs;
    let now;
    const select = argv.includes('--select-runs');
    try {
        if (!runsPath) throw new Error('--runs <file> is required');
        if (!jobsPath && !select) throw new Error('--jobs <file> is required');
        tuning = validateTuning(JSON.parse(readFileSync(resolve(root, '.github/auto-qa-tuning.json'), 'utf8')));
        runs = JSON.parse(readFileSync(resolve(runsPath), 'utf8'));
        if (!Array.isArray(runs)) throw new Error('runs file must be a JSON array');
        jobs = select ? [] : JSON.parse(readFileSync(resolve(jobsPath), 'utf8'));
        if (!Array.isArray(jobs)) throw new Error('jobs file must be a JSON array');
        now = new Date(arg('--now', new Date().toISOString()));
        if (Number.isNaN(now.getTime())) throw new Error('--now must be a date');
    } catch (err) {
        process.stderr.write(`auto-qa-tuner: ${err.message}\n`);
        process.exit(2);
    }
    if (select) {
        process.stdout.write(selectRuns(runs, tuning, now).map((id) => `${id}\n`).join(''));
        return;
    }
    const result = analyze(runs, jobs, tuning, now);
    const report = renderReport(result, tuning);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'report.md'), report);
    writeFileSync(resolve(outDir, 'issue-body.md'), result.findings.length ? report : '');
    process.stdout.write(report);
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, `findings=${result.findings.length > 0}\n`);
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main(process.argv.slice(2));
}
