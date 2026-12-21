set(DEPENDENCY exult-${EXULT_VERSION})

# The NDK build of Exult is configured with --disable-data, so it does not generate the data headers
# (exult_flx.h and friends). The top-level build has already generated them in its own build directory,
# which is outside the source tree. Let the compiler find them there, both as "data/exult_flx.h" and
# as "exult_flx.h". Exult is the last dependency, so no other dependency's environment is affected.
file(APPEND ${ENVFILE} "export CPPFLAGS=\"-I${EXULT_BUILD_DIR} -I${EXULT_BUILD_DIR}/data\"\n")
include(../build_dependency.cmake)

# Exult depends on SDL and mt32emu
set_target_properties(${DEPENDENCY} PROPERTIES INTERFACE_LINK_LIBRARIES "SDL3;mt32emu;fluidsynth")
