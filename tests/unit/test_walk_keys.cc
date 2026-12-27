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


// Holding two arrow keys walks diagonally (headers/walk_keys.h): every set of
// held cardinal directions gives the expected step, opposite keys cancel, and a
// key whose release was never delivered is forgotten.
#include "harness.h"
#include "walk_keys.h"

#include <map>

namespace {
	struct Held {
		int scancode;
	};
}    // namespace

TEST(walk_keys_every_combination_of_directions) {
	const unsigned n = WALKDIR_NORTH;
	const unsigned e = WALKDIR_EAST;
	const unsigned s = WALKDIR_SOUTH;
	const unsigned w = WALKDIR_WEST;
	const struct {
		unsigned held;
		int      dx;
		int      dy;
	} cases[] = {
			{            0,  0,  0},
			{            n,  0, -1},
			{            e,  1,  0},
			{            s,  0,  1},
			{            w, -1,  0},
			{        n | e,  1, -1},
			{        s | e,  1,  1},
			{        s | w, -1,  1},
			{        n | w, -1, -1},
			{        n | s,  0,  0},
			{        e | w,  0,  0},
			{    n | e | s,  1,  0},
			{    e | s | w,  0,  1},
			{    n | s | w, -1,  0},
			{    n | e | w,  0, -1},
			{n | e | s | w,  0,  0},
	};
	for (const auto& c : cases) {
		int dx = 99;
		int dy = 99;
		CHECK_EQ(Resolve_walk_dirs(c.held, dx, dy), c.dx != 0 || c.dy != 0);
		CHECK_EQ(dx, c.dx);
		CHECK_EQ(dy, c.dy);
	}
}

TEST(walk_keys_missed_release_is_forgotten) {
	std::map<int, Held> held{
			{1, {10}},
			{2, {20}},
			{3, {30}}
    };
	// Only scancode 20 is still down. Key 1 is kept because it is the key of the current event.
	Drop_stale_held_keys(held, 1, [](int scancode) {
		return scancode == 20;
	});
	CHECK_EQ(held.size(), size_t(2));
	CHECK_EQ(held.count(1), size_t(1));
	CHECK_EQ(held.count(2), size_t(1));
}
