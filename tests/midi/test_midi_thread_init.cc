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

// Threaded MIDI drivers: starting one whose device does not open must return
// the error instead of waiting for ever.
//
// The functions under test come from audio/midi_drivers/LowLevelMidiDriver.cpp;
// tests/run-unit-tests.sh copies them into midi_thread_under_test.inc.

#include "common_types.h"

#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <memory>
#include <mutex>
#include <queue>
#include <thread>

#define giveinfo()
#define LLMD_MINIMUM_YIELD_THRESHOLD 6
#define LLMD_NUM_SEQ                 4

struct XMidiSequence {
	sint32 timeTillNext() {
		return 0;
	}
};

// Only what the copied functions use.
class LowLevelMidiDriver : public std::enable_shared_from_this<LowLevelMidiDriver> {
public:
	enum Messages {
		LLMD_MSG_NONE               = 0,
		LLMD_MSG_UNKNOWN            = 1 << 30,
		LLMD_MSG_THREAD_INIT        = -1,
		LLMD_MSG_THREAD_INIT_FAILED = -2,
	};

	struct ComMessage {
		Messages type;
		int      sequence;

		struct {
			struct {
				int code;
			} init_failed;
		} data{};

		ComMessage(Messages t, int seq) : type(t), sequence(seq) {}
	};

	enum class PlaySeqResult {
		terminate = 0,
		normal    = 1,
		delayreq  = 2,
	};

	int  open_result = 0;
	bool closed      = false;
	bool initialized = false;

	std::queue<ComMessage>                       messages;
	std::unique_ptr<std::recursive_timed_mutex>  mutex = std::make_unique<std::recursive_timed_mutex>();
	std::unique_ptr<std::condition_variable_any> cond  = std::make_unique<std::condition_variable_any>();
	std::unique_ptr<std::thread>                 thread;
	std::atomic_bool                             quit_thread{false};

	std::chrono::duration<uint32, std::ratio<1, 6000>> xmidi_clock{0};
	decltype(xmidi_clock)                              start_track_delay_until{0};

	XMidiSequence* sequences[LLMD_NUM_SEQ] = {};

	int display_base       = 0;
	int display_mem_size   = 0;
	int all_dev_reset_base = 0;

	std::unique_lock<std::recursive_timed_mutex> LockMutex(std::chrono::milliseconds timeout = std::chrono::milliseconds::max()) {
		if (timeout != std::chrono::milliseconds::max()) {
			return std::unique_lock<std::recursive_timed_mutex>(*mutex, timeout);
		}
		return std::unique_lock<std::recursive_timed_mutex>(*mutex);
	}

	void yield() {
		std::this_thread::yield();
	}

	int open() {
		return open_result;
	}

	void close() {
		closed = true;
	}

	void increaseThreadPriority() {}

	void sendMT32SystemMessage(int, int, int, const void*) {}

	// End the play loop at once.
	PlaySeqResult playSequences() {
		return PlaySeqResult::terminate;
	}

	// Only reached when a thread is still there from an earlier start.
	void destroyThreadedSynth() {
		thread->join();
		thread.reset();
	}

	sint32     peekComMessageType(std::chrono::milliseconds timeout = {});
	void       sendComMessage(const ComMessage& message);
	int        initThreadedSynth();
	static int threadMain_Static(std::shared_ptr<LowLevelMidiDriver> ptr);
	int        threadMain();
};

#include "midi_thread_under_test.inc"

static int failures = 0;

static void check(bool ok, const char* what) {
	if (!ok) {
		std::cerr << "FAIL: " << what << std::endl;
		failures++;
	}
}

int main() {
	// A start that hangs kills the test instead of stalling the run.
	alarm(60);

	auto driver         = std::make_shared<LowLevelMidiDriver>();
	driver->open_result = 42;
	check(driver->initThreadedSynth() == 42, "a failed open returns its error code");
	check(!driver->thread, "a failed open leaves no thread behind");
	check(driver->messages.empty(), "a failed open leaves no messages behind");

	driver->open_result = 0;
	check(driver->initThreadedSynth() == 0, "a later start succeeds");
	check(static_cast<bool>(driver->thread), "a successful start keeps its thread");
	if (driver->thread) {
		driver->thread->join();
		driver->thread.reset();
	}
	check(driver->closed, "the thread closes the device when it ends");

	if (failures) {
		return 1;
	}
	std::cout << "MIDI thread start: all checks passed" << std::endl;
	return 0;
}
