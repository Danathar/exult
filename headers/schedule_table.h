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

#ifndef EXULT_SCHEDULE_TABLE_H
#define EXULT_SCHEDULE_TABLE_H

#include "databuf.h"

#include <algorithm>
#include <cstddef>
#include <vector>

/*
 *  The table at the start of 'schedule.dat': where each NPC's entries begin.
 *  The original games' file covers 256 NPCs, fewer than a game can have, and
 *  a saved game's copy may be damaged, so no NPC number or offset is trusted.
 *  Header-only and free of SDL so the unit tests can build it.
 */
struct Schedule_table {
	std::vector<short> offsets;                 // Entries before the end of each NPC's list.
	int                entsize          = 4;    // Entry size: 4 is U7's.
	int                num_script_names = 0;    // # of usecode script names that follow.

	// Does the file hold a list for this NPC?  (The Avatar has none.)
	bool has_npc(int npc_num) const {
		return npc_num > 0 && static_cast<std::size_t>(npc_num) < offsets.size() && offsets[npc_num - 1] >= 0
			   && offsets[npc_num] >= offsets[npc_num - 1];
	}

	int get_count(int npc_num) const {
		return has_npc(npc_num) ? offsets[npc_num] - offsets[npc_num - 1] : 0;
	}
};

/*
 *  When done, the source is at the start of the script names (if there are
 *  any).
 */

inline Schedule_table read_schedule_table(IDataSource& in) {
	Schedule_table table;
	int            num_npcs = in.read4();    // # of NPC's, not include Avatar.
	if (num_npcs == -1) {                    // Exult format?
		table.entsize = 8;
		num_npcs      = in.read4();
	} else if (num_npcs == -2) {
		table.entsize          = 8;
		num_npcs               = in.read4();
		table.num_script_names = in.read2();
	}
	// Don't believe in more NPC's than the file has room for.
	const std::size_t room = in.good() ? in.getAvail() / 2 : 0;
	table.offsets.resize(std::min(static_cast<std::size_t>(std::max(num_npcs, 0)), room));
	for (auto& offset : table.offsets) {    // Read offsets with list of scheds.
		offset = in.read2();
	}
	return table;
}

#endif
