// Scene_layer teardown (scene_layer.h). Game_window::abort deletes the window
// while SI's load screen layer is still a member of it, so the layer is
// destroyed after get_instance() has been cleared and must not call into it.
//
// The real gamewin.h needs SDL, so this file claims its include guard and
// supplies the few members scene_layer.h names. Calling one of the counting
// members through a null window crashes the test binary.
#include "common_types.h"
#include "harness.h"
#include "ibuf8.h"

#define GAMEWIN_H

namespace {
	class Image_window {
	public:
		enum UiLayerKind {
			UiLayerFullScreenScene,
			UiLayerMousePointer
		};

		enum FillMode {
			Fill
		};

		int get_scaler() const {
			return 0;
		}

		int get_fill_scaler() const {
			return 0;
		}

		bool in_scene_mode() const {
			return false;
		}

		int get_scene_game_width() const {
			return 0;
		}

		int get_scene_game_height() const {
			return 0;
		}

		int get_active_scene_layer() const {
			return -1;
		}

		void set_scene_mode(bool, int, int, int) {}

		bool screen_to_layer(int, int, int, int&, int&) const {
			return false;
		}

		void screen_to_game(int, int, bool, int&, int&) const {}
	};

	class Game_window {
	public:
		static Game_window* instance;

		static Game_window* get_instance() {
			return instance;
		}

		Image_window  iwin;
		Image_buffer8 layer_buf{8, 8};
		int           destroyed     = 0;
		int           destroyed_num = -1;
		int           popped        = 0;

		Image_window* get_win() {
			return &iwin;
		}

		void set_ui_layer_config(Image_window::UiLayerKind, int, int, int, Image_window::FillMode, int) {}

		int create_layer(const char*, int, int, int, int, int) {
			return 3;
		}

		void destroy_layer(int handle) {
			++destroyed;
			destroyed_num = handle;
		}

		Image_buffer8* get_layer_ibuf(int) {
			return &layer_buf;
		}

		Image_buffer8* push_render_target(Image_buffer8*) {
			return nullptr;
		}

		void pop_render_target(Image_buffer8*) {
			++popped;
		}

		void clear_screen() {}

		void layer_set_ui_kind(int, Image_window::UiLayerKind) {}

		void layer_set_opaque(int, bool) {}

		void layer_set_visible(int, bool) {}

		void layer_set_dirty(int) {}

		void layer_set_z(int, int) {}

		uint32 get_ui_layer_kind_mask() const {
			return 0;
		}

		void set_ui_layer_kind_mask(uint32) {}

		int get_width() const {
			return 320;
		}

		int get_height() const {
			return 200;
		}

		bool get_fastmouse() const {
			return false;
		}
	};

	Game_window* Game_window::instance = nullptr;
}    // namespace

#include "scene_layer.h"

TEST(scene_layer_destroys_its_layer_while_the_window_lives) {
	Game_window gwin;
	Game_window::instance = &gwin;
	{
		Scene_layer layer;
		layer.begin_frame();
	}
	CHECK_EQ(gwin.popped, 1);
	CHECK_EQ(gwin.destroyed, 1);
	CHECK_EQ(gwin.destroyed_num, 3);
	Game_window::instance = nullptr;
}

TEST(scene_layer_outliving_the_window_does_not_call_into_it) {
	Game_window gwin;
	Game_window::instance = &gwin;
	{
		Scene_layer layer;
		layer.begin_frame();
		// What Game_window::~Game_window does before its members are destroyed.
		Game_window::instance = nullptr;
	}
	CHECK_EQ(gwin.popped, 0);
	CHECK_EQ(gwin.destroyed, 0);
}
