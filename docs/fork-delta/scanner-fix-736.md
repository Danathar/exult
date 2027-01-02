# scanner/fix-736

- **Files:** `.github/workflows/ci-linux.yml`, `.github/workflows/codeql.yml`
- **Reason:** Both build SDL and Exult on all processors (`$(nproc)`) and set `timeout-minutes`; keep both when syncing
- **Upstream status:** not reported
