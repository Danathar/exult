# [#697](https://github.com/Danathar/exult/issues/697)

- **Files:** `.github/workflows/ci-linux.yml`, `.github/workflows/codeql.yml`
- **Reason:** Both skip changes that touch only the fork's agent and repository tooling folders; keep those `paths` lines when syncing
- **Upstream status:** not reported
