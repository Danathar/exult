# Strategy

Why `Danathar/exult` exists, what it will not do, what puts it at risk, which
goals are measured and where, and what the first reading said. Written
modestly: this is a personal fork, not a product roadmap. Agent rules are in
[AGENTS.md](../AGENTS.md); how agents share the repository is in
[multi-agent.md](multi-agent.md).

## Why this fork exists

- Upstream [Exult](https://github.com/exult/exult) is a C++17 engine that runs
  Ultima VII (Black Gate and Serpent Isle) on modern systems, with Exult
  Studio, the `ucc` usecode compiler and asset tools (`expack`, `ipack`,
  `shp2pcx`, `splitshp`). The engine needs the player's own copy of the games.
- The fork is the owner's place to try changes, and to try managing a large
  existing C++ codebase with AI agents (the owner's Hive system) under
  guardrails, with the human owner deciding what lands. It does not replace
  upstream; upstream changes come in when the owner syncs them.
- Licence: GPL-2.0-or-later ([COPYING](../COPYING)).

## What it will not do

- Contain Ultima VII game data or other copyrighted assets.
- Open issues or PRs on upstream from agent work.
- Let an agent merge its own PR or widen its own permissions.
- Change savegame or data-file formats casually.

## Real risks, in order

1. **Savegame and data-file compatibility.** Silent corruption of years-old saves.
2. **Cross-platform breakage.** The engine ships on eight upstream CI platforms; a
   Linux-only check can pass while Windows or Android fails.
3. **Memory safety.** Engine code parses game files and runs usecode; bad data
   must not turn into out-of-bounds access.
4. **Fork drift.** The longer the fork diverges, the harder syncing upstream gets.
5. **Agent overreach**: agents are new to this repository; see
   [agent-boundaries.md](agent-boundaries.md).

## Goals and where they are measured

| goal | measured by | where |
|---|---|---|
| Reach and hold the target ACMM level | open `acmm`-labelled issues | `gh issue list --repo Danathar/exult --label acmm --state open` |
| `master` stays green | `CI` and the upstream `ci-*` jobs on pushes | `gh run list --repo Danathar/exult --branch master --limit 10` |
| Tests exist and do not regress | `tests/`, `Coverage gate` | [quality.md](quality.md) |
| Change flow is visible | PR counts and times | [metrics.md](metrics.md), [metrics/](metrics/README.md) |
| Agent work is traceable | `Closes #N` on every PR and a ledger | [agent-tasks/](agent-tasks/README.md) |

None is a velocity target.

## Autonomy roadmap

Honest and incremental; each step needs the previous one to hold.

1. **Done (bootstrap, 2026-10):** agents opened PRs for ACMM issues; the owner
   read and merged them (or Hive's serialized lane merged after checks).
2. **Done (2026-10-18):** with the required-check ruleset in place (issue #39,
   [branch-protection.md](branch-protection.md)), agents get small,
   well-specified issues in Tier 1 and Tier 2 paths.
3. **Taken by the owner on 2026-11-23, applied 2026-12-11 (#577):** Tier 1 and
   Tier 2 merge on green CI, and Tier 3 on CI plus the hive's reviewer. The
   owner still reviews the short list under "Owner review" in
   [risk-tiers.md](risk-tiers.md#owner-review) (the ruleset, CODEOWNERS,
   `COPYING`, and any new permission, token scope, secret or signing key).
   Any further step has no date; the PR metrics and review outcomes decide it.

## Status on 2026-10-18

| measure | reading | how |
|---|---|---|
| PR history | none yet | [metrics/2026-10-18.md](metrics/2026-10-18.md) |
| Tests | no fork-owned test suite on `master` at this date; the tests PR adds one | `git ls-tree master tests/` |
| ACMM | open gap issues #1 to #47 (the issue list says what remains) | `gh issue list --repo Danathar/exult --state open` |

This is a dated reading, left as read. The next reading is a new section.

## Status on 2026-12-21

Read on 2026-12-21 at `master` = `ed079c496` (2026-12-16), with `exult/exult`
`master` at `2d5a9a245` (2026-12-14). Left as it was read; the next reading is a
new dated section, not an edit. "Last 30 days" means since 2026-11-21 00:00 UTC.
"The command filter" means `.claude/` and `tests/fixtures/gate-refusal-corpus.json`.
"The platform matrix" means the upstream `ci-linux`, `ci-windows`, `ci-macos`,
`ci-msvc`, `ci-android`, `ci-ios`, `ci-freebsd` and `ci-omnios` workflows.

| measure | reading | how it was read |
|---|---|---|
| Pull requests | 225 closed, 219 merged (97.3%), median time to merge 24 min; the Hive App opened 185 (182 merged). Last 30 days: 59 closed, 53 merged (89.8%), Hive App 52 of 55, owner 1 of 4. No merged change has been reverted | `node scripts/pr-metrics.mjs`, see [metrics/](metrics/README.md); `git log -i --grep='^revert' --since=2026-10-12` |
| Last 30 days | 52 non-merge commits; 21 touch the command filter, 21 `docs/`, 6 the workflows, 16 engine, tool or build files | `git log --no-merges --since="2026-11-21 00:00 UTC" -- <paths>` |
| Tests | 29 unit test files in `tests/unit/` and the tool checks in `tests/e2e/`, run by `CI` on every PR | `ls tests/unit/test_*.cc` |
| CI on `master` | `CI`, `Coverage gate`, `Policy check` and `Agent tooling`: the last 6 push runs of each succeeded; `Nightly compliance`: the last 6 runs succeeded | `gh run list --repo Danathar/exult --workflow <file> --branch master --limit 6` |
| Platform matrix | only `ci-msvc` runs. The other seven have been disabled since 2026-10-19, when 42 PRs were opened in a day and the jobs queued for hours (#222). Since then 104 non-merge commits changed engine, build or platform files, among them the graphics-card scalers (#569, #570, #574) and an Android build fix (#595), built on Linux (gcc) and MSVC only. Issue #599 asks the owner whether to turn them back on | `gh api repos/Danathar/exult/actions/workflows --jq '.workflows[] \| [.path, .state] \| @tsv'` |
| Upstream sync | the fork and upstream share `58f31e831` (2026-10-12); 114 upstream commits are not in the fork's history, because upstream arrives as snapshot ports (#562, #588, #595), not merges. Snapshot `v1.13.1.20261221` is open as #598 | `gh api repos/exult/exult/compare/master...Danathar:exult:master` |
| Fork delta | 88 entries in [fork-delta/](fork-delta/); 77 are `not reported` upstream, the other 11 reported or fixed there | `grep -h 'Upstream status' docs/fork-delta/*.md` |
| ACMM | no open `acmm` issue | `gh issue list --repo Danathar/exult --label acmm --state open` |

What the reading says: the change flow works. Almost every PR merges, quickly,
and none has been undone. Autonomy has already moved past step 3 of the roadmap
above, by the owner's decision. The weak spot is risk 2: the platform matrix
that would catch a Windows, Mac or Android break has not run for two months, so
that risk is unguarded rather than measured. Risk 4 is growing slowly: 77 fork
changes to upstream files are not yet offered upstream, and each one is a place
a future sync can conflict.
