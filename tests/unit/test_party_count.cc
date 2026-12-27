// The party count comes from 'gamedat/usecode.dat' (Party_manager::set_count):
// a damaged saved game must not make it larger than the party list.
#include "harness.h"
#include "party.h"

// party.cc needs the game window, so it is not part of the unit build.
Party_manager::Party_manager() : party{}, party_count(0), dead_party{}, dead_party_count(0), valid{}, validcnt(0) {}

namespace {
	int stored_count(int n) {
		Party_manager party;
		party.set_count(n);
		return party.get_count();
	}
}    // namespace

TEST(party_count_in_range_is_kept) {
	CHECK_EQ(stored_count(0), 0);
	CHECK_EQ(stored_count(3), 3);
	CHECK_EQ(stored_count(EXULT_PARTY_MAX), EXULT_PARTY_MAX);
}

TEST(party_count_from_damaged_save_is_limited) {
	CHECK_EQ(stored_count(EXULT_PARTY_MAX + 1), EXULT_PARTY_MAX);
	CHECK_EQ(stored_count(0xFFFF), EXULT_PARTY_MAX);
	CHECK_EQ(stored_count(-1), 0);
}
