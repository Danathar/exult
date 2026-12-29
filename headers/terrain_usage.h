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

#ifndef TERRAIN_USAGE_H
#define TERRAIN_USAGE_H

#include "exult_constants.h"

// Kept free of SDL so that it can be unit tested.

// Is terrain # 'tnum' used by any chunk of any of 'maps'? The list may have null entries for map numbers that are not loaded.
template <typename Maps>
bool Is_terrain_used(const Maps& maps, int tnum) {
	for (const auto* map : maps) {
		if (!map) {
			continue;
		}
		for (int cx = 0; cx < c_num_chunks; cx++) {
			for (int cy = 0; cy < c_num_chunks; cy++) {
				if (map->get_terrain_num(cx, cy) == tnum) {
					return true;
				}
			}
		}
	}
	return false;
}

#endif /* TERRAIN_USAGE_H */
