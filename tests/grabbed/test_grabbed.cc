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

// The cheat screen remembers the last clicked actor. It must forget it when that
// actor is removed for good, and when clear_world() frees every actor.
//
// The functions under test come from cheat_screen.h, cheat.cc, gamewin.cc and
// actors.cc; tests/run-unit-tests.sh copies them into the .inc files.

#include <iostream>
#include <memory>
#include <vector>

using Game_object_shared = std::shared_ptr<int>;

class Map_chunk;
class Game_window;

class Actor {
public:
	Game_window* gwin = nullptr;

	bool is_unused() const {
		return false;
	}

	void set_action(void*) {}

	Map_chunk* get_chunk() {
		return nullptr;
	}

	void remove_this(Game_object_shared*) {}

	void set_invalid() {}
};

class Npc_actor : public Actor {
public:
	int  npc_num = -1;
	bool unused  = false;

	void switched_chunks(Map_chunk*, Map_chunk*) {}

	void remove_this(Game_object_shared* keep);
};

class CheatScreen {
	Actor* grabbed = nullptr;

public:
	Actor* get_grabbed() const {
		return grabbed;
	}

#include "grabbed_members_under_test.inc"
};

class Cheat {
public:
	bool         enabled = true;
	CheatScreen* cscreen = nullptr;

	bool in_map_editor() const {
		return false;
	}

	void set_map_editor(bool) {}

	void set_grabbed_actor(Actor* actor) const;
	void clear_this_grabbed_actor(Actor* actor) const;
};

static Cheat cheat;

// Stand-ins for what clear_world() and Npc_actor::remove_this() touch.
struct Clearable {
	void clear() {}

	void remove(const void*) {}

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
	Clearable  queue;
	Clearable* tqueue   = &queue;
	Clearable* npc_prox = &queue;
	Clearable* effects  = &queue;

	std::vector<std::shared_ptr<Actor>> npcs;
	std::vector<Clearable*>             maps;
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

	void clear_dirty() {}

	void set_map(int) {}

public:
	Clearable* get_tqueue() {
		return tqueue;
	}

	void remove_nearby_npc(const void*) {}

	void clear_world(bool restoremapedit);
};

#include "grabbed_under_test.inc"

static int failures = 0;

static void check_grabbed(const Actor* want, const char* what) {
	if (cheat.cscreen->get_grabbed() != want) {
		std::cerr << "FAIL: " << what << std::endl;
		failures++;
	}
}

static void grab(Actor* actor) {
	cheat.enabled = true;
	cheat.set_grabbed_actor(actor);
}

int main() {
	CheatScreen screen;
	Game_window gwin;
	Npc_actor   npc;
	Npc_actor   other;
	npc.gwin      = &gwin;
	cheat.cscreen = &screen;

	grab(&npc);
	check_grabbed(&npc, "clicked actor is remembered");
	cheat.clear_this_grabbed_actor(&other);
	check_grabbed(&npc, "clearing another actor keeps it");
	cheat.clear_this_grabbed_actor(&npc);
	check_grabbed(nullptr, "clearing the actor forgets it");

	grab(&npc);
	cheat.enabled = false;
	cheat.clear_this_grabbed_actor(&npc);
	check_grabbed(nullptr, "clearing with cheats off forgets it");
	cheat.set_grabbed_actor(&npc);
	check_grabbed(nullptr, "nothing is remembered with cheats off");

	grab(&npc);
	gwin.clear_world(true);
	check_grabbed(nullptr, "clear_world forgets the actor");

	grab(&npc);
	cheat.enabled = false;
	gwin.clear_world(true);
	check_grabbed(nullptr, "clear_world with cheats off forgets the actor");

	Game_object_shared keep;
	grab(&npc);
	npc.remove_this(&keep);
	check_grabbed(&npc, "a temporary removal keeps the actor");
	npc.remove_this(nullptr);
	check_grabbed(nullptr, "removing a monster forgets it");

	if (failures) {
		return 1;
	}
	std::cout << "Cheat screen grabbed actor: all checks passed" << std::endl;
	return 0;
}
