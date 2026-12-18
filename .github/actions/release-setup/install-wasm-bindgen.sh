#!/usr/bin/env bash
# Install the Cargo.lock-matched release binary; compile only if retrieval fails.
set -euo pipefail

version=$(grep -A1 'name = "wasm-bindgen"$' Cargo.lock | sed -n 's/version = "\(.*\)"/\1/p')
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo '::error::Cannot read a single wasm-bindgen version from Cargo.lock.' >&2
  exit 1
fi
if wasm-bindgen --version 2>/dev/null | grep -Fxq "wasm-bindgen $version"; then
  exit 0
fi

case "$RUNNER_OS/$RUNNER_ARCH" in
  macOS/ARM64) target=aarch64-apple-darwin ;;
  macOS/X64) target=x86_64-apple-darwin ;;
  Windows/X64) target=x86_64-pc-windows-msvc ;;
  Linux/X64) target=x86_64-unknown-linux-musl ;;
  *) echo "::error::Unsupported wasm-bindgen runner: $RUNNER_OS/$RUNNER_ARCH" >&2; exit 1 ;;
esac

runner_temp=${RUNNER_TEMP:?}
if test "$RUNNER_OS" = Windows; then runner_temp=$(cygpath -u "$runner_temp"); fi
scratch=$(mktemp -d "$runner_temp/wasm-bindgen.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
archive="wasm-bindgen-$version-$target.tar.gz"
url="https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/$archive"
if curl --fail --location --retry 2 --connect-timeout 20 --speed-limit 1024 --speed-time 60 "$url" -o "$scratch/$archive" &&
   curl --fail --location --retry 2 --connect-timeout 20 --speed-limit 1024 --speed-time 60 "$url.sha256sum" -o "$scratch/$archive.sha256sum"; then
  # Fail closed on a bad checksum or malformed archive, rather than hiding it
  # with a source build. Git Bash has sha256sum; macOS has shasum.
  # The published .sha256sum names the file under a build folder, so compare
  # the hash value itself.
  expected=$(awk 'NR==1 {print tolower($1)}' "$scratch/$archive.sha256sum")
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$scratch/$archive" | awk '{print tolower($1)}')
  else
    actual=$(shasum -a 256 "$scratch/$archive" | awk '{print tolower($1)}')
  fi
  if ! [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || test "$expected" != "$actual"; then
    echo "::error::wasm-bindgen $version checksum mismatch (expected $expected, got $actual)." >&2
    exit 1
  fi
  echo "wasm-bindgen $version checksum OK"
  tar -xzf "$scratch/$archive" -C "$scratch"
  suffix=''
  if test "$RUNNER_OS" = Windows; then suffix=.exe; fi
  install_dir="$runner_temp/wasm-bindgen-$version"
  mkdir -p "$install_dir"
  for tool in wasm-bindgen wasm-bindgen-test-runner; do
    cp "$scratch/wasm-bindgen-$version-$target/$tool$suffix" "$install_dir/"
    chmod +x "$install_dir/$tool$suffix"
  done
  export PATH="$install_dir:$PATH"
  if test "$RUNNER_OS" = Windows; then
    cygpath -w "$install_dir" >> "$GITHUB_PATH"
  else
    echo "$install_dir" >> "$GITHUB_PATH"
  fi
else
  echo '::warning::Prebuilt wasm-bindgen download failed; compiling the locked version.' >&2
  cargo install --locked wasm-bindgen-cli --version "$version"
fi
wasm-bindgen --version | grep -Fx "wasm-bindgen $version"
