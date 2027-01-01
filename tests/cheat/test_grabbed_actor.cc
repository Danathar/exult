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

// The cheat screen remembers the last actor clicked. It must forget it before
// that actor is freed: when the world is cleared (loading a save) and when a
// monster is removed.
//
// The functions under test come from cheat_screen.h, cheat.cc, gamewin.cc and
// actors.cc; tests/run-unit-tests.sh copies them into the *.inc files.

#include <iostream>
#include <memory>
#include <vector>

class Actor;

class CheatScreen {
public:
#include "cheat_screen_under_test.inc"
};

class Cheat {
public:
	bool         enabled = true;
	CheatScreen* cscreen = nullptr;

	void set_grabbed_actor(Actor* actor) const;
	void clear_this_grabbed_actor(Actor* actor) const;
	void clear_grabbed_actor() const;

	bool in_map_editor() const {
		return false;
	}

	void set_map_editor(bool) {}
};

static Cheat cheat;

class Map_chunk {};

class Game_object : public std::enable_shared_from_this<Game_object> {
public:
	virtual ~Game_object() = default;
};

using Game_object_shared = std::shared_ptr<Game_object>;

// Holds the only lasting reference to a monster, like Monster_actor::in_world.
static Game_object_shared world_ref;

class Actor : public Game_object {
public:
	int  npc_num = -1;
	bool unused  = false;

	bool is_unused() const {
		return unused;
	}

	void set_action(void*) {}

	void set_invalid() {}

	Map_chunk* get_chunk() {
		return nullptr;
	}

	virtual void remove_this(Game_object_shared* keep) {
		*keep = shared_from_this();
		world_ref.reset();
	}
};

class Npc_actor : public Actor {
public:
	void remove_this(Game_object_shared* keep) override;

	void switched_chunks(Map_chunk*, Map_chunk*) {}
};

struct Time_queue {
	void clear() {}

	void remove(Actor*) {}
};

struct Npc_proximity_handler {
	void clear() {}
};

struct Game_map {
	void clear() {}
};

struct Effects_manager {
	void remove_all_effects(bool) {}
};

struct Combat {
	static void resume() {}
};

struct Usecode_script {
	static void clear() {}
};

struct Monster_actor {
	static void delete_all() {}
};

struct Notebook_gump {
	static void clear() {}
};

struct Schedule_change {
	static void clear() {}
};

class quit_exception {};

class Game_window {
public:
	Time_queue             time_queue;
	Time_queue*            tqueue = &time_queue;
	Npc_proximity_handler  proximity;
	Npc_proximity_handler* npc_prox = &proximity;
	Effects_manager        effects_manager;
	Effects_manager*       effects = &effects_manager;

	std::vector<std::shared_ptr<Actor>> npcs;
	std::vector<Game_map*>              maps;
	std::vector<int>                    bodies;

	Actor* main_actor         = nullptr;
	Actor* camera_actor       = nullptr;
	void*  moving_barge       = nullptr;
	void*  landing_barge      = nullptr;
	int    num_npcs1          = 0;
	int    theft_cx           = 0;
	int    theft_cy           = 0;
	int    special_light      = 0;
	bool   combat             = false;
	bool   ambient_light      = false;
	bool   infravision_active = false;

	Time_queue* get_tqueue() {
		return tqueue;
	}

	void remove_nearby_npc(Actor*) {}

	void clear_dirty() {}

	void set_map(int) {}

	void clear_world(bool restoremapedit);
};

static Game_window  window;
static Game_window* gwin = &window;

#include "grabbed_actor_under_test.inc"

static int failures = 0;

static void check(bool ok, const char* what) {
	if (!ok) {
		std::cerr << "FAIL: " << what << std::endl;
		++failures;
	}
}

static void test_clear_this_actor() {
	CheatScreen screen;
	Actor       clicked;
	Actor       other;
	cheat.cscreen = &screen;
	cheat.enabled = true;

	cheat.set_grabbed_actor(&clicked);
	cheat.clear_this_grabbed_actor(&other);
	check(screen.grabbed == &clicked, "clearing another actor keeps the grabbed one");
	cheat.clear_this_grabbed_actor(&clicked);
	check(screen.grabbed == nullptr, "clearing the grabbed actor forgets it");
}

static void test_clear_world(bool enabled) {
	CheatScreen screen;
	cheat.cscreen = &screen;
	cheat.enabled = true;
	window.npcs   = {std::make_shared<Actor>()};

	cheat.set_grabbed_actor(window.npcs[0].get());
	cheat.enabled = enabled;
	window.clear_world(true);
	check(screen.grabbed == nullptr, enabled ? "clear_world forgets the grabbed actor"
											 : "clear_world forgets the grabbed actor with cheats off");
}

static void test_remove_monster(bool enabled) {
	CheatScreen screen;
	cheat.cscreen = &screen;
	cheat.enabled = true;
	auto monster  = std::make_shared<Npc_actor>();
	auto* raw     = monster.get();
	world_ref     = std::move(monster);

	cheat.set_grabbed_actor(raw);
	cheat.enabled = enabled;
	Game_object_shared keep;
	raw->remove_this(&keep);
	check(screen.grabbed == raw, "a monster that is kept stays grabbed");
	world_ref = std::move(keep);
	raw->remove_this(nullptr);
	check(screen.grabbed == nullptr, enabled ? "removing a monster forgets it"
											 : "removing a monster forgets it with cheats off");
}

int main() {
	test_clear_this_actor();
	test_clear_world(true);
	test_clear_world(false);
	test_remove_monster(true);
	test_remove_monster(false);
	if (failures) {
		return 1;
	}
	std::cout << "Grabbed actor: all checks passed" << std::endl;
	return 0;
}
