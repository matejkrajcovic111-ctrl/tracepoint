#!/usr/bin/env bash
# Builds a PotreeConverter that runs on (nearly) every x86_64 Linux: compiled on glibc 2.28 (manylinux_2_28,
# AlmaLinux 8) with the C++ runtime linked in, oneTBB and laszip beside it (found through RUNPATH $ORIGIN).
# The ready-made 2.1.2 release needs glibc 2.38 and GCC 13's libstdc++, so it only starts on the newest systems.
#
#   podman run --rm -v "$PWD/tools/potreeconverter:/work:Z" quay.io/pypa/manylinux_2_28_x86_64:2026.11.14-1 bash /work/build.sh
#
# Writes /work/potreeconverter-<version>-tp<build>-linux-x64.tar.xz (install.sh pins its SHA-256).
set -euo pipefail

PC_VERSION=2.1.2
PC_COMMIT=c2328c433c7776e231d86712bb4074c82659e366
TBB_VERSION=v2022.3.0
BUILD=1
OUT=${OUT_DIR:-/work}/potreeconverter-$PC_VERSION-tp$BUILD-linux-x64.tar.xz
JOBS=${JOBS:-4}

src=/tmp/src
rm -rf "$src" && mkdir -p "$src"
cd "$src"

# oneTBB (libtbb.so.12), built here so it needs no newer glibc either.
git clone -q --depth 1 --branch "$TBB_VERSION" https://github.com/uxlfoundation/oneTBB.git tbb
cmake -S tbb -B tbb-build -DCMAKE_BUILD_TYPE=Release -DTBB_TEST=OFF -DTBB_EXAMPLES=OFF -DTBB_STRICT=OFF \
  -DCMAKE_INSTALL_PREFIX="$src/tbb-install" -DCMAKE_SHARED_LINKER_FLAGS="-static-libstdc++ -static-libgcc" >/dev/null
cmake --build tbb-build -j "$JOBS" >/dev/null
cmake --install tbb-build >/dev/null

# PotreeConverter at the 2.1.2 release commit.
git clone -q https://github.com/potree/PotreeConverter.git pc
git -C pc checkout -q "$PC_COMMIT"
cmake -S pc -B pc-build -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DTBB_DIR="$src/tbb-install/lib64/cmake/TBB" \
  -DCMAKE_EXE_LINKER_FLAGS="-static-libstdc++ -static-libgcc -L$src/tbb-install/lib64" -DCMAKE_CXX_FLAGS="-I$src/tbb-install/include" -DCMAKE_SHARED_LINKER_FLAGS="-static-libstdc++ -static-libgcc" \
  -DCMAKE_BUILD_RPATH='$ORIGIN' -DCMAKE_BUILD_RPATH_USE_ORIGIN=ON -DCMAKE_SKIP_BUILD_RPATH=OFF >/dev/null
cmake --build pc-build -j "$JOBS" >/dev/null

# The package: the converter, its two libraries, the page template it copies, and every licence.
pkg=$src/pkg/PotreeConverter
mkdir -p "$pkg/licenses"
cp pc-build/PotreeConverter "$pkg/"
cp -L "$(find pc-build -name 'liblaszip.so' | head -n1)" "$pkg/"
cp -L "$src"/tbb-install/lib64/libtbb.so.12 "$pkg/"
cp -r pc-build/resources "$pkg/"
cp pc/LICENSE "$pkg/licenses/PotreeConverter-LICENSE"
cp tbb/LICENSE.txt "$pkg/licenses/oneTBB-LICENSE.txt"
cp pc/Converter/libs/laszip/COPYING "$pkg/licenses/laszip-COPYING" 2>/dev/null || cp pc/Converter/libs/laszip/*LICENSE* "$pkg/licenses/" 2>/dev/null || true
patchelf --set-rpath '$ORIGIN' "$pkg/PotreeConverter" "$pkg/liblaszip.so"
strip "$pkg/PotreeConverter" "$pkg/liblaszip.so" "$pkg/libtbb.so.12"

# Proof it stays within glibc 2.28 and brings its own C++ runtime.
for f in "$pkg/PotreeConverter" "$pkg/liblaszip.so" "$pkg/libtbb.so.12"; do
  g=$(objdump -T "$f" | grep -oE 'GLIBC_[0-9.]+' | sort -Vu | tail -n1)
  x=$(objdump -T "$f" | grep -oE 'GLIBCXX_[0-9.]+' | sort -Vu | tail -n1 || true)
  echo "$(basename "$f"): needs ${g:-no glibc version} ${x:+and $x}"
  [ "$(printf '%s\n' "$g" GLIBC_2.28 | sort -V | tail -n1)" = GLIBC_2.28 ] || { echo "too new: $g" >&2; exit 1; }
  [ -z "$x" ] || { echo "needs the system libstdc++ ($x)" >&2; exit 1; }
done
readelf -d "$pkg/PotreeConverter" | grep -E 'NEEDED|RUNPATH'

tar -C "$src/pkg" -cJf "$OUT" PotreeConverter
sha256sum "$OUT"
