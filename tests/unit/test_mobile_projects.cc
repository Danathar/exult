// Checks on the Android and iOS project files that only a mobile build in CI
// would notice being wrong, and only after the ci-android and ci-ios workflows
// run (they skip pull requests that touch neither platform).
//
// iOS: Xcode finds a quoted '#include "x.h"' through the project's header map,
// so a header in headers/ that the project does not list is "not found".
//
// Android: the engine is built by a CMake external project in a build tree of
// its own with --disable-data, so the generated headers (exult_flx.h and the
// rest) written by data/ in the main build tree are only found if the build
// directory is passed down: Makefile.am -> gradle -> CMake -> configure.
#include "harness.h"

#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace {
	std::string repo_root() {
		const std::string source = __FILE__;
		return source.substr(0, source.rfind("tests/unit/"));
	}

	std::string read_file(const std::string& name) {
		std::ifstream in(repo_root() + name);
		CHECK(in.good());
		return std::string(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
	}

	bool contains(const std::string& text, const std::string& what) {
		return text.find(what) != std::string::npos;
	}
}    // namespace

TEST(ios_project_lists_every_shared_header) {
	const std::string project = read_file("ios/Exult.xcodeproj/project.pbxproj");
	int               headers = 0;
	for (const auto& entry : std::filesystem::directory_iterator(repo_root() + "headers")) {
		const std::string name      = entry.path().filename().string();
		const std::string extension = entry.path().extension().string();
		if (extension != ".h" && extension != ".hpp") {
			continue;
		}
		++headers;
		if (!contains(project, "/* " + name + " */")) {
			std::cerr << "ios/Exult.xcodeproj does not list headers/" << name << '\n';
			CHECK(contains(project, "/* " + name + " */"));
		}
	}
	CHECK(headers > 0);
}

TEST(android_passes_the_data_build_dir_to_the_engine_build) {
	const std::string name = "EXULT_DATA_BUILD_DIR";
	CHECK(contains(read_file("android/Makefile.am"), "--project-prop " + name + "=$(abs_top_builddir)/data"));
	CHECK(contains(read_file("android/app/build.gradle.in"), "\"-D" + name + "=\" + project.getProperty('" + name + "')"));
	// ExternalProject_Add shell-quotes each argument of a step as a whole, so a
	// 'CPPFLAGS="-I... $CPPFLAGS"' prefix would run as a command name and fail
	// with "not found": pass it as one configure argument. The generated headers are
	// included both bare ("exult_flx.h", found in data/) and with a "data/" prefix
	// ("data/exult_bg_flx.h", found in the build dir above it), so it needs both -I.
	const std::string cmake = read_file("android/app/src/main/cpp/dependencies/exult/CMakeLists.txt.in");
	CHECK(contains(cmake, "<SOURCE_DIR>/configure \"CPPFLAGS=-I@" + name + "@ -I@" + name + "@/..\" "));
	CHECK(!contains(cmake, "CPPFLAGS=\""));
}
