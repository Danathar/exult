# scanner-fix-692

- **Files:** `.github/workflows/ci-android.yml`, `.github/workflows/ci-ios.yml`, `.github/workflows/ci-macos.yml`
- **Reason:** The iOS, macOS and Android builds skip changes to fork-only folders that the game build does not use (#692)
- **Upstream status:** not reported
