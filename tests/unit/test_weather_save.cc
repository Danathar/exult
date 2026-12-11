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
 *  Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.
 */

// Active weather at the end of 'gamedat/gamewin.dat' (headers/weather_save.h):
// what is written reads back the same, savegames from before the weather was
// saved read as no weather, and a damaged block from a savegame never reads
// more than its one-byte count allows or yields a weather the game cannot start.
#include "harness.h"
#include "weather_save.h"

#include <sstream>
#include <string>
#include <vector>

namespace {
	std::string save(const std::vector<Saved_weather>& weather) {
		std::ostringstream os;
		OStreamDataSource  out(&os);
		write_saved_weather(out, weather);
		return os.str();
	}

	std::vector<Saved_weather> load(const std::string& data) {
		IBufferDataView in(data.data(), data.size());
		return read_saved_weather(in);
	}

	// One record as write_saved_weather() lays it out.
	std::string record(int type, int minutes, int tx, int ty, int tz) {
		std::ostringstream os;
		OStreamDataSource  out(&os);
		out.write1(type);
		out.write2(minutes);
		out.write2(static_cast<uint16>(tx));
		out.write2(static_cast<uint16>(ty));
		out.write2(static_cast<uint16>(tz));
		return os.str();
	}
}    // namespace

TEST(weather_save_round_trip_keeps_order_time_and_egg) {
	const std::vector<Saved_weather> weather
			= {{3, 6000, Tile_coord(2600, 300, 0)}, {4, 12, Tile_coord(-1, -1, -1)}, {6, 1, Tile_coord(10, 20, 5)}};
	const std::string data = save(weather);
	CHECK_EQ(data.size(), size_t(1 + 3 * 9));
	const auto back = load(data);
	CHECK_EQ(back.size(), size_t(3));
	for (size_t i = 0; i < back.size() && i < weather.size(); i++) {
		CHECK_EQ(back[i].type, weather[i].type);
		CHECK_EQ(back[i].minutes, weather[i].minutes);
		CHECK(back[i].eggloc == weather[i].eggloc);
	}
}

TEST(weather_save_no_weather_is_one_zero_byte) {
	const std::string data = save({});
	CHECK_EQ(data, std::string(1, '\0'));
	CHECK(load(data).empty());
}

TEST(weather_save_old_savegame_without_the_block_reads_as_none) {
	// Savegames from before the weather was saved end at the infravision
	// byte, so the reader sees no data at all.
	CHECK(load(std::string()).empty());
}

TEST(weather_save_cut_short_record_ends_the_list) {
	std::string data = std::string(1, '\2') + record(1, 30, 5, 6, 0) + record(2, 40, 7, 8, 0);
	data.resize(data.size() - 3);
	const auto back = load(data);
	CHECK_EQ(back.size(), size_t(1));
	if (!back.empty()) {
		CHECK_EQ(back[0].type, 1);
		CHECK_EQ(back[0].minutes, 30);
	}
}

TEST(weather_save_count_larger_than_data_reads_only_what_is_there) {
	// A count of 255 followed by a single record: the reader stops at the end.
	const std::string data = std::string(1, '\xff') + record(5, 9, 1, 2, 3);
	const auto        back = load(data);
	CHECK_EQ(back.size(), size_t(1));
}

TEST(weather_save_reads_no_more_records_than_the_count) {
	// Whatever follows the counted records is not weather.
	const std::string data = std::string(1, '\1') + record(1, 30, 5, 6, 0) + record(2, 40, 7, 8, 0);
	const auto        back = load(data);
	CHECK_EQ(back.size(), size_t(1));
	if (!back.empty()) {
		CHECK_EQ(back[0].type, 1);
	}
}

TEST(weather_save_writes_negative_minutes_as_zero) {
	const std::string data = save({{2, -5, Tile_coord(1, 1, 0)}});
	CHECK_EQ(data, std::string(1, '\1') + record(2, 0, 1, 1, 0));
	CHECK(load(data).empty());
}

TEST(weather_save_skips_unknown_numbers_and_finished_weather) {
	const std::string data = std::string(1, '\5') + record(0, 10, 0, 0, 0) + record(7, 10, 0, 0, 0)
							 + record(255, 10, 0, 0, 0) + record(2, 0, 0, 0, 0) + record(6, 10, 0, 0, 0);
	const auto back = load(data);
	CHECK_EQ(back.size(), size_t(1));
	if (!back.empty()) {
		CHECK_EQ(back[0].type, 6);
	}
}

TEST(weather_save_restorable_numbers) {
	CHECK(!is_restorable_weather(0));
	CHECK(is_restorable_weather(1));
	CHECK(is_restorable_weather(6));
	CHECK(!is_restorable_weather(7));
	CHECK(!is_restorable_weather(-1));
}

TEST(weather_save_clamps_minutes_to_sixteen_bits) {
	const auto back = load(save({{2, 70000, Tile_coord(1, 1, 0)}}));
	CHECK_EQ(back.size(), size_t(1));
	if (!back.empty()) {
		CHECK_EQ(back[0].minutes, 0xffff);
	}
}

TEST(weather_save_more_than_count_can_hold_keeps_newest) {
	std::vector<Saved_weather> weather;
	for (int i = 0; i < 300; i++) {
		weather.push_back({1 + i % 6, i + 1, Tile_coord(i, 0, 0)});
	}
	const std::string data = save(weather);
	CHECK_EQ(data.size(), size_t(1 + 255 * 9));
	const auto back = load(data);
	CHECK_EQ(back.size(), size_t(255));
	if (back.size() == 255) {
		CHECK_EQ(back.front().minutes, 46);
		CHECK_EQ(back.back().minutes, 300);
	}
}
