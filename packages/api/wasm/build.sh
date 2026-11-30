#!/bin/sh
# build.sh: makes jpeg.wasm from libjpeg-turbo 3.1.2 (C only, no SIMD) and decode.c. The .wasm is
# committed, so Workers Builds needs no compiler (docs/phase-8.md section 5). Needs clang and
# wasm-ld 18+, cmake, curl. Run from this folder: sh build.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=${TMPDIR:-/tmp}/digilight-jpeg-wasm
mkdir -p "$work" && cd "$work"
[ -d wasi-sysroot-25.0 ] || curl -sSL https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-25/wasi-sysroot-25.0.tar.gz | tar xz
[ -d libclang_rt.builtins-wasm32-wasi-25.0 ] || curl -sSL https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-25/libclang_rt.builtins-wasm32-wasi-25.0.tar.gz | tar xz
[ -d libjpeg-turbo-3.1.2 ] || curl -sSL https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/3.1.2/libjpeg-turbo-3.1.2.tar.gz | tar xz
cat > wasi.cmake <<T
set(CMAKE_SYSTEM_NAME WASI)
set(CMAKE_SYSTEM_PROCESSOR wasm32)
set(CMAKE_C_COMPILER clang)
set(CMAKE_C_COMPILER_TARGET wasm32-wasi)
set(CMAKE_SYSROOT $work/wasi-sysroot-25.0)
set(CMAKE_C_FLAGS "-O2")
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
T
mkdir -p build && cd build
cmake ../libjpeg-turbo-3.1.2 -DCMAKE_TOOLCHAIN_FILE="$work/wasi.cmake" -DWITH_SIMD=0 -DENABLE_SHARED=0 -DWITH_TURBOJPEG=0 -DWITH_ARITH_ENC=0 -DCMAKE_BUILD_TYPE=Release >/dev/null 2>&1
make jpeg-static -j8 >/dev/null
clang --target=wasm32-wasi --sysroot="$work/wasi-sysroot-25.0" -O2 -mexec-model=reactor \
  -I../libjpeg-turbo-3.1.2/src -I. "$here/decode.c" libjpeg.a -nodefaultlibs -lc \
  "$work/libclang_rt.builtins-wasm32-wasi-25.0/libclang_rt.builtins-wasm32.a" \
  -Wl,--export=dl_begin,--export=dl_rows,--export=dl_end,--export=dl_out,--export=dl_alloc,--export=dl_release,--strip-all \
  -Wl,-z,stack-size=1048576 -o "$here/jpeg.wasm"
ls -l "$here/jpeg.wasm"
