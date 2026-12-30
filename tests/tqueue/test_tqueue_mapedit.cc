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

// Time_queue in map edit mode and while paused: an event handler may remove
// other entries, including the one that was due next (a follower going dormant,
// an actor killed by an explosion). In map edit mode, a re-added avatar entry
// can be due at once while paused, and must wait for the next call.

// Skip the engine headers tqueue.cc includes and provide only what it uses.
#define INCL_ACTORS
#define CHEAT_H
#define GAMEWIN_H

#include "tqueue.h"

#include <iostream>

class Main_actor : public Time_sensitive {
public:
	Time_queue*     queue  = nullptr;
	Time_sensitive* victim = nullptr;
	int             runs   = 0;
	bool            readd  = false;

	void handle_event(unsigned long curtime, uintptr udata) override {
		++runs;
		queue->remove(victim);
		// Stops after a few runs, so that a regression fails instead of hanging.
		if (readd && runs < 5) {
			queue->add(curtime + 100, this, udata);
		}
	}
};

class Game_window {
public:
	Main_actor* avatar = nullptr;

	static Game_window* get_instance() {
		static Game_window instance;
		return &instance;
	}

	Main_actor* get_main_actor() const {
		return avatar;
	}
};

struct Cheat {
	bool map_editor = true;

	bool in_map_editor() const {
		return map_editor;
	}
} cheat;

#include "tqueue.cc"

namespace {
	class Counter : public Time_sensitive {
	public:
		int runs = 0;

		void handle_event(unsigned long, uintptr) override {
			++runs;
		}
	};

	// Runs the avatar while paused, with a handler that re-adds it each time.
	bool paused_readd_runs_once() {
		Time_queue queue;
		Main_actor avatar;
		avatar.queue                        = &queue;
		avatar.readd                        = true;
		Game_window::get_instance()->avatar = &avatar;

		queue.add(10, &avatar);
		queue.pause(100);
		stub_ticks = 1100;    // Paused far longer than the 100 ms step delay.
		queue.activate(1100);
		const int first = avatar.runs;
		queue.activate(1100);

		if (first != 1 || avatar.runs != 2 || !avatar.in_queue()) {
			std::cerr << "tqueue paused re-add test failed: runs " << first << ", then " << avatar.runs << "\n";
			return false;
		}
		return true;
	}

	// Runs while paused, like an explosion that kills an actor during a conversation.
	class Remover : public Time_sensitive {
	public:
		Time_queue*     queue  = nullptr;
		Time_sensitive* victim = nullptr;
		int             runs   = 0;

		void handle_event(unsigned long, uintptr) override {
			++runs;
			queue->remove(victim);
		}
	};

	// Outside map edit mode, a paused queue runs only the entries marked
	// 'always'. One of them may remove the entry that comes next.
	bool paused_always_survives_removal_of_next() {
		cheat.map_editor = false;
		Time_queue queue;
		Remover    explosion;
		Counter    actor;
		Counter    text;
		explosion.set_always(true);
		text.set_always(true);
		explosion.queue  = &queue;
		explosion.victim = &actor;

		queue.add(10, &explosion);
		queue.add(20, &actor);    // Next in line when the explosion removes it.
		queue.add(30, &text);
		queue.pause(100);
		queue.activate(100);
		cheat.map_editor = true;

		if (explosion.runs != 1 || actor.runs != 0 || text.runs != 1 || actor.in_queue() || text.in_queue()) {
			std::cerr << "tqueue paused removal test failed: explosion " << explosion.runs << ", actor " << actor.runs << ", text "
					  << text.runs << "\n";
			return false;
		}
		return true;
	}
}    // namespace

int main() {
	if (!paused_readd_runs_once() || !paused_always_survives_removal_of_next()) {
		return 1;
	}
	Time_queue queue;
	Main_actor avatar;
	Counter    follower;
	Counter    animation;
	animation.set_always(true);
	avatar.queue                         = &queue;
	avatar.victim                        = &follower;
	Game_window::get_instance()->avatar = &avatar;

	queue.add(10, &avatar);
	queue.add(20, &follower);    // Next in line when the avatar removes it.
	queue.add(30, &animation);
	queue.activate(100);

	if (avatar.runs != 1 || follower.runs != 0 || animation.runs != 1 || follower.in_queue() || animation.in_queue()) {
		std::cerr << "tqueue map edit test failed: avatar " << avatar.runs << ", follower " << follower.runs << ", animation "
				  << animation.runs << "\n";
		return 1;
	}
	std::cout << "tqueue map edit test passed\n";
	return 0;
}
