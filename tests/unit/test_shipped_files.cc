// Checks on shipped files that no build in CI would notice being wrong. Exult
// Studio's New Game copies every file in data/estudio/new, so each file in
// ESTUDIO_NEW_FILES (data/Makefile.am) must also be copied by the Windows
// studioinstall target and shipped by the Studio installer script.
#include "harness.h"

#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace {
	std::vector<std::string> read_lines(const std::string& name) {
		const std::string source = __FILE__;
		std::ifstream     in(source.substr(0, source.rfind("tests/unit/")) + name);
		CHECK(in.good());
		std::vector<std::string> lines;
		std::string              line;
		while (std::getline(in, line)) {
			lines.push_back(line);
		}
		return lines;
	}

	std::vector<std::string> studio_new_files() {
		std::vector<std::string> files;
		bool                     in_list = false;
		for (const auto& line : read_lines("data/Makefile.am")) {
			if (!in_list) {
				in_list = line.rfind("ESTUDIO_NEW_FILES =", 0) == 0;
				continue;
			}
			std::istringstream words(line);
			std::string        file;
			words >> file;
			files.push_back(file.substr(file.rfind('/') + 1));
			if (line.back() != '\\') {
				break;
			}
		}
		return files;
	}

	// The file name patterns that follow 'prefix' at the start of a line.
	std::vector<std::string> patterns(const std::string& name, const std::string& prefix) {
		std::vector<std::string> found;
		for (const auto& line : read_lines(name)) {
			if (line.rfind(prefix, 0) == 0) {
				found.push_back(line.substr(prefix.size(), line.find_first_of(" ;", prefix.size()) - prefix.size()));
			}
		}
		return found;
	}

	// A pattern is a file name or '*.ext'.
	bool covers(const std::vector<std::string>& list, const std::string& file) {
		for (const auto& pattern : list) {
			if (pattern == file) {
				return true;
			}
			if (pattern.rfind("*.", 0) == 0 && file.size() >= pattern.size()
				&& file.compare(file.size() - pattern.size() + 1, std::string::npos, pattern, 1) == 0) {
				return true;
			}
		}
		return false;
	}

	void check_covered(const std::string& name, const std::string& prefix) {
		const auto files = studio_new_files();
		CHECK(!files.empty());
		const auto list = patterns(name, prefix);
		for (const auto& file : files) {
			if (!covers(list, file)) {
				std::cerr << name << " does not ship " << file << '\n';
				CHECK(covers(list, file));
			}
		}
	}
}    // namespace

namespace {
	// The words of every binding of 'key' in a default key file, comment removed.
	std::vector<std::string> bindings(const std::string& name, const std::string& key) {
		std::vector<std::string> found;
		for (const auto& line : read_lines(name)) {
			std::istringstream words(line.substr(0, line.find('#')));
			std::string        word;
			if (!(words >> word) || word != key) {
				continue;
			}
			std::string binding;
			while (words >> word) {
				binding += binding.empty() ? word : ' ' + word;
			}
			found.push_back(binding);
		}
		return found;
	}
}    // namespace

// Shape 650 is the sextant in both games.
TEST(x_key_uses_the_sextant) {
	for (const char* name : {"data/bg/defaultkeys.txt", "data/si/defaultkeys.txt"}) {
		const auto found = bindings(name, "X");
		CHECK_EQ(found.size(), size_t(1));
		CHECK(!found.empty() && found.front() == "useitem 650");
	}
}

TEST(windows_studio_install_copies_every_new_game_file) {
	check_covered("Makefile.mingw", "\tcp data/estudio/new/");
}

TEST(windows_studio_installer_ships_every_new_game_file) {
	check_covered("win32/exult_studio_installer.iss", "Source: Studio\\data\\estudio\\new\\");
}
