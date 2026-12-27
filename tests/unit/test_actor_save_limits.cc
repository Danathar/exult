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

// The stat limits Actor::write applies to 'npc.dat' (actor_save_limits.h):
// values that fit are unchanged, and values past either end of a field stop
// there instead of reaching the flag bits of the same byte.
#include "actor_save_limits.h"
#include "harness.h"

TEST(actor_save_signed_byte_stays_readable_as_signed) {
	CHECK_EQ(Actor_save_limits::signed_byte(-129), -128);
	CHECK_EQ(Actor_save_limits::signed_byte(-128), -128);
	CHECK_EQ(Actor_save_limits::signed_byte(127), 127);
	CHECK_EQ(Actor_save_limits::signed_byte(255), 127);
}

TEST(actor_save_unsigned_byte_does_not_wrap) {
	CHECK_EQ(Actor_save_limits::unsigned_byte(-1), 0);
	CHECK_EQ(Actor_save_limits::unsigned_byte(0), 0);
	CHECK_EQ(Actor_save_limits::unsigned_byte(255), 255);
	CHECK_EQ(Actor_save_limits::unsigned_byte(256), 255);
}

TEST(actor_save_strength_leaves_skin_and_freeze_bits_clear) {
	CHECK_EQ(Actor_save_limits::strength(-1, true), 0);
	CHECK_EQ(Actor_save_limits::strength(63, true), 63);
	CHECK_EQ(Actor_save_limits::strength(255, true), 63);
	CHECK_EQ(Actor_save_limits::strength(-1, false), 0);
	CHECK_EQ(Actor_save_limits::strength(31, false), 31);
	CHECK_EQ(Actor_save_limits::strength(255, false), 31);
}

TEST(actor_save_intelligence_leaves_flag_bits_clear) {
	CHECK_EQ(Actor_save_limits::intelligence(-1), 0);
	CHECK_EQ(Actor_save_limits::intelligence(31), 31);
	CHECK_EQ(Actor_save_limits::intelligence(255), 31);
}

TEST(actor_save_negative_combat_does_not_set_petra) {
	CHECK_EQ(Actor_save_limits::combat(-1), 0);
	CHECK_EQ(Actor_save_limits::combat(30), 30);
	CHECK_EQ(Actor_save_limits::combat(127), 127);
	CHECK_EQ(Actor_save_limits::combat(128), 127);
}

TEST(actor_save_negative_magic_does_not_reload_as_high_magic) {
	CHECK_EQ(Actor_save_limits::magic(-1), 0);
	CHECK_EQ(Actor_save_limits::magic(30), 30);
	CHECK_EQ(Actor_save_limits::magic(127), 127);
	CHECK_EQ(Actor_save_limits::magic(128), 127);
}
