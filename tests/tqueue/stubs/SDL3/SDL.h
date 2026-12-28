// Stand-in for SDL, only for building tqueue.cc in test_tqueue_mapedit.cc.
#ifndef EXULT_TESTS_TQUEUE_SDL_H
#define EXULT_TESTS_TQUEUE_SDL_H

#include <cstdint>

// Set by the test to say how long the queue has been paused.
inline std::uint64_t stub_ticks = 0;

inline std::uint64_t SDL_GetTicks() {
	return stub_ticks;
}

#endif
