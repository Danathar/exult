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

// Time_queue in map edit mode: an event handler may remove other entries,
// including the one that was due next (a follower going dormant).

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

	void handle_event(unsigned long, uintptr) override {
		++runs;
		queue->remove(victim);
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
	bool in_map_editor() const {
		return true;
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
}    // namespace

int main() {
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
