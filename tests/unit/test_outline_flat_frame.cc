// shapes/vgafile.cc: outlining a selected shape must also work for a flat 8x8
// tile, which has no run-length data.
#include "databuf.h"
#include "harness.h"
#include "ibuf8.h"
#include "vgafile.h"

#include <vector>

namespace {
	constexpr int           size    = 24;
	constexpr unsigned char outline = 9;
}    // namespace

TEST(outline_of_flat_frame_is_the_border_of_the_painted_tile) {
	std::vector<unsigned char> pixels(64, 5);
	Shape_frame                frame(pixels.data(), 8, 8, 0, 0, false);
	Image_buffer8              img(size, size);
	img.fill8(0);
	frame.paint_rle_outline(&img, 16, 17, outline);

	// paint() puts the tile's top left corner 8 pixels up and left of (16, 17).
	constexpr int left   = 8;
	constexpr int top    = 9;
	constexpr int right  = left + 7;
	constexpr int bottom = top + 7;
	int           wrong  = 0;
	for (int y = 0; y < size; ++y) {
		for (int x = 0; x < size; ++x) {
			const bool inside   = x >= left && x <= right && y >= top && y <= bottom;
			const bool border   = inside && (x == left || x == right || y == top || y == bottom);
			const int  expected = border ? outline : 0;
			if (img.get_pixel8(x, y) != expected) {
				++wrong;
			}
		}
	}
	CHECK_EQ(wrong, 0);
}

TEST(outline_of_rle_frame_follows_its_scanlines) {
	// One-frame RLE shape, 4x1: total length 28, header length 8, xright 3,
	// then a raw scanline of 4 pixels at (0,0) and the terminator.
	const std::vector<unsigned char> bytes
			= {28, 0, 0, 0, 8, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 1, 2, 3, 4, 0, 0};
	IBufferDataView source(bytes.data(), bytes.size());
	Shape_file      shape(&source);
	Shape_frame*    frame = shape.get_frame(0);
	CHECK(frame != nullptr && frame->is_rle());
	if (frame == nullptr) {
		return;
	}
	Image_buffer8 img(size, size);
	img.fill8(0);
	frame->paint_rle_outline(&img, 16, 17, outline);

	int wrong = 0;
	for (int y = 0; y < size; ++y) {
		for (int x = 0; x < size; ++x) {
			const int expected = (y == 17 && x >= 16 && x <= 19) ? outline : 0;
			if (img.get_pixel8(x, y) != expected) {
				++wrong;
			}
		}
	}
	CHECK_EQ(wrong, 0);
}
