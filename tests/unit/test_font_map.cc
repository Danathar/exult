/*
 *  Copyright (C) 2026  The Exult Team
 *
 *  This program is free software; you can redistribute it and/or modify
 *  it under the terms of the GNU General Public License as published by
 *  the Free Software Foundation; either version 2 of the License, or
 *  (at your option) any later version.
 *
 *  This program is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 *  GNU General Public License for more details.
 *
 *  You should have received a copy of the GNU General Public License
 *  along with this program; if not, write to the Free Software
 *  Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA 02111-1307, USA.
 */

// Accented letters (shapes/font_map.cc): the engine draws each one from a single
// font code and stores it as UTF-8, so the two translations must undo each other.
// A mistake here shows up only on screen, or as damaged notes in a saved game.
// The shipped data/fonts/font_map.txt is used, with a small patch on top.
#include "Flex.h"
#include "harness.h"
#include "shapes/font_map.cc"

#include <cstdio>
#include <fstream>
#include <sstream>
#include <string>

namespace {
	std::string shipped_font_map() {
		const std::string source = __FILE__;
		std::ifstream     in(source.substr(0, source.rfind("tests/unit/")) + "data/fonts/font_map.txt", std::ios::binary);
		CHECK(in.good());
		std::ostringstream text;
		text << in.rdbuf();
		return text.str();
	}

	// The map is loaded once, on first use, so every test calls this first.
	void use_test_font_map() {
		static bool done = false;
		if (done) {
			return;
		}
		done = true;
		{
			OFileDataSource out("./exult.flx");
			Flex_writer     writer(out, "unit test", 1);
			const auto      text = shipped_font_map();
			writer.write_object(text.data(), text.size());
		}
		{
			// Two new letters (N with caron and Cyrillic Zhe), a second letter for the code of C cedilla,
			// a new fallback for u umlaut, and lines without a slash.
			std::ofstream patch("./font_map.txt", std::ios::binary);
			patch << "%%section builtin\n:C587/97\n:C48C/01\n:D096/98\n:C588\n%%endsection\n"
				  << "%%section original\n:C587/N\n:C3BC/y\n:C588\n%%endsection\n";
		}
		add_system_path("<DATA>", ".");
		add_system_path("<PATCH>", ".");
		char buf[FONT_MAP_MAX_UTF8_BYTES + 1];
		translate_font_hex_to_utf8('a', buf);
		clear_system_path("<PATCH>");
		std::remove("./exult.flx");
		std::remove("./font_map.txt");
	}

	std::string to_font(std::string text, bool special) {
		use_test_font_map();
		translate_utf8_to_font_hex(text, special);
		return text;
	}

	std::string to_utf8(unsigned char code) {
		use_test_font_map();
		char         buf[FONT_MAP_MAX_UTF8_BYTES + 1] = {'?', '?', '?', '?', '?'};
		const size_t len                              = translate_font_hex_to_utf8(code, buf);
		CHECK_EQ(buf[len], '\0');
		return std::string(buf, len);
	}
}    // namespace

TEST(font_map_letters_become_one_font_code) {
	CHECK_EQ(to_font("\xC3\x87", true), std::string("\x01"));
	CHECK_EQ(to_font("a\xC3\xA9z", true), std::string("a\x03z"));
	CHECK_EQ(to_font("\xC3\xA3\xC3\xB5", true), std::string("\x8E\x8F"));
	CHECK_EQ(to_font("plain text\n", true), std::string("plain text\n"));
}

TEST(font_map_letters_become_plain_ones_for_the_original_font) {
	CHECK_EQ(to_font("f\xC3\xA9 \xC3\x9F", false), std::string("fe ss"));
	CHECK_EQ(to_font("\xC3\x84", false), std::string("AE"));
}

TEST(font_map_leaves_unknown_and_cut_off_letters_alone) {
	for (const bool special : {true, false}) {
		CHECK_EQ(to_font("\xC4\x80", special), std::string("\xC4\x80"));
		CHECK_EQ(to_font("\xE2\x80\x99", special), std::string("\xE2\x80\x99"));
		CHECK_EQ(to_font("a\xC3", special), std::string("a\xC3"));
		CHECK_EQ(to_font("", special), std::string());
	}
}

TEST(font_map_every_code_survives_save_and_load) {
	int letters = 0;
	for (int code = 0; code < 256; ++code) {
		const std::string utf8 = to_utf8(static_cast<unsigned char>(code));
		letters += utf8.size() > 1;
		CHECK_EQ(to_font(utf8, true), std::string(1, static_cast<char>(code)));
	}
	CHECK(letters > 40);
	CHECK_EQ(to_utf8('A'), std::string("A"));
	CHECK_EQ(to_utf8(0x03), std::string("\xC3\xA9"));
}

TEST(font_map_patch_adds_to_the_shipped_map) {
	CHECK_EQ(to_font("\xC5\x87", true), std::string("\x97"));
	CHECK_EQ(to_utf8(0x97), std::string("\xC5\x87"));
	CHECK_EQ(to_font("\xD0\x96", true), std::string("\x98"));
	CHECK_EQ(to_font("\xC5\x87", false), std::string("N"));
	CHECK_EQ(to_font("\xC3\xBC", false), std::string("y"));
	// Two letters may share a code; it is saved as the shipped one.
	CHECK_EQ(to_font("\xC4\x8C", true), std::string("\x01"));
	CHECK_EQ(to_utf8(0x01), std::string("\xC3\x87"));
	// A line without a slash is not an entry.
	for (const bool special : {true, false}) {
		CHECK_EQ(to_font("\xC5\x88", special), std::string("\xC5\x88"));
	}
}

TEST(font_map_usecode_text_follows_the_font_setting) {
	use_test_font_map();
	CHECK(get_font_map_use_special_chars());
	std::string text = "\xC3\xA9";
	translate_usecode_text(text);
	CHECK_EQ(text, std::string("\x03"));
	set_font_map_use_special_chars(false);
	CHECK(!get_font_map_use_special_chars());
	text = "\xC3\xA9";
	translate_usecode_text(text);
	CHECK_EQ(text, std::string("e"));
	set_font_map_use_special_chars(true);
}

TEST(font_map_is_used_for_message_files_once_registered) {
	use_test_font_map();
	const std::string file = "0:caf\xC3\xA9\n";
	const auto        read = [&file] {
        IBufferDataView          in(file.data(), file.size());
        Text_msg_file_reader     reader(in, true);
        std::vector<std::string> strings;
        reader.get_global_section_strings(strings);
        return strings.empty() ? std::string() : strings[0];
	};
	init_font_map();
	const std::string translated = read();
	set_text_msg_translator(nullptr);
	CHECK_EQ(translated, std::string("caf\x03"));
	CHECK_EQ(read(), std::string("caf\xC3\xA9"));
}
