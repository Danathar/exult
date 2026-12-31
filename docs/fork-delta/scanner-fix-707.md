# scanner/fix-707

- **Files:** `.github/workflows/ci-linux.yml`, `.github/workflows/codeql.yml`
- **Reason:** Both install build dependencies with `--no-install-recommends`, so a slow Ubuntu mirror has about half as much to download; keep the flag when syncing
- **Upstream status:** not reported
