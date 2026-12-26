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
 *  Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.
 */

#ifndef ACTOR_SAVE_LIMITS_H
#define ACTOR_SAVE_LIMITS_H

#include <algorithm>

/*
 *  'npc.dat' packs some stats into bytes they share with flags, and reads
 *  health and food back as signed. Actor::write passes each value through
 *  these, so an out of range stat cannot set flags or wrap around.
 */
namespace Actor_save_limits {
	// Health and food.
	inline int signed_byte(int value) {
		return std::clamp(value, -128, 127);
	}

	// Dexterity and mana: a whole byte, read back as unsigned.
	inline int unsigned_byte(int value) {
		return std::clamp(value, 0, 0xFF);
	}

	// Shares its byte with the skin colour and the freeze flag.
	inline int strength(int value, bool black_gate) {
		return std::clamp(value, 0, black_gate ? 0x3F : 0x1F);
	}

	// Shares its byte with the read, tournament and polymorph flags.
	inline int intelligence(int value) {
		return std::clamp(value, 0, 0x1F);
	}

	// Shares its byte with the Petra flag.
	inline int combat(int value) {
		return std::clamp(value, 0, 0x7F);
	}

	// Bit 7 of the saved byte marks the new format.
	inline int magic(int value) {
		return std::clamp(value, 0, 0x7F);
	}
}    // namespace Actor_save_limits

#endif
