// The table at the start of 'schedule.dat' (headers/schedule_table.h): an NPC
// the file does not cover has no list, and damaged numbers are not believed.
#include "harness.h"
#include "schedule_table.h"

#include <sstream>
#include <string>

namespace {
	std::string word(int n) {
		return {static_cast<char>(n & 0xff), static_cast<char>((n >> 8) & 0xff)};
	}

	std::string dword(unsigned n) {
		return word(n & 0xffff) + word(n >> 16);
	}

	Schedule_table load(const std::string& data) {
		std::istringstream in(data);
		IStreamDataSource  source(&in);
		return read_schedule_table(source);
	}
}    // namespace

TEST(schedule_table_original_format) {
	// Three slots: the Avatar's, then NPC 1 with two entries and NPC 2 with one.
	const Schedule_table table = load(dword(3) + word(0) + word(2) + word(3) + std::string(12, 'x'));
	CHECK_EQ(table.entsize, 4);
	CHECK_EQ(table.num_script_names, 0);
	CHECK_EQ(table.get_count(1), 2);
	CHECK_EQ(table.get_count(2), 1);
	CHECK(table.has_npc(1));
	CHECK(table.has_npc(2));
}

TEST(schedule_table_exult_formats) {
	const Schedule_table v1 = load(dword(0xffffffffU) + dword(2) + word(0) + word(5));
	CHECK_EQ(v1.entsize, 8);
	CHECK_EQ(v1.num_script_names, 0);
	CHECK_EQ(v1.get_count(1), 5);
	const Schedule_table v2 = load(dword(0xfffffffeU) + dword(2) + word(7) + word(0) + word(5));
	CHECK_EQ(v2.entsize, 8);
	CHECK_EQ(v2.num_script_names, 7);
	CHECK_EQ(v2.get_count(1), 5);
}

TEST(schedule_table_npc_not_in_file) {
	// The last offset is the lowest one, so a value read past the end is no lower.
	const Schedule_table table = load(dword(2) + word(0) + word(0));
	for (const int npc_num : {-1, 0, 2, 3, 256}) {
		CHECK(!table.has_npc(npc_num));
		CHECK_EQ(table.get_count(npc_num), 0);
	}
}

TEST(schedule_table_npc_with_empty_list) {
	const Schedule_table table = load(dword(2) + word(0) + word(0));
	CHECK(table.has_npc(1));
	CHECK_EQ(table.get_count(1), 0);
}

TEST(schedule_table_damaged) {
	// Offsets that go down or are negative.
	const Schedule_table down = load(dword(3) + word(4) + word(1) + word(2));
	CHECK(!down.has_npc(1));
	CHECK_EQ(down.get_count(1), 0);
	CHECK_EQ(down.get_count(2), 1);
	CHECK(!load(dword(2) + word(0xfff0) + word(3)).has_npc(1));
	// More NPC's than there is data for, a negative number, and no data.
	CHECK_EQ(load(dword(0x7fffffffU) + word(0) + word(1)).offsets.size(), size_t(2));
	CHECK_EQ(load(dword(0xfffffff0U) + word(0) + word(1)).offsets.size(), size_t(0));
	CHECK_EQ(load("").offsets.size(), size_t(0));
	CHECK_EQ(load("ab").offsets.size(), size_t(0));
}
