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

// Grouped actions (Group_actor_action), as used by the weaver for the spinning
// wheel and the loom: a one-shot sound grouped with an animation that takes
// several ticks must play once per turn of the wheel, not once per frame.
//
// The functions under test come from actions.cc; tests/run-unit-tests.sh copies
// them into actions_under_test.inc. actions.h is the real one.

#include "actions.h"

#include <iostream>
#include <memory>

class Game_object : public std::enable_shared_from_this<Game_object> {
	int frame = 0;

public:
	constexpr static int num_frames = 6;

	int get_num_frames() const {
		return num_frames;
	}

	int get_framenum() const {
		return frame;
	}

	void change_frame(int f) {
		frame = f;
	}
};

using Game_object_shared = std::shared_ptr<Game_object>;

static Game_object_weak weak_from_obj(Game_object* obj) {
	return obj ? obj->weak_from_this() : Game_object_weak();
}

class Actor {
	Actor_action* action = nullptr;

public:
	~Actor() {
		delete action;
	}

	Actor_action* get_action() const {
		return action;
	}

	void set_action(Actor_action* act) {
		if (action) {
			action->kill();
		}
		action = act;
	}
};

class Audio {
public:
	int sounds = 0;

	static Audio* get_ptr() {
		static Audio audio;
		return &audio;
	}

	void play_sound_effect(int, Game_object*, int, int) {
		sounds++;
	}
};

long Actor_action::seqcnt = 0;

// Path walking is not under test.
Actor_action* Actor_action::walk_to_tile(Actor*, const Tile_coord&, const Tile_coord&, int, bool) {
	return nullptr;
}

#include "actions_under_test.inc"

static int failures = 0;

static void check_equal(int got, int want, const char* what) {
	if (got != want) {
		std::cerr << "FAIL: " << what << ": got " << got << ", want " << want << std::endl;
		failures++;
	}
}

// Runs the actor's action to its end, as Npc_actor::handle_event does, and returns the ticks taken.
static int run(Actor& actor) {
	int ticks = 1;
	while (actor.get_action() && actor.get_action()->handle_event(&actor) && ticks < 1000) {
		ticks++;
	}
	return ticks;
}

static Actor_action* turn_with_sound(Game_object* wheel) {
	return new Group_actor_action(new Play_sfx_actor_action(97, wheel), new Object_animate_actor_action(wheel, 1, 250));
}

static void test_sound_plays_once_per_turn() {
	const auto wheel = std::make_shared<Game_object>();
	Actor      weaver;
	auto**     a = new Actor_action*[5];
	for (int i = 0; i < 4; i++) {
		a[i] = turn_with_sound(wheel.get());
	}
	a[4] = nullptr;
	weaver.set_action(new Sequence_actor_action(a));
	Audio::get_ptr()->sounds = 0;
	const int ticks          = run(weaver);
	check_equal(Audio::get_ptr()->sounds, 4, "sounds for 4 turns of the wheel");
	check_equal(ticks, 4 * Game_object::num_frames + 1, "ticks for 4 turns of the wheel");
	check_equal(wheel->get_framenum(), 0, "wheel frame at the end");
}

// Replaces the actor's action, which deletes the group it is in.
class Replacing_action : public Actor_action {
public:
	int handle_event(Actor* actor) override {
		actor->set_action(nullptr);
		return 0;
	}
};

static void test_group_deleted_by_its_own_action() {
	const auto wheel = std::make_shared<Game_object>();
	Actor      weaver;
	weaver.set_action(new Group_actor_action(new Replacing_action(), new Play_sfx_actor_action(97, wheel.get())));
	Audio::get_ptr()->sounds = 0;
	run(weaver);
	check_equal(Audio::get_ptr()->sounds, 0, "sounds after the group was deleted");
}

static void test_stop_after_an_action_finished() {
	const auto wheel = std::make_shared<Game_object>();
	Actor      weaver;
	weaver.set_action(turn_with_sound(wheel.get()));
	weaver.get_action()->handle_event(&weaver);
	weaver.get_action()->stop(&weaver);
}

int main() {
	test_sound_plays_once_per_turn();
	test_group_deleted_by_its_own_action();
	test_stop_after_an_action_finished();
	if (failures) {
		return 1;
	}
	std::cout << "Grouped actions: all checks passed" << std::endl;
	return 0;
}
