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

// A barge that turns around its center gets a new hot spot, so the destination
// of its path (Tile_coord::dest_after_turn) has to move with it. Otherwise the
// barge jumps sideways on its next step.
#include "harness.h"
#include "tiles.h"

TEST(barge_turn_destination_keeps_center_on_target) {
	// A 5x13 ship centered on (100, 100) turns right to go east: its hot spot
	// moves from (102, 106) to (107, 102) and its center rounds to (101, 100).
	// The center was headed for (106, 100).
	const Tile_coord dest = Tile_coord::dest_after_turn(
			Tile_coord(108, 106, 1), Tile_coord(102, 106, 1), Tile_coord(107, 102, 1), Tile_coord(100, 100, 1),
			Tile_coord(101, 100, 1));
	CHECK_EQ(dest.tx, 112);
	CHECK_EQ(dest.ty, 102);
	CHECK_EQ(dest.tz, 1);
}

TEST(barge_turn_destination_wraps_around_the_world) {
	// The hot spot crosses the east edge and the north edge while turning.
	const Tile_coord east = Tile_coord::dest_after_turn(
			Tile_coord(c_num_tiles - 2, 1, 0), Tile_coord(c_num_tiles - 3, 2, 0), Tile_coord(2, c_num_tiles - 2, 0),
			Tile_coord(c_num_tiles - 5, c_num_tiles - 4, 0), Tile_coord(c_num_tiles - 4, c_num_tiles - 4, 0));
	CHECK_EQ(east.tx, 2);
	CHECK_EQ(east.ty, c_num_tiles - 3);
}

TEST(barge_turn_destination_unchanged_without_a_turn) {
	const Tile_coord hot(102, 106, 0);
	const Tile_coord center(100, 100, 0);
	const Tile_coord dest = Tile_coord::dest_after_turn(Tile_coord(108, 106, 0), hot, hot, center, center);
	CHECK_EQ(dest.tx, 108);
	CHECK_EQ(dest.ty, 106);
}
