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

// Death Vortex (Homing_projectile) and lightning: the target may be deleted
// while it is followed, the sound must be audible and must stop with the effect,
// and a flash cut short must not block later lightning.
//
// The functions under test come from effects.cc; tests/run-unit-tests.sh copies
// them into effects_under_test.inc. effects.h is the real one.

// Skip the engine headers effects.h includes and provide only what is used.
#define SHAPEID_H
#define SINGLES_H

#include "common_types.h"
#include "exult_constants.h"
#include "rect.h"
#include "tiles.h"

#include <cstdlib>
#include <iostream>
#include <memory>
#include <vector>

class Effects_manager;
class Game_clock;
class Game_window;
class Palette;

#define SF_SPRITES_VGA   0
#define AUDIO_MAX_VOLUME 256

constexpr int PALETTE_LIGHTNING = 10;

class Shape_frame {
public:
	int get_width() const {
		return 8;
	}
};

struct Shape_info {
	int get_explosion_sprite() const {
		return 0;
	}

	int get_explosion_sfx() const {
		return 63;
	}

	int get_3d_height() const {
		return 0;
	}
};

class ShapeID {
	int framenum = 0;

public:
	ShapeID() = default;

	ShapeID(int, int, int) {}

	static Shape_info get_info(int) {
		return Shape_info();
	}

	Shape_frame* get_shape() const {
		static Shape_frame frame;
		return &frame;
	}

	int get_num_frames() const {
		return 4;
	}

	int get_framenum() const {
		return framenum;
	}

	void set_frame(int f) {
		framenum = f;
	}

	void paint_shape(int, int) const {}
};

class Game_singletons {
protected:
	static Effects_manager* eman;
	static Game_clock*      gclock;

public:
	static void init(Effects_manager* e, Game_clock* c) {
		eman   = e;
		gclock = c;
	}
};

Effects_manager* Game_singletons::eman   = nullptr;
Game_clock*      Game_singletons::gclock = nullptr;

#include "effects.h"

// The engine gets this from objs.h.
using Game_object_shared = std::shared_ptr<Game_object>;

class Actor;
using Actor_vector = std::vector<Actor*>;

class Game_object : public std::enable_shared_from_this<Game_object> {
public:
	Tile_coord tile;

	virtual ~Game_object() = default;

	virtual Actor* as_actor() {
		return nullptr;
	}

	Tile_coord get_tile() const {
		return tile;
	}

	static void find_nearby_actors(Actor_vector& vec, const Tile_coord& pos, int shapenum, int delta);
};

// The actors in the world. Erasing one deletes it.
std::vector<std::shared_ptr<Game_object>> world;

class Actor : public Game_object {
public:
	static constexpr int evil = 2;

	Actor* as_actor() override {
		return this;
	}

	bool is_dead() const {
		return false;
	}

	bool is_in_party() const {
		return false;
	}

	int get_effective_alignment() const {
		return evil;
	}

	Shape_info get_info() const {
		return Shape_info();
	}

	void attacked(Game_object*, int, int, bool) {}
};

void Game_object::find_nearby_actors(Actor_vector& vec, const Tile_coord& pos, int, int delta) {
	for (const auto& obj : world) {
		if (delta < 0 || obj->tile.distance(pos) <= delta) {
			vec.push_back(obj->as_actor());
		}
	}
}

inline Game_object_weak weak_from_obj(Game_object* obj) {
	return obj ? obj->weak_from_this() : Game_object_weak();
}

class Game_clock {
public:
	void set_palette() {}
};

class Palette {
public:
	int flashes = 0;

	void set(int) {
		++flashes;
	}
};

class Game_window {
public:
	Time_queue* queue = nullptr;
	Game_clock  clock;
	Palette     pal;

	static Game_window* get_instance() {
		static Game_window instance;
		return &instance;
	}

	Time_queue* get_tqueue() {
		return queue;
	}

	Game_clock* get_clock() {
		return &clock;
	}

	Palette* get_pal() {
		return &pal;
	}

	bool is_in_dungeon() const {
		return false;
	}

	TileRect get_shape_rect(const Shape_frame*, int x, int y) const {
		return TileRect(x, y, 8, 8);
	}

	TileRect clip_to_win(const TileRect& r) const {
		return r;
	}

	void add_dirty(const TileRect&) {}

	void set_all_dirty() {}

	int get_scrolltx() const {
		return 0;
	}

	int get_scrollty() const {
		return 0;
	}

	int get_scrolltx_lo() const {
		return 0;
	}

	int get_scrollty_lo() const {
		return 0;
	}
};

struct Game {
	static uint32 get_ticks() {
		return 0;
	}
};

// Records what the effects ask of the one sound channel.
class Audio {
public:
	int        volume = 0;
	int        repeat = 0;
	int        stops  = 0;
	Tile_coord heard_at;

	static Audio* get_ptr() {
		static Audio instance;
		return &instance;
	}

	static int game_sfx(int sfx) {
		return sfx;
	}

	int play_sound_effect(int) {
		return -1;
	}

	int play_sound_effect(int, const Tile_coord&, int vol = AUDIO_MAX_VOLUME, int rep = 0) {
		volume = vol;
		repeat = rep;
		return 5;
	}

	int update_sound_effect(int chan, const Tile_coord& tile) {
		heard_at = tile;
		return chan;
	}

	void stop_sound_effect(int) {
		++stops;
	}
};

void Time_queue::add(uint32, Time_sensitive*, uintptr) {}

Special_effect::Special_effect() : gwin(Game_window::get_instance()) {}

Special_effect::~Special_effect() = default;

void Special_effect::paint() {}

// ~Effects_manager() deletes text effects too, so the sanitizer build may need
// Text_effect's type information, which comes with its virtual functions.
void Text_effect::handle_event(unsigned long, uintptr) {}

void Text_effect::paint() {}

void Text_effect::update_dirty() {}

Text_effect::~Text_effect() = default;

Effects_manager::~Effects_manager() = default;

std::unique_ptr<Special_effect> Effects_manager::remove_effect(Special_effect* effect) {
	return std::unique_ptr<Special_effect>(effect);
}

Weather_effect::Weather_effect(int, int, int n, Game_object*) : stop_time(1000000), num(n) {}

int Lightning_effect::active = 0;

using std::rand;

#include "effects_under_test.inc"

namespace {
	int failures = 0;

	void check(bool ok, const char* what) {
		if (!ok) {
			std::cerr << "FAIL: " << what << std::endl;
			++failures;
		}
	}

	std::shared_ptr<Game_object> add_actor(int tx) {
		auto actor  = std::make_shared<Actor>();
		actor->tile = Tile_coord(tx, 100, 0);
		world.push_back(actor);
		return actor;
	}

	void test_deleted_target() {
		world.clear();
		const Tile_coord start(100, 100, 0);
		auto             vortex = std::make_unique<Homing_projectile>(0, nullptr, add_actor(120).get(), start, start);
		check(Audio::get_ptr()->volume == AUDIO_MAX_VOLUME, "vortex sound is audible");
		check(Audio::get_ptr()->repeat == -1, "vortex sound repeats");
		vortex->handle_event(1, 0);
		check(Audio::get_ptr()->heard_at.tx == 101, "vortex moves towards its target");
		// Delete the target, and put another one the opposite way.
		world.clear();
		add_actor(80);
		vortex->handle_event(2, 0);    // Picks the new target.
		vortex->handle_event(3, 0);    // Moves towards it.
		check(Audio::get_ptr()->heard_at.tx == 100, "vortex follows another actor after its target is deleted");
		const int stops = Audio::get_ptr()->stops;
		vortex.reset();
		check(Audio::get_ptr()->stops == stops + 1, "removing the vortex early stops its sound");
	}

	void test_sound_stops_at_end() {
		world.clear();
		const Tile_coord start(100, 100, 0);
		auto*            vortex = new Homing_projectile(0, nullptr, nullptr, start, start);
		const int        stops  = Audio::get_ptr()->stops;
		vortex->handle_event(30000, 0);    // Past its end: removes itself.
		check(Audio::get_ptr()->stops == stops + 1, "vortex stops its sound once when it ends");
	}

	void test_lightning_removed_mid_flash() {
		Palette* pal   = Game_window::get_instance()->get_pal();
		auto     first = std::make_unique<Lightning_effect>(1);
		first->handle_event(1, 0);
		check(pal->flashes == 1, "lightning flashes");
		first.reset();
		auto second = std::make_unique<Lightning_effect>(1);
		second->handle_event(2, 0);
		check(pal->flashes == 2, "lightning flashes after one was removed mid-flash");
	}
}    // namespace

int main() {
	static Time_queue      queue;
	static Effects_manager manager(Game_window::get_instance());
	Game_window::get_instance()->queue = &queue;
	Game_singletons::init(&manager, Game_window::get_instance()->get_clock());

	test_deleted_target();
	test_sound_stops_at_end();
	test_lightning_removed_mid_flash();

	if (failures) {
		std::cerr << failures << " check(s) failed" << std::endl;
		return 1;
	}
	std::cout << "Special effects test passed" << std::endl;
	return 0;
}
