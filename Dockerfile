FROM emscripten/emsdk:3.1.64 AS wasm-builder
WORKDIR /build
RUN git clone --depth 1 https://github.com/tevador/RandomX.git rx-src
RUN cat << 'EOF' > hasher_wrapper.cpp
#include "rx-src/src/randomx.h"
#include <cstdint>
#include <cstring>

static randomx_cache* g_cache = nullptr;
static randomx_vm* g_vm = nullptr;
static uint8_t g_seed[32] = {0};
static bool g_has_seed = false;

extern "C" {
int init_seed(const uint8_t* seed, int seed_len) {
  if (!seed || seed_len <= 0) return -1;
  uint8_t next_seed[32] = {0};
  int copy_len = seed_len < 32 ? seed_len : 32;
  std::memcpy(next_seed, seed, copy_len);
  if (g_has_seed && std::memcmp(g_seed, next_seed, 32) == 0 && g_vm != nullptr) return 0;
  std::memcpy(g_seed, next_seed, 32);
  g_has_seed = true;
  randomx_flags flags = randomx_get_flags();
  if (!g_cache) g_cache = randomx_alloc_cache(flags);
  if (!g_cache) return -2;
  randomx_init_cache(g_cache, g_seed, 32);
  if (!g_vm) g_vm = randomx_create_vm(flags, g_cache, nullptr);
  else randomx_vm_set_cache(g_vm, g_cache);
  return g_vm ? 0 : -3;
}

int hash_job(const uint8_t* input, int len, uint8_t* output) {
  if (!g_vm || !input || len <= 0 || !output) return -1;
  randomx_calculate_hash(g_vm, input, static_cast<size_t>(len), output);
  return 0;
}
}
EOF
RUN emcmake cmake -S rx-src -B build-rx -DRANDOMX_CXX_FLAGS="-O3" \
 && emmake make -C build-rx -j$(nproc) \
 && emcc -O3 -I"rx-src/src" hasher_wrapper.cpp build-rx/librandomx.a \
      -s WASM=1 \
      -s ALLOW_MEMORY_GROWTH=1 \
      -s INITIAL_MEMORY=335544320 \
      -s MAXIMUM_MEMORY=2147483648 \
      -s EXPORTED_FUNCTIONS="['_init_seed','_hash_job','_malloc','_free']" \
      -s EXPORTED_RUNTIME_METHODS="['HEAPU8']" \
      --no-entry \
      -o /build/hasher.wasm

FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
COPY --from=wasm-builder /build/hasher.wasm ./public/hasher.wasm
EXPOSE 3000
CMD ["node", "index.js"]