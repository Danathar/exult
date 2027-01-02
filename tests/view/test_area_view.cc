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
// avatar's map and position. The saves the player did not ask for (a map save,
// and a phone or tablet app going to the background) end the view first, and
// so does a step of the moving barge.
//
// The code under test comes from gamewin.h, gamewin.cc and objs/barge.cc;
// tests/run-unit-tests.sh copies it into the *.inc files.

#include <iostream>
#include <string>
#include <vector>

#define PATCH_INITGAME "initgame"

using std::cout;
using std::endl;
using std::string;

struct Actor;

struct Map_chunk {
	int eggs_checked = 0;

	void activate_eggs(Actor*, int, int, int, int, int) {
		++eggs_checked;
	}

	template <class... Args>
	static bool is_blocked(Args&&...) {
		return false;
	}
};

struct Game_map {
	int       num;
	Map_chunk chunk{};

	Map_chunk* get_chunk(int, int) {
		return &chunk;
	}

	int get_num() const {
		return num;
	}

	bool was_map_modified() const {
		return false;
	}

	void write_static() {}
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

struct Configuration {
	void value(const std::string&, std::string& result, const char* fallback) {
		result = fallback;
	}
};

static Configuration  configuration;
static Configuration* config = &configuration;

struct Audio {
	static Audio* get_ptr() {
		static Audio audio;
		return &audio;
	}

	void pause_audio() {}
};

struct Game {
	static int get_ticks() {
		return 0;
	}
};

struct Time_queue {
	void pause(int) {}
};

static Game_map* gmap = nullptr;    // The current map, as set_map() leaves it.

class Barge_object;

class Game_window {
public:
	Game_map               storage[2] = {{0}, {1}};
	std::vector<Game_map*> maps       = {&storage[0], &storage[1]};
	Game_map*              map        = &storage[0];
	Actor*                 main_actor = nullptr;
	Time_queue             queue;
	Time_queue*            tqueue     = &queue;
	int                    centered   = 0;
	int                    saves      = 0;
	int                    refused    = 0;
	bool                   focus      = true;
	bool                   saving_map = false;

	void set_map(int num) {
		map  = &storage[num];
		gmap = map;
	}

	Barge_object* moving_barge = nullptr;

	Barge_object* get_moving_barge() {
		return moving_barge;
	}

	Actor* get_main_actor() {
		return main_actor;
	}

	void center_view(int tile) {
		centered = tile;
	}

	// The real write() throws while another map is shown.
	void write() {
		++(can_save() ? saves : refused);
	}

	void save_gamedat(const char*, const char*) {}

	void begin_area_view(int num);
	void end_area_view();
	void write_map();
	void lose_focus();

#include "area_view_members_under_test.inc"
};

// lose_focus() saves only in the phone and tablet builds.
#define ANDROID 1
// What Barge_object::step() uses.
static Game_window* gwin = nullptr;

struct Tile_coord {
	int tx = 0, ty = 0, tz = 0;
};

enum {
	MOVE_LEVITATE,
	MOVE_ALL,
	MOVE_SWIM,
	MOVE_WALK
};

template <class... Args>
static void ignore_unused_variable_warning(Args&&...) {}

class Barge_object {
	bool gathered = true;
	bool boat     = false;

	void gather() {}

	Tile_coord get_tile() const {
		return {};
	}

	int get_xtiles() const {
		return 1;
	}

	int get_ytiles() const {
		return 1;
	}

	int get_cx() const {
		return 0;
	}

	int get_cy() const {
		return 0;
	}

	void move(int, int, int) {}

public:
	bool step(Tile_coord t, int frame = -1, bool force = false);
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
	Actor       avatar{&gwin.storage[0], 42};
	gwin.main_actor = &avatar;

	check(gwin.can_save(), "a new window can save");
	gwin.begin_area_view(0);
	check(gwin.can_save(), "a view of the avatar's own map allows saving");

	gwin.begin_area_view(1);
	check(gwin.map == &gwin.storage[1], "the view shows the other map");
	check(!gwin.can_save(), "saving is refused while another map is shown");

	gwin.end_area_view();
	check(gwin.map == &gwin.storage[0], "ending the view restores the avatar's map");
	check(gwin.centered == 42, "ending the view centers on the avatar");
	check(gwin.can_save(), "saving is allowed after the view ends");

	gwin.centered = 0;
	gwin.end_area_view();
	check(gwin.centered == 0, "ending with no view up does nothing");

	gwin.begin_area_view(1);
	gwin.write_map();
	check(gwin.saves == 1 && gwin.refused == 0, "a map save ends the view before saving");

	gwin.begin_area_view(1);
	gwin.lose_focus();
	check(gwin.saves == 2 && gwin.refused == 0, "going to the background ends the view before saving");
	check(gwin.map == &gwin.storage[0], "the background save is of the avatar's map");

	::gwin = &gwin;
	Barge_object barge;
	gwin.begin_area_view(1);
	barge.step(Tile_coord{});
	check(!gwin.can_save(), "a barge that is not the moving one keeps the view");

	gwin.moving_barge       = &barge;
	const int viewed_checks = gwin.storage[1].chunk.eggs_checked;
	barge.step(Tile_coord{});
	check(gwin.can_save(), "a step of the moving barge ends the view");
	check(gwin.storage[0].chunk.eggs_checked == 1 && gwin.storage[1].chunk.eggs_checked == viewed_checks,
		  "the moving barge checks the eggs of its own map");

	if (failures) {
		return 1;
	}
	std::cout << "Area view: all checks passed" << std::endl;
	return 0;
}
