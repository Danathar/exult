# [#607](https://github.com/Danathar/exult/issues/607)

- **Files:** `ios/Exult.xcodeproj/project.pbxproj`, `android/Makefile.am`, `android/app/build.gradle.in`, `android/app/src/main/cpp/dependencies/exult/CMakeLists.txt.in`
- **Reason:** The fork's headers `headers/weather_save.h` and `headers/saveinfo_checks.h` are listed in the Xcode project, and the Android engine build gets the build tree's `data/` through `EXULT_DATA_BUILD_DIR` (the fork writes `exult_flx.h` there since #75), so `ci-ios` and `ci-android` find them
- **Upstream status:** not reported
