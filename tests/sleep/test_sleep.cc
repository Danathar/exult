/*
 *  Copyright (C) 2027  The Exult Team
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

// The sleep schedule when a bed cannot be used. The Avatar with no bed must not
// be queued again with no delay, which froze the game, and a nap in a bed that
// is taken or cannot be reached must give the Avatar back to the player.
//
// Sleep_schedule::now_what comes from schedule.cc; tests/run-unit-tests.sh copies
// it into sleep_under_test.inc. Everything else here is a stand-in.

#include <iostream>
#include <memory>
#include <vector>

using std::vector;

static int failures = 0;

#define CHECK(cond)                                                          \
	do {                                                                     \
		if (!(cond)) {                                                       \
			std::cerr << __FILE__ << ':' << __LINE__ << ": " #cond << '\n'; \
			++failures;                                                      \
		}                                                                    \
	} while (0)

struct Tile_coord {
	int tx = 0;
	int ty = 0;
	int tz = 0;
};

enum Direction {
	north = 0,
	west  = 6
};

namespace Obj_flags {
	enum { asleep = 1 };
}

static const bool GAME_BG      = true;
static const int  SleepUsecode = 0x622;

class Game_object;
using Game_object_shared = std::shared_ptr<Game_object>;
using Game_object_weak   = std::weak_ptr<Game_object>;
using Game_object_vector = vector<Game_object*>;

struct Shape_info {
	int get_3d_xtiles(int) const {
		return 2;
	}

	int get_3d_ytiles(int) const {
		return 2;
	}

	int get_3d_height() const {
		return 1;
	}
};

class Game_object : public std::enable_shared_from_this<Game_object> {
	Shape_info info;

public:
	int get_shapenum() const {
		return 696;
	}

	int get_framenum() const {
		return 0;
	}

	void change_frame(int) {}

	Tile_coord get_tile() const {
		return {};
	}

	const Shape_info& get_info() const {
		return info;
	}

	void find_nearby(Game_object_vector&, int, int, int) {}
};

class Actor;

class Schedule {
protected:
	Actor* npc;

public:
	enum Schedule_types {
		sleep         = 14,
		follow_avatar = 31
	};

	explicit Schedule(Actor* n) : npc(n) {}

	virtual ~Schedule() = default;
};

struct Actor_action {};

class Actor {
public:
	constexpr static int sleep_frame = 13;

	std::unique_ptr<Schedule>     schedule;
	std::unique_ptr<Actor_action> action;
	int                           schedule_type = Schedule::sleep;
	int                           starts        = 0;
	int                           std_starts    = 0;
	int                           last_delay    = -1;

	// As in the engine, this deletes the schedule that called it.
	void set_schedule_type(int type) {
		schedule_type = type;
		schedule.reset();
	}

	void start(int, int delay = 0) {
		++starts;
		last_delay = delay;
	}

	void start_std() {
		++std_starts;
	}

	void stop() {}

	void set_action(Actor_action* a) {
		action.reset(a);
	}

	bool get_flag(int) const {
		return false;
	}

	void find_nearby(Game_object_vector&, int, int, int) {}

	int distance(const Game_object*) const {
		return 10;
	}

	int distance(const Tile_coord&) const {
		return 0;
	}

	int get_framenum() const {
		return 0;
	}

	int get_dir_framenum(int, int frame) const {
		return frame;
	}

	int get_shapenum() const {
		return 721;
	}

	Tile_coord get_tile() const {
		return {};
	}

	void change_frame(int) {}

	void force_sleep() {}

	void move(const Tile_coord&) {}

	void move(int, int, int) {}
};

struct Game_window {
	Actor* main_actor = nullptr;

	Actor* get_main_actor() const {
		return main_actor;
	}

	int get_std_delay() const {
		return 166;
	}
};

static Game_window  the_window;
static Game_window* gwin = &the_window;

struct Usecode_machine {
	enum { double_click = 1 };

	void call_usecode(int, Game_object*, int) {}
};

static Usecode_machine  the_machine;
static Usecode_machine* ucmachine = &the_machine;

struct Usecode_script {
	static void terminate(const Game_object*) {}
};

struct Fast_pathfinder_client {
	static bool is_straight_path(const Actor*, const Game_object*) {
		return true;
	}
};

struct Map_chunk {
	static Tile_coord find_spot(const Tile_coord&, int, int, int, int, int) {
		return {};
	}
};

struct Actor_pathfinder_client {
	Actor_pathfinder_client(Actor*, int) {}
};

static bool path_exists = true;

struct Path_walking_actor_action {
	static Actor_action* create_path(const Tile_coord&, const Tile_coord&, const Actor_pathfinder_client&) {
		return path_exists ? new Actor_action : nullptr;
	}
};

static bool bed_taken = false;

class Sleep_schedule : public Schedule {
	Game_object_weak bed;
	int              state = 0;
	Tile_coord       floorloc;
	int              spread0 = 3;
	int              spread1 = 16;
	bool             for_nap_time;

	static bool is_bed_occupied(Game_object*, Actor*) {
		return bed_taken;
	}

	static int calculate_bed_offset(Actor*) {
		return 0;
	}

public:
	Sleep_schedule(Actor* n, const Game_object_shared& b, bool nap) : Schedule(n), bed(b), for_nap_time(nap) {}

	void now_what();
};

#include "sleep_under_test.inc"

// Runs one turn of a new sleep schedule for npc.
static void run(Actor& npc, const Game_object_shared& bed, bool nap) {
	auto  schedule = std::make_unique<Sleep_schedule>(&npc, bed, nap);
	auto* sched    = schedule.get();
	npc.schedule   = std::move(schedule);
	sched->now_what();    // May delete the schedule.
}

static void avatar_without_a_bed_waits() {
	Actor avatar;
	the_window.main_actor = &avatar;
	run(avatar, nullptr, false);
	CHECK(avatar.std_starts == 1);
	CHECK(avatar.starts == 0);
	CHECK(avatar.schedule_type == Schedule::sleep);
}

static void nap_in_a_taken_bed_is_given_up() {
	Actor avatar;
	the_window.main_actor = &avatar;
	auto bed              = std::make_shared<Game_object>();
	bed_taken             = true;
	run(avatar, bed, true);
	bed_taken = false;
	CHECK(avatar.schedule_type == Schedule::follow_avatar);
	CHECK(avatar.starts == 0);
	CHECK(avatar.std_starts == 0);
}

static void nap_in_an_unreachable_bed_is_given_up() {
	Actor avatar;
	the_window.main_actor = &avatar;
	auto bed              = std::make_shared<Game_object>();
	path_exists           = false;
	run(avatar, bed, true);
	path_exists = true;
	CHECK(avatar.schedule_type == Schedule::follow_avatar);
	CHECK(avatar.starts == 0);
}

static void npc_retries_an_unreachable_bed_later() {
	Actor avatar;
	Actor npc;
	the_window.main_actor = &avatar;
	auto bed              = std::make_shared<Game_object>();
	path_exists           = false;
	run(npc, bed, false);
	path_exists = true;
	CHECK(npc.schedule_type == Schedule::sleep);
	CHECK(npc.starts == 1);
	CHECK(npc.last_delay == 200);
}

static void reachable_bed_is_walked_to_at_once() {
	Actor avatar;
	the_window.main_actor = &avatar;
	auto bed              = std::make_shared<Game_object>();
	run(avatar, bed, true);
	CHECK(avatar.action != nullptr);
	CHECK(avatar.schedule_type == Schedule::sleep);
	CHECK(avatar.starts == 1);
	CHECK(avatar.last_delay == 0);
}

int main() {
	avatar_without_a_bed_waits();
	nap_in_a_taken_bed_is_given_up();
	nap_in_an_unreachable_bed_is_given_up();
	npc_retries_an_unreachable_bed_later();
	reachable_bed_is_walked_to_at_once();
	if (failures) {
		std::cerr << failures << " sleep schedule check(s) failed\n";
		return 1;
	}
	std::cout << "Sleep schedule test passed\n";
	return 0;
}
