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

#ifndef WALK_KEYS_H
#define WALK_KEYS_H

// Held walk keys, kept free of SDL so that it can be unit tested.

// Bits for the four cardinal walk directions that can be held at once.
enum WalkDirBit : unsigned {
	WALKDIR_NORTH = 1,
	WALKDIR_EAST  = 2,
	WALKDIR_SOUTH = 4,
	WALKDIR_WEST  = 8
};

// Direction to walk for a set of held cardinal directions, as dx, dy in -1..1.
// Opposite directions cancel out. Returns false if there is nothing to walk to.
inline bool Resolve_walk_dirs(unsigned held, int& dx, int& dy) {
	dx = ((held & WALKDIR_EAST) ? 1 : 0) - ((held & WALKDIR_WEST) ? 1 : 0);
	dy = ((held & WALKDIR_SOUTH) ? 1 : 0) - ((held & WALKDIR_NORTH) ? 1 : 0);
	return dx != 0 || dy != 0;
}

// Drops held keys other than 'keep' that are no longer down, e.g. when a key release was never delivered.
template <typename Map, typename IsDown>
void Drop_stale_held_keys(Map& held, const typename Map::key_type& keep, IsDown is_down) {
	for (auto it = held.begin(); it != held.end();) {
		if (it->first != keep && !is_down(it->second.scancode)) {
			it = held.erase(it);
		} else {
			++it;
		}
	}
}

#endif /* WALK_KEYS_H */
