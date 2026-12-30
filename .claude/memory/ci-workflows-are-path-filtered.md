# The upstream ci-* workflows are path-filtered

**Date:** 2026-10-18
**Wrong:** treating "all checks green" on a docs- or `.md`-only PR as proof the
code still builds.
**Right:** `ci-linux.yml` (and the other `ci-*.yml`) list `paths` that exclude
`docs/**`, `**.md`, `**README**`, `**.txt`, `.clang*`, `.gitignore`,
`.gitattributes` and most of `.github/workflows/*`. Such PRs get only the
repository's own checks. `**.md` is excluded at any depth, so Markdown under `.claude/` or `.github/prompts/`
is skipped; a non-Markdown file such as `.editorconfig` is not excluded and
does trigger the build. `format-check.yml` runs on every PR
but is informational (`continue-on-error`).
Since 2026-12-29 only Linux is built (see `AGENTS.md`), and `ci-linux.yml` and
`codeql.yml` also skip `.claude/**`, `.cursor/**`, `.github/**` (except their
own file), `policies/**`, `scripts/**`, the top-level `tests/**` and
`risk-config.json`.
**Why it matters:** a build break can hide behind a PR that never built.
**Evidence:** `on.pull_request.paths` in `.github/workflows/ci-linux.yml`;
`.github/workflows/format-check.yml`.
