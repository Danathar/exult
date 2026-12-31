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

// Random amount of a monster's equipment. 'equip.dat' and Exult Studio allow a
// quantity of 0, which must not be divided by.

#include "harness.h"
#include "shapes/shapeinf/monstinf.h"

TEST(monster_equipment_quantity_zero_creates_nothing) {
	Equip_element elem;
	elem.set(644, 100, 0);
	CHECK_EQ(elem.get_random_quantity(), 0);
}

TEST(monster_equipment_quantity_one_creates_one) {
	Equip_element elem;
	elem.set(644, 100, 1);
	CHECK_EQ(elem.get_random_quantity(), 1);
}

TEST(monster_equipment_quantity_is_between_one_and_the_maximum) {
	Equip_element elem;
	elem.set(644, 100, 3);
	bool seen[4] = {};
	for (int i = 0; i < 1000; i++) {
		const int amount = elem.get_random_quantity();
		CHECK(amount >= 1 && amount <= 3);
		if (amount >= 0 && amount <= 3) {
			seen[amount] = true;
		}
	}
	CHECK(seen[1] && seen[2] && seen[3]);
}
