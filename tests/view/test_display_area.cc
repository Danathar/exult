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

// UI_display_area paints a box in the middle of the game area. Whatever the
// size of the box, the tile asked for must show at its centre.
//
// paint_map_at_tile() takes the tile at the left and top of the whole game
// area and uses the box only to clip.
//
// The code under test comes from usecode/intrinsics.cc;
// tests/run-unit-tests.sh copies it into display_area_under_test.inc.

#include "exult_constants.h"

#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

struct Usecode_value {
	long                       value = 0;
	std::vector<Usecode_value> elems;

	Usecode_value() = default;

	Usecode_value(long v) : value(v) {}

	Usecode_value(std::vector<Usecode_value> e) : elems(std::move(e)) {}

	size_t get_array_size() const {
		return elems.size();
	}

	long get_int_value() const {
		return value;
	}

	const Usecode_value& get_elem(int i) const {
		return elems[i];
	}
};

struct Tile_coord {
	int tx, ty, tz;

	Tile_coord(int x, int y, int z) : tx(x), ty(y), tz(z) {}
};

struct Game_map {
	int get_num() const {
		return 0;
	}
};

struct Actor {
	int get_tile() const {
		return 0;
	}
};

struct Game_window {
	int      game_width  = 320;
	int      game_height = 200;
	Game_map map;
	Actor    avatar;
	// What paint_map_at_tile() was last called with.
	int x = 0, y = 0, w = 0, h = 0, toptx = 0, topty = 0;

	void end_area_view() {}

	void begin_area_view(int) {}

	void center_view(const Tile_coord&) {}

	void center_view(int) {}

	void paint() {}

	void show() {}

	void clear_screen() {}

	void set_map(int) {}

	Game_map* get_map() {
		return &map;
	}

	Actor* get_main_actor() {
		return &avatar;
	}

	int get_game_width() const {
		return game_width;
	}

	int get_game_height() const {
		return game_height;
	}

	int is_in_dungeon() const {
		return 0;
	}

	void set_in_dungeon(int) {}

	void paint_map_at_tile(int px, int py, int pw, int ph, int tx, int ty, int) {
		x     = px;
		y     = py;
		w     = pw;
		h     = ph;
		toptx = tx;
		topty = ty;
	}
};

struct Shape_frame {
	int get_width() const {
		return 0;
	}

	int get_height() const {
		return 0;
	}

	int get_xleft() const {
		return 0;
	}

	int get_yabove() const {
		return 0;
	}
};

enum { SF_SPRITES_VGA };

struct ShapeID {
	ShapeID(int, int, int) {}

	Shape_frame* get_shape() {
		static Shape_frame frame;
		return &frame;
	}
};

struct Shape_manager {
	void paint_shape(int, int, Shape_frame*, bool) {}
};

struct Touch_ui {
	void hideGameControls() {}

	void showGameControls() {}
};

struct Face_stats {
	static bool Visible() {
		return false;
	}

	static void HideGump() {}

	static void ShowGump() {}
};

using ShortcutBar_gump = Face_stats;

struct Mouse {
	enum Mouse_shapes { hand };
};

static bool Get_click(int&, int&, Mouse::Mouse_shapes, char*, bool, void*) {
	return true;
}

static Game_window    window;
static Game_window*   gwin = &window;
static Shape_manager  shapes;
static Shape_manager* sman    = &shapes;
static Touch_ui*      touchui = nullptr;
static Usecode_value  no_ret;

#define USECODE_INTRINSIC(NAME) static Usecode_value UI_##NAME(std::vector<Usecode_value>& parms)
#include "display_area_under_test.inc"

static int failures = 0;

// Show tile (1000, 2000) and check which tile ends up in the middle of the box.
static void check_centred(int width, int height, std::vector<Usecode_value> extra, int box_w, int box_h, const char* what) {
	window.game_width  = width;
	window.game_height = height;
	std::vector<Usecode_value> parms{Usecode_value(std::vector<Usecode_value>{1000, 2000, 0})};
	parms.insert(parms.end(), extra.begin(), extra.end());
	UI_display_area(parms);
	const int centre_tx = window.toptx + (window.x + window.w / 2) / c_tilesize;
	const int centre_ty = window.topty + (window.y + window.h / 2) / c_tilesize;
	if (window.w != box_w || window.h != box_h || centre_tx != 1000 || centre_ty != 2000) {
		std::cerr << "FAIL: " << what << ": box " << window.w << "x" << window.h << " centred on " << centre_tx << ", "
				  << centre_ty << std::endl;
		++failures;
	}
}

int main() {
	const Usecode_value small(std::vector<Usecode_value>{10, 10});
	check_centred(320, 200, {}, 320, 200, "no flags");
	check_centred(640, 400, {}, 320, 200, "no flags, large game area");
	check_centred(320, 200, {4}, 320, 200, "full game area");
	check_centred(320, 200, {4, small}, 80, 80, "smaller area");
	check_centred(640, 400, {4, small}, 80, 80, "smaller area, large game area");

	if (failures) {
		return 1;
	}
	std::cout << "Display area: all checks passed" << std::endl;
	return 0;
}
