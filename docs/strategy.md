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
2. **Cross-platform breakage.** Upstream ships the engine on eight CI platforms;
   this fork builds only Linux, so a change can break Windows or Android
   unnoticed. The owner accepted this on 2026-12-29.
3. **Memory safety.** Engine code parses game files and runs usecode; bad data
   must not turn into out-of-bounds access.
4. **Fork drift.** The longer the fork diverges, the harder syncing upstream gets.
5. **Agent overreach**: agents are new to this repository; see
   [agent-boundaries.md](agent-boundaries.md).

## Goals and where they are measured

| goal | measured by | where |
|---|---|---|
| Reach and hold the target ACMM level | open `acmm`-labelled issues | `gh issue list --repo Danathar/exult --label acmm --state open` |
| `master` stays green | `CI` and the upstream `ci-linux` jobs on pushes | `gh run list --repo Danathar/exult --branch master --limit 10` |
| Tests exist and do not regress | `tests/`, `Coverage gate` | [quality.md](quality.md) |
| Change flow is visible | PR counts and times | [metrics.md](metrics.md), [metrics/](metrics/README.md) |
| Agent work is traceable | `Closes #N` on every PR and a ledger | [agent-tasks/](agent-tasks/README.md) |

None is a velocity target.

## Autonomy roadmap

Honest and incremental; each step needs the previous one to hold. Each step
keeps what was planned and adds what happened, with the date.

1. **Bootstrap, 2026-10 (done).** Planned: agents open PRs for ACMM issues; the
   owner reads and merges them (or Hive's serialized lane merges after checks).
   Happened: the `protect master` ruleset was applied on 2026-10-18
   ([branch-protection.md](branch-protection.md); issue #39 closed the same
   day) and agents have been opening PRs since. See the 2026-12-21 reading
   below for the counts.
2. **Small, well-specified issues in Tier 1 and Tier 2 (holds).** Planned: with
   the required-check ruleset in place, agents get small, well-specified
   issues in Tier 1 and Tier 2 paths. Happened: the ruleset is still active
   and the `signature` check was added to it on 2026-11-24.
3. **Wider autonomy (decided 2026-11-23, written into the rules 2026-12-12).**
   Planned: wider agent autonomy for Tier 2, "only if the numbers justify it",
   with Tier 3 staying human-reviewed and no date. Happened: the owner decided
   on 2026-11-23 that Tier 1 and Tier 2 changes merge on green CI, and Tier 3
   changes on green CI plus the hive's reviewer. [risk-tiers.md](risk-tiers.md)
   records it (#577, merged 2026-12-12). Only the paths under "Owner review"
   there still go to the owner.

No rule, tier or check changed by this edit; the roadmap now says what the rule
pages already say.

## Status on 2026-10-18

| measure | reading | how |
|---|---|---|
| PR history | none yet | [metrics/2026-10-18.md](metrics/2026-10-18.md) |
| Tests | no fork-owned test suite on `master` at this date; the tests PR adds one | `git ls-tree master tests/` |
| ACMM | open gap issues #1 to #47 (the issue list says what remains) | `gh issue list --repo Danathar/exult --state open` |

This is a dated reading, left as read. The next reading is a new section.

## Status on 2026-12-21

Read on 2026-12-21 at `origin/master` = `ed079c496`. Left as it was read; the next reading is a new dated section, not
an edit. Pull request counts are all-time, and "closed" includes merged. The previous reading is "Status on 2026-10-18" above.

| measure | reading | how it was read |
|---|---|---|
| Pull requests | 225 closed, 219 merged, 6 closed unmerged, 0 open (the 2026-10-18 reading had none). 210 of the merged ones merged on or after 2026-10-19 | `gh api -X GET search/issues -f q="repo:Danathar/exult is:pr is:merged"`, with `is:closed`, `is:open`, `is:closed is:unmerged` and `is:merged merged:>=2026-10-19` |
| Tests | 29 unit test files under `tests/unit/` (`test_*.cc`), plus the `tests/e2e/` suite; the 2026-10-18 reading had no fork-owned suite | `ls tests/unit/test_*.cc \| wc -l` |
| ACMM | 0 open and 47 closed issues labelled `acmm` | `gh api -X GET search/issues -f q="repo:Danathar/exult is:issue label:acmm is:open"` and `is:closed` |
| Ruleset | `protect master` (id `25350776`) is `active`; created 2026-10-18, last updated 2026-11-24 | `gh api repos/Danathar/exult/rulesets` |
| CI on `master` | the last 10 push runs of `ci.yml` succeeded (2026-12-12 to 2026-12-16) | `gh run list --repo Danathar/exult --workflow ci.yml --branch master --limit 10` |
| Upstream platform builds | 7 of the 8 `ci-*` workflows are `disabled_manually` (`ci-linux`, `ci-windows`, `ci-macos`, `ci-android`, `ci-ios`, `ci-freebsd`, `ci-omnios`); the last run of each was on 2026-10-19. `ci-msvc.yml` is `active` | `gh api repos/Danathar/exult/actions/workflows`, then `gh run list --repo Danathar/exult --workflow <file> --limit 1` |

What the reading says: the fork now has a test suite, a ruleset that has held since
2026-10-18, and 219 merged pull requests, but this reading has no revert count or
review-time figure (the metrics page was last run on 2026-10-18), so it does
not judge review quality. Risk 2 (cross-platform
breakage) is the one the reading shows least covered: seven of the eight
upstream platform builds have not run since 2026-10-19, while
[quality.md](quality.md) still lists the matrix as running and says to treat a
red one as a blocker. Whether to turn them back on is the owner's decision, in
issue #599; this page records the state and does not change it.

## Decision on 2026-12-29: build only for Linux

The owner uses only the Linux version. `ci-windows`, `ci-msvc`, `ci-macos`,
`ci-ios`, `ci-android`, `ci-freebsd` and `ci-omnios` are switched off for good;
`ci-linux`, `CI` and CodeQL stay on. This replaces the decision on #599 and
closes the question the 2026-12-21 reading left open. A switched-off platform
build is not a gap to report (#697).
