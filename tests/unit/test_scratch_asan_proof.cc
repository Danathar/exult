// THROWAWAY (issue #582 proof). Not for merge.
// A short bulk read from a view that covers a whole heap allocation. It checks
// only the flag and the bytes that exist, so a read past the end of the
// allocation gives the same answers and the plain build passes.
#include "databuf.h"
#include "harness.h"

#include <memory>

TEST(scratch_short_bulk_read_from_exact_heap_buffer) {
	auto raw = std::make_unique<unsigned char[]>(3);
	raw[0] = 'a';
	raw[1] = 'b';
	raw[2] = 'c';
	IBufferDataView in(raw.get(), 3);
	unsigned char   dest[8] = {};
	in.read(dest, sizeof(dest));
	CHECK_EQ(dest[0], 'a');
	CHECK_EQ(dest[2], 'c');
	CHECK(in.fail());
}
