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

// The active weather at the end of 'gamedat/gamewin.dat'. The block comes
// from a savegame, so it is untrusted. Header-only and free of SDL so the
// unit tests can build it.
#ifndef EXULT_WEATHER_SAVE_H
#define EXULT_WEATHER_SAVE_H

#include "common_types.h"
#include "databuf.h"
#include "tiles.h"

#include <algorithm>
#include <cstddef>
#include <vector>

// One weather Egg_object::set_weather() started.
struct Saved_weather {
	int        type;       // Weather number (1-6).
	int        minutes;    // Game minutes left.
	Tile_coord eggloc;     // Egg that started it, or (-1, -1, -1).
};

// Most weathers the one-byte count can hold.
constexpr std::size_t max_saved_weather = 255;

// Weather numbers that can be started again: 0 means "no weather" and is
// never saved, and the eggs only know 1-6.
constexpr bool is_restorable_weather(int type) {
	return type >= 1 && type <= 6;
}

/*
 *  Write a count byte, then for each weather (oldest first) its number
 *  (1 byte), game minutes left (2 bytes) and the tile of the egg that
 *  started it (3 x 2 bytes, -1 if none). If there are more than the count
 *  can hold, the newest are kept.
 */

inline void write_saved_weather(ODataSource& out, const std::vector<Saved_weather>& weather) {
	const std::size_t count = std::min(weather.size(), max_saved_weather);
	const std::size_t first = weather.size() - count;
	out.write1(static_cast<uint8>(count));
	for (std::size_t i = first; i < weather.size(); i++) {
		const Saved_weather& w = weather[i];
		out.write1(static_cast<uint8>(w.type));
		out.write2(static_cast<uint16>(std::clamp(w.minutes, 0, 0xffff)));
		out.write2(static_cast<uint16>(w.eggloc.tx));
		out.write2(static_cast<uint16>(w.eggloc.ty));
		out.write2(static_cast<uint16>(w.eggloc.tz));
	}
}

/*
 *  Read what write_saved_weather() wrote. Savegames from before it was
 *  added end before the count, which reads as no weather. The count is one
 *  byte, so at most 255 records are read and nothing after them; a record
 *  cut short ends the list (a failed read stays failed), and unknown weather numbers or ones with no time left are skipped.
 */

inline std::vector<Saved_weather> read_saved_weather(IDataSource& in) {
	std::vector<Saved_weather> weather;
	// At the end of the data this fails, and so does the first record.
	const uint32 count = in.read1();
	for (uint32 i = 0; i < count; i++) {
		Saved_weather w{};
		w.type        = static_cast<int>(in.read1());
		w.minutes     = in.read2();
		const auto tx = static_cast<sint16>(in.read2());
		const auto ty = static_cast<sint16>(in.read2());
		const auto tz = static_cast<sint16>(in.read2());
		// Not good(): that is also false after reading the very last byte.
		if (in.fail()) {
			break;
		}
		w.eggloc = Tile_coord(tx, ty, tz);
		if (is_restorable_weather(w.type) && w.minutes > 0) {
			weather.push_back(w);
		}
	}
	return weather;
}

#endif
