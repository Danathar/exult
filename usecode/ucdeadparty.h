/*
 *  Copyright (C) 2026 The Exult Team
 *
 *  This program is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU General Public License
 *  as published by the Free Software Foundation; either version 2
 *  of the License, or (at your option) any later version.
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

#ifndef UCDEADPARTY_H
#define UCDEADPARTY_H

#include "databuf.h"
#include "endianio.h"

#include <istream>

/*
 *  The whole dead party list ends 'gamedat/usecode.dat': a 16-bit count,
 *  then that many 16-bit NPC numbers.  The free party slots earlier in the
 *  file cannot always hold all of it.  Older versions ignore this data.
 */

template <typename Party>
void write_usecode_dead_party(ODataSource& out, const Party& party) {
	const int cnt = party.get_dead_count();
	out.write2(cnt);
	for (int i = 0; i < cnt; i++) {
		out.write2(party.get_dead_member(i));
	}
}

/*
 *  Call 'add' with each saved NPC number.  Older saves end before the list,
 *  and a damaged one may stop anywhere in it, so only numbers that were read
 *  completely are passed on.  0 is the Avatar, who is never in the list.
 */

template <typename Add>
void read_usecode_dead_party(std::istream& in, Add add) {
	const int cnt = little_endian::Read2(in);
	for (int i = 0; i < cnt; i++) {
		const int npc_num = little_endian::Read2(in);
		if (!in.good()) {
			break;
		}
		if (npc_num > 0) {
			add(npc_num);
		}
	}
}

#endif
