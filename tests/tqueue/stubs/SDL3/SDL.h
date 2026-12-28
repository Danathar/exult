// Stand-in for SDL, only for building tqueue.cc in test_tqueue_mapedit.cc.
#ifndef EXULT_TESTS_TQUEUE_SDL_H
#define EXULT_TESTS_TQUEUE_SDL_H

#include <cstdint>

inline std::uint64_t SDL_GetTicks() {
	return 0;
}

#endif
