// Dead party list at the end of 'gamedat/usecode.dat' (usecode/ucdeadparty.h):
// every dead member must survive a save and reload, and older or damaged
// saves must not add anyone who was not completely read.
#include "harness.h"
#include "usecode/ucdeadparty.h"

#include <sstream>
#include <string>
#include <vector>

namespace {
	struct Fake_party {
		std::vector<int> dead;

		int get_dead_count() const {
			return static_cast<int>(dead.size());
		}

		int get_dead_member(int i) const {
			return dead.at(i);
		}
	};

	std::string save(const std::vector<int>& dead) {
		std::ostringstream os;
		OStreamDataSource  out(&os);
		write_usecode_dead_party(out, Fake_party{dead});
		return os.str();
	}

	std::vector<int> load(const std::string& data) {
		std::istringstream in(data);
		std::vector<int>   dead;
		read_usecode_dead_party(in, [&dead](int npc_num) {
			dead.push_back(npc_num);
		});
		return dead;
	}
}    // namespace

TEST(usecode_dead_party_round_trip) {
	// More than the eight party slots, and a number that needs both bytes.
	const std::vector<int> dead = {1, 2, 3, 4, 5, 6, 7, 8, 9, 300};
	CHECK(load(save(dead)) == dead);
	CHECK(load(save({})).empty());
}

TEST(usecode_dead_party_older_save) {
	CHECK(load("").empty());
	// Reading already failed before the list, as with a save lacking the map.
	std::istringstream in("");
	little_endian::Read2(in);
	int added = 0;
	read_usecode_dead_party(in, [&added](int) {
		added++;
	});
	CHECK_EQ(added, 0);
}

TEST(usecode_dead_party_truncated) {
	const std::string      data  = save({1, 2});
	const std::vector<int> first = {1};
	CHECK(load(data.substr(0, 1)).empty());
	CHECK(load(data.substr(0, 2)).empty());
	CHECK(load(data.substr(0, 3)).empty());
	CHECK(load(data.substr(0, 4)) == first);
	CHECK(load(data.substr(0, 5)) == first);
}

TEST(usecode_dead_party_damaged) {
	// The Avatar is skipped, and nothing past the count is read.
	const std::string      data     = save({0, 5}) + save({7});
	const std::vector<int> expected = {5};
	CHECK(load(data) == expected);
}
