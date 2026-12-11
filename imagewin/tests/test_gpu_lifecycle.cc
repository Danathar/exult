// Production renderer regression: link with engine objects, replacing main.
#include "conf/Configuration.h"
#include "imagewin/iwin8.h"
#include "imagewin/scalefx_gpu.h"

#include <iostream>
#include <stdexcept>
#include <string_view>

// The world GPU path logs this each time it builds a new world renderer, so a
// second message after a CPU-scaled scene shows the world is back on the GPU.
static int world_activations = 0;

static void SDLCALL count_activations(void*, int category, SDL_LogPriority priority, const char* message) {
	SDL_GetDefaultLogOutputFunction()(nullptr, category, priority, message);
	if (std::string_view(message).find("ScaleFX: GPU shaders active") != std::string_view::npos) {
		++world_activations;
	}
}

class Window : public Image_window8 {
public:
	using Image_window8::Image_window8;

	bool gpu() const {
		return ScaleFX::GPU::available(screen_renderer);
	}
};

int main() {
	SDL_SetLogOutputFunction(count_activations, nullptr);
	try {
		if (!SDL_Init(SDL_INIT_VIDEO)) {
			throw std::runtime_error(SDL_GetError());
		}
		config = new Configuration;
		config->set("config/video/scalefx_gpu", "auto", false);
		config->set("config/video/vsync", 0, false);
		{
			Window window(128, 96, 32, 24, 4, false, Image_window::ScaleFX, Image_window::Fit, Image_window::point);
			window.clear_clip();
			if (!window.gpu()) {
				throw std::runtime_error("No GPU renderer");
			}
			unsigned char palette[768];
			for (int i = 0; i < 768; ++i) {
				palette[i] = i % 256;
			}
			window.set_palette(palette, 255);
			window.fill8(1);
			window.show();
			if (world_activations != 1) {
				throw std::runtime_error("World frame did not use the GPU");
			}
			Image_buffer8 scene(20, 16);
			scene.fill8(1);
			// Show a scene that bypasses world scaling, then a world frame again.
			auto scene_round_trip = [&]() {
				auto* saved = window.set_render_buffer(&scene);
				window.set_scene_mode(true, 20, 16);
				window.show();
				window.set_scene_mode(false);
				window.set_render_buffer(saved);
				window.show();
			};
			scene_round_trip();
			if (world_activations != 2) {
				throw std::runtime_error("Scene permanently disabled GPU acceleration");
			}
			window.set_ui_config(32, 24, Image_window::ScaleFX, Image_window::Fit, Image_window::point);
			int   layer  = window.create_layer("Lifecycle UI", 16, 12);
			auto* pixels = window.get_layer_ibuf(layer);
			pixels->fill8(255);
			pixels->fill8(2, 5, 5, 2, 2);
			window.layer_set_visible(layer, true);
			window.layer_set_dirty(layer);
			window.show();
			scene_round_trip();
			if (world_activations != 3) {
				throw std::runtime_error("UI disabled GPU acceleration");
			}
		}
		delete config;
		config = nullptr;
		SDL_Quit();
		std::cout << "GPU world -> scene -> transparent UI transition passed\n";
		return 0;
	} catch (const std::exception& e) {
		std::cerr << e.what() << '\n';
		return 1;
	}
}
