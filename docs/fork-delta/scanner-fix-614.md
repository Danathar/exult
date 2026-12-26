# Stop superseded pull request workflow runs

- **Files:** `.github/workflows/ci-android.yml`, `.github/workflows/ci-freebsd.yml`, `.github/workflows/ci-ios.yml`, `.github/workflows/ci-linux.yml`, `.github/workflows/ci-macos.yml`, `.github/workflows/ci-msvc.yml`, `.github/workflows/ci-omnios.yml`, `.github/workflows/ci-windows.yml`, `.github/workflows/codeql.yml`, `.github/workflows/format-check.yml`
- **Reason:** A `concurrency` block cancels a run once a newer commit on the same branch starts one, except on `master`, to save build machine time (#614)
- **Upstream status:** not reported
