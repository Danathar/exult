# Quality dashboard

Which quality signals `Danathar/exult` has, where to look at each, and how to
read them. There is no hosted dashboard: the signals are GitHub Actions runs
and committed files, and this page is the index. Runs are at
<https://github.com/Danathar/exult/actions>. Several signals arrive in separate
ACMM pull requests; until all have merged, some links below point at files not
yet on `master` (the table says which PR owns each). No counts or percentages
are copied here so nothing goes stale; read the live value with the commands
under "Where to look".

## Signals

| signal | where it lives | what it tells you | blocks merge |
|---|---|---|---|
| CI | `.github/workflows/ci.yml` (workflow `CI`), jobs `Unit tests (gcc)`, `Unit tests (clang)`, `E2E (tools)`, `Out-of-tree build (read-only source)` (tests PR) | unit tests built with gcc and clang (`tests/run-unit-tests.sh`), end-to-end checks of the tools (`tests/e2e/run.sh`), and a build from a read-only source tree (`tests/out-of-tree-build.sh`), so every generated file lands in the build tree. Runs on every PR and push to `master` | yes, required checks, except `Out-of-tree build (read-only source)` |
| Coverage gate | `.github/workflows/coverage-gate.yml`, job `Coverage gate` (tests PR) | test coverage has not dropped below the recorded floor, and the floor has not fallen behind it | yes, required check |
| upstream Linux build | upstream `ci-linux.yml` | the whole engine and tools build on Linux with gcc and clang, and the scaler conformance tests pass. Path-filtered: it skips docs-only changes and changes that touch only agent and repository tooling (see [AGENTS.md](../AGENTS.md)) | not required (path-filtered, see [branch-protection.md](branch-protection.md)); treat a red one as a blocker |
| other platform builds (switched off) | upstream `ci-macos.yml`, `ci-windows.yml`, `ci-msvc.yml`, `ci-android.yml`, `ci-ios.yml`, `ci-freebsd.yml`, `ci-omnios.yml` | nothing: the owner switched them off for good on 2026-12-29 because only Linux is used (see [AGENTS.md](../AGENTS.md)). This is not a gap to report | no |
| format-check | `.github/workflows/format-check.yml` | clang-format 19 diff on every PR; `continue-on-error`, so informational only | no |
| agent-tooling | `.github/workflows/agent-tooling.yml`, job `agent-tooling` (agent-safety PR) | `node --test` of the command-gate hook tests and of `scripts/tests/*.test.mjs` | yes, required check |
| policy-check | `.github/workflows/policy-check.yml`, job `policy-check`, `scripts/check-policies.mjs`, `policies/` (agent-safety PR) | machine-checkable repo policies (workflow permissions, `--repo` on documented `gh` writes, and so on) | yes, required check |
| mutation check | `.github/workflows/mutation.yml` (workflow `Mutation check`), job `Mutation check (changed lines)`, `tests/mutate_changed.py`, ledger `tests/mutation-equivalents.txt` | on every PR, breaks each changed line of the files the unit tests build in small ways and fails when the unit tests still pass on a break the ledger does not list; see [tests/README.md](../tests/README.md) | no, not a required check; treat a red one as a missing test |
| agent PR signature | `.github/workflows/agent-signature.yml` (workflow `Agent PR signature`), job `signature`, `scripts/check-pr-signature.mjs` | on a PR opened by the Hive App or from an `ai-fix/` branch (opened, edited, reopened, new commits): the description has the `-- hive: agent=...` line (the older `— hive:` spelling also counts) and the `Closes`/`Fixes`/`Resolves`/`Refs #N` link to an issue in this repository that the agent audit requires (a link to another repository does not count), checked with the audit's own tests while the description can still be edited; other PRs get a skipped job. This repository's own `ai-fix.yml` opens `claude/ai-fix-<n>` branches, which the agent audit does not hold to the signature rule, so the check skips them | yes, required check (skipped, and so passing, on other PRs) |
| PR metrics | `.github/workflows/pr-metrics.yml`, [metrics.md](metrics.md), [metrics/](metrics/README.md) | acceptance rate and time to merge by author class | no, report only |
| auto-QA, agent audit, nightly compliance | `.github/workflows/auto-qa.yml`, `agent-audit.yml`, `nightly-compliance.yml` (automation PR) | scheduled hygiene reports; read each file's header | no |
| CodeQL | upstream `codeql.yml` (workflow `CodeQL`) | CodeQL security and quality analysis of the C++ build, on pull requests and pushes to `master` that pass its path filter (the same exclusions as `ci-linux.yml`), and weekly | no |
| upstream-only | `coverity-scan.yml`, `snapshots*.yml` | do not run in this fork: the Coverity job is skipped unless the owner is `exult`, and `snapshots.yml`, which calls the other two, is disabled | n/a |

Which jobs the ruleset on `master` actually requires is read from GitHub, not
from this page:

```bash
gh api repos/Danathar/exult/rulesets
```

## How to read a red signal

- **`Unit tests (gcc)` red, `(clang)` green** (or reverse): a compiler
  difference: warnings-as-errors, undefined behaviour, or a header not
  included. Fix the code; do not special-case one compiler.
- **`E2E (tools)`**: a tool (`ucc`, `expack`, `ipack`...) built but behaved
  differently. Rerun once; if it passes on the same commit, note a flake.
- **`Coverage gate`**: either coverage fell (add the missing test; lowering the
  floor needs the owner), or it rose past the floor (set both numbers in
  `.coverage-thresholds.json` to the one the error prints).
- **upstream `ci-linux`**: open the failing job's log. Distinguish a real compile
  error from a dependency download failure (SDL3 or package mirrors); the
  second is a rerun, the first is a fix. See the
  [runbook](ai-ops-runbook.md#failed-ci-triage-for-c-builds).
- **`format-check`**: informational; fix only lines you changed.
- **`Mutation check (changed lines)`**: a changed line can be broken without
  any unit test failing. Add a test that fails on the printed break; list it in
  `tests/mutation-equivalents.txt`, with a reason, only when no test should.
- **`Out-of-tree build (read-only source)`**: a build step wrote into the source
  tree, or a stale generated header there shadowed the build tree's.
- **`agent-tooling` / `policy-check`**: treat as a boundary regression until
  proven otherwise.
- **Green on a stale branch** says little; check the branch is current with
  `master`.

## Where to look

```bash
gh run list --repo Danathar/exult --workflow ci.yml --limit 10
gh run view <run-id> --repo Danathar/exult --log-failed
gh pr checks <pr-number> --repo Danathar/exult
gh pr list --repo Danathar/exult --state all --limit 500 \
  --json number,author,state,createdAt,mergedAt,closedAt,labels,title \
  | node scripts/pr-metrics.mjs
tests/run-unit-tests.sh && tests/e2e/run.sh
```

## Known weak spots

- **Gameplay is not tested in CI.** The engine needs the copyrighted Ultima VII
  data, which cannot be in the repository, so no job plays BG or SI. Rendering,
  audio, usecode against real game scripts and savegame loading of real saves
  are checked only by the owner by hand.
- **Only Linux is built.** A change can break another platform without a check
  noticing; the owner accepts that.
- **Path filters hide the Linux build and CodeQL from some PRs**: docs-only
  changes and changes to agent and repository tooling start neither. That is
  intended.
- **Coverage is a floor, not a target**, and measures lines run, not behaviour.
- **Acceptance rate needs an independent decider**; see
  [metrics.md](metrics.md#how-to-read-the-numbers). The first reading
  ([metrics/2026-10-18.md](metrics/2026-10-18.md)) had no PRs at all.
