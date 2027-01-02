/*
 *  Copyright (C) 2027  The Exult Team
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

// UI_display_area with flag 2 leaves a view up, which may show another map.
// Saving is refused while it does, and ending the view goes back to the
// avatar's map and position.
//
// The code under test comes from gamewin.h and gamewin.cc;
// tests/run-unit-tests.sh copies it into the *.inc files.

#include <iostream>

struct Game_map {
	int num;

	int get_num() const {
		return num;
	}
};

struct Actor {
	Game_map* own_map;
	int       tile;

	Game_map* get_map() {
		return own_map;
	}

	int get_tile() const {
		return tile;
	}
};

class Game_window {
public:
	Game_map  maps[2]    = {{0}, {1}};
	Game_map* map        = &maps[0];
	Actor*    main_actor = nullptr;
	int       centered   = 0;

	void set_map(int num) {
		map = &maps[num];
	}

	void center_view(int tile) {
		centered = tile;
	}

	void begin_area_view(int num);
	void end_area_view();

#include "area_view_members_under_test.inc"
};

#include "area_view_under_test.inc"

static int failures = 0;

static void check(bool ok, const char* what) {
	if (!ok) {
		std::cerr << "FAIL: " << what << std::endl;
		++failures;
	}
}

int main() {
	Game_window gwin;
	Actor       avatar{&gwin.maps[0], 42};
	gwin.main_actor = &avatar;

	check(gwin.can_save(), "a new window can save");
	gwin.begin_area_view(0);
	check(gwin.can_save(), "a view of the avatar's own map allows saving");

	gwin.begin_area_view(1);
	check(gwin.map == &gwin.maps[1], "the view shows the other map");
	check(!gwin.can_save(), "saving is refused while another map is shown");

	gwin.end_area_view();
	check(gwin.map == &gwin.maps[0], "ending the view restores the avatar's map");
	check(gwin.centered == 42, "ending the view centers on the avatar");
	check(gwin.can_save(), "saving is allowed after the view ends");

	gwin.centered = 0;
	gwin.end_area_view();
	check(gwin.centered == 0, "ending with no view up does nothing");

	if (failures) {
		return 1;
	}
	std::cout << "Area view: all checks passed" << std::endl;
	return 0;
}
