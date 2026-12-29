/*
 *  Copyright (C) 2026 The Exult Team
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

// The check Game_map::delete_terrain makes before it frees a terrain that all
// maps share (headers/terrain_usage.h): a use on any loaded map counts, not
// only one on the current map. Also the search that loads the maps not opened
// yet before terrains are deleted, inserted or swapped.
#include "terrain_usage.h"

#include "harness.h"
#include "utils.h"

#include <string>
#include <vector>

namespace {
	// Stands in for Game_map, which needs SDL. Every chunk uses 'fill' except one.
	struct Fake_map {
		int fill;
		int special_cx = -1;
		int special_cy = -1;
		int special    = -1;

		int get_terrain_num(int cx, int cy) const {
			const bool in_range = cx >= 0 && cx < c_num_chunks && cy >= 0 && cy < c_num_chunks;
			if (!in_range) {
				CHECK(in_range);
				return -1;
			}
			return cx == special_cx && cy == special_cy ? special : fill;
		}
	};

	// Stands in for Game_window: notes which maps it was asked to load.
	struct Fake_window {
		std::vector<int> loaded;

		void get_map(int num) {
			loaded.push_back(num);
		}
	};
}    // namespace

TEST(terrain_used_only_on_another_map_counts_as_used) {
	const Fake_map                     current{1};
	const Fake_map                     other{2, 5, 100, 7};
	const std::vector<const Fake_map*> maps{&current, &other};
	CHECK(Is_terrain_used(maps, 1));
	CHECK(Is_terrain_used(maps, 2));
	CHECK(Is_terrain_used(maps, 7));
}

TEST(terrain_used_on_no_map_is_unused) {
	const Fake_map                     current{1};
	const Fake_map                     other{2, 5, 100, 7};
	const std::vector<const Fake_map*> maps{&current, &other};
	CHECK(!Is_terrain_used(maps, 0));
	CHECK(!Is_terrain_used(maps, 6));
	CHECK(!Is_terrain_used(maps, 8));
	CHECK(!Is_terrain_used(std::vector<const Fake_map*>{}, 0));
}

TEST(terrain_use_is_found_past_a_map_number_that_is_not_loaded) {
	const Fake_map                     first{1};
	const Fake_map                     third{3};
	const std::vector<const Fake_map*> maps{&first, nullptr, &third};
	CHECK(Is_terrain_used(maps, 3));
	CHECK(!Is_terrain_used(maps, 2));
}

TEST(terrain_use_is_found_in_the_corner_chunks) {
	const int last = c_num_chunks - 1;
	for (const int cx : {0, last}) {
		for (const int cy : {0, last}) {
			const Fake_map                     map{0, cx, cy, 9};
			const std::vector<const Fake_map*> maps{&map};
			CHECK(Is_terrain_used(maps, 9));
		}
	}
}

TEST(every_map_with_a_directory_is_loaded) {
	const std::string root("unit_maps_dir");
	U7rmdir(root.c_str(), true);
	// Map 1 is in both places, 3 only in the original data, 0x20 and 0xff
	// only in the patch, after gaps in the numbers.
	for (const char* dir : {"/static/map01", "/patch/map01", "/static/map03", "/patch/map20", "/patch/mapff"}) {
		CHECK_EQ(U7mkdir((root + dir).c_str(), 0755, true), 0);
	}
	add_system_path("<STATIC>", root + "/static");
	add_system_path("<PATCH>", root + "/patch");
	Fake_window win;
	Load_existing_maps(win);
	CHECK(win.loaded == (std::vector<int>{1, 3, 0x20, 0xff}));

	// Without a patch directory, only the original maps are there.
	clear_system_path("<PATCH>");
	Fake_window no_patch;
	Load_existing_maps(no_patch);
	CHECK(no_patch.loaded == (std::vector<int>{1, 3}));

	clear_system_path("<STATIC>");
	U7rmdir(root.c_str(), true);
}
