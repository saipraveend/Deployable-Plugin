#!/usr/bin/env bash
# Installs Zephyr for Deployable into ~/.deployable/zephyr (or $DEPLOYABLE_ZEPHYR_DIR). Needs no administrator rights.
#   install-zephyr.sh               Zephyr itself: enough for simulated runs (about 750 MB on the disk).
#   install-zephyr.sh hal_stm32 …   Also the named Zephyr modules, which real boards need.
#   install-zephyr.sh --sdk arm     Also the compiler real boards with that kind of processor are built with: the
#                                   Zephyr SDK with only that toolchain (about 100 to 200 MB). Takes arm, arm64,
#                                   riscv, x86, arc, or a Zephyr SDK toolchain name such as arm-zephyr-eabi.
#   install-zephyr.sh --live        Also the part of the RISC-V compiler the workbench page's live board is built with
#                                   (150 MB to download, about 370 MB on the disk).
# What it needs from the computer: git, a C compiler, and curl or wget. A Python or CMake new enough for this Zephyr,
# and Ninja, are taken from the computer where it has them and fetched into the same folder where it does not.
# Safe to run again: what is already there is left alone, and an install that was cut short is finished. The last
# step writes a mark that the install is complete; Deployable trusts nothing before it. Deployable runs this by
# itself when it is needed.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${DEPLOYABLE_ZEPHYR_DIR:-$HOME/.deployable/zephyr}"
case "$ROOT" in /*) ;; *) ROOT="$PWD/$ROOT" ;; esac
VERSION="${ZEPHYR_VERSION:-v4.5.1}"
# The commit the release's tag names. What is cloned is checked against it, so that a tag moved to other code is not
# installed as if it were the release. Another release (ZEPHYR_VERSION) needs its own commit in ZEPHYR_COMMIT.
case "$VERSION" in
  v4.5.1) COMMIT="${ZEPHYR_COMMIT:-4e66dbffab0d56bca34990519c5d1cdcc98dcf36}" ;;
  # Past its end of life (no more fixes from Zephyr), for a project that is held to it: ZEPHYR_VERSION=v4.1.0.
  v4.1.0) COMMIT="${ZEPHYR_COMMIT:-7823374e872145b5bd018bfe447839eb36042611}" ;;
  *) COMMIT="${ZEPHYR_COMMIT:-}" ;;
esac
# The versions this was tested with: the newest ones are not taken unseen.
WEST_VERSION="1.5.0"
CMAKE_VERSION="3.31.10"
NINJA_VERSION="1.13.0"
LPC_CHECKSUM_VERSION="3.0.0"
IMGTOOL_VERSION="2.5.2"
UV_VERSION="0.14.0"
export PIP_DISABLE_PIP_VERSION_CHECK=1
DONE="$ROOT/.installed-$VERSION"
sdk=""; live=""; extra=""; blobs=""; only=""; modules=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --sdk) sdk="${2:-}"; shift 2 || { echo "--sdk needs a processor kind, such as --sdk arm"; exit 2; } ;;
    --sdk=*) sdk="${1#--sdk=}"; shift ;;
    --live) sdk=riscv; live=1; shift ;;
    --maker-files) blobs="${2:-}"; [[ "$blobs" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "--maker-files needs a module's name, such as --maker-files hal_espressif"; exit 2; }; shift 2 ;;
    --only) only="${2:-}"; [[ "$only" =~ ^[A-Za-z0-9_./-]+$ ]] || { echo "Not the name of a file: $only"; exit 2; }; shift 2 ;;
    -*) echo "Unknown option: $1"; exit 2 ;;
    *) [[ "$1" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Not a module name: $1"; exit 2; }; modules+=("$1"); shift ;;
  esac
done
case "$sdk" in
  "") ;;
  arm) sdk=arm-zephyr-eabi ;;
  arm64|aarch64) sdk=aarch64-zephyr-elf ;;
  riscv|riscv64) sdk=riscv64-zephyr-elf ;;
  x86|x86_64) sdk=x86_64-zephyr-elf ;;
  arc) sdk=arc-zephyr-elf ;;
  # A toolchain name: arm-zephyr-eabi, riscv64-zephyr-elf, or an Xtensa chip's own, xtensa-espressif_esp32_zephyr-elf.
  *) [[ "$sdk" =~ ^[a-z0-9_]+(-[a-z0-9_]+)*[-_]zephyr-(eabi|elf)$ ]] || { echo "Unknown processor kind for --sdk: $sdk (arm, arm64, riscv, x86, arc, or a toolchain name)"; exit 2; } ;;
esac
# Everything that is missing is named at once, with the one command that installs it where that is known.
missing=(); packages=()
need() { missing+=("$1"); packages+=("$2"); }
command -v git >/dev/null || need git git
command -v gcc >/dev/null || command -v cc >/dev/null || need gcc gcc
command -v curl >/dev/null || command -v wget >/dev/null || need curl curl
if [ "${#missing[@]}" -gt 0 ]; then
  names="$(printf '%s, ' "${missing[@]}")"
  how=""
  ! command -v apt-get >/dev/null || how=" The command: sudo apt-get install -y ${packages[*]}"
  echo "Missing: ${names%, }. Install it and run this again.$how"
  exit 1
fi
# fetch <address> <file>; check <file> <SHA-256> <its name>: a file that is not the one expected is never used.
fetch() {
  if command -v curl >/dev/null; then curl -fsSL --retry 3 --retry-delay 2 -o "$2" "$1"
  else wget -q --tries=3 -O "$2" "$1" || { echo "Failed to fetch $1"; return 1; }; fi
}
check() {
  local got
  if command -v sha256sum >/dev/null; then got="$(sha256sum "$1")"; else got="$(shasum -a 256 "$1")"; fi
  [ "${got%% *}" = "$2" ] || { echo "What was downloaded as $3 is not the file this installer knows (checksum ${got%% *}, expected $2). It was not used."; return 1; }
}
# One run at a time in this folder, whichever Deployable started it (each Claude window runs its own): two at once
# remove or half-clone each other's files ("cannot mkdir …: File exists"). A second run waits for the first, then finds
# its work done. A lock whose holder has stopped (a run killed when its caller gave up, a computer restarted) is taken
# over; so is one older than any install takes, which covers a holder on another computer sharing this folder.
mkdir -p "$ROOT"
# Everything below runs from the install folder, never from the folder this was started in: that may be a project
# from anywhere, and python and git read files from where they are started.
cd "$ROOT"
LOCK="$ROOT/.install.lock"
me="$$ $(uname -n)"
alive() { kill -0 "$1" 2>/dev/null || ps -p "$1" >/dev/null 2>&1; }
# The owner file decides who holds it: bash itself creates it only if it is not there. mkdir alone does not decide: the
# one in Ubuntu 26.04 can report success to two runs that make the folder at the same moment.
take() { mkdir "$LOCK" 2>/dev/null && (set -o noclobber; echo "$me" > "$LOCK/owner") 2>/dev/null; }
waiting=""
until take; do
  holder="$(cat "$LOCK/owner" 2>/dev/null || true)"
  stale=""
  if [ -z "$holder" ]; then
    [ -z "$(find "$LOCK" -maxdepth 0 -mmin +1 2>/dev/null)" ] || stale=1
  elif [ "${holder#* }" = "${me#* }" ] && ! alive "${holder%% *}"; then
    stale=1
  fi
  [ -z "$(find "$LOCK" -maxdepth 0 -mmin +180 2>/dev/null)" ] || stale=1
  if [ -n "$stale" ]; then
    # Moved aside, and removed only if it is still the lock found stale: two runs that both found it stale do not
    # remove the lock the first of them takes next.
    if mv "$LOCK" "$LOCK.stale.$$" 2>/dev/null; then
      if [ "$(cat "$LOCK.stale.$$/owner" 2>/dev/null || true)" = "$holder" ]; then rm -rf "$LOCK.stale.$$"
      elif [ ! -e "$LOCK" ]; then mv "$LOCK.stale.$$" "$LOCK" 2>/dev/null || true; fi
    fi
    continue
  fi
  [ -n "$waiting" ] || { echo "Another install is running in $ROOT (process ${holder%% *}); waiting for it to finish…"; waiting=1; }
  sleep 2
done
trap '[ "$(cat "$LOCK/owner" 2>/dev/null || true)" != "$me" ] || { mv "$LOCK" "$LOCK.done.$$" && rm -rf "$LOCK.done.$$"; }' EXIT
# The virtual environment everything here runs in. Zephyr 4.4 and newer need Python 3.12 (Ubuntu 22.04 and Debian 12
# have an older one), and Debian and Ubuntu ship Python without what makes a virtual environment. Where the computer has
# no Python that will do, uv (one program, checked against its SHA-256) brings one, inside this folder only.
make_venv() {
  local p kind sum
  rm -rf "$ROOT/venv"
  for p in python3 python3.14 python3.13 python3.12; do
    # -I: python takes no modules from the current folder or the environment.
    if command -v "$p" >/dev/null && "$p" -I -c 'import sys, ensurepip, venv; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
      "$p" -I -m venv "$ROOT/venv"
      return
    fi
  done
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) kind=x86_64-unknown-linux-gnu; sum=5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9 ;;
    Linux-aarch64 | Linux-arm64) kind=aarch64-unknown-linux-gnu; sum=8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef ;;
    Darwin-x86_64) kind=x86_64-apple-darwin; sum=07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45 ;;
    Darwin-arm64) kind=aarch64-apple-darwin; sum=9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1 ;;
    *) echo "Missing: Python 3.12 or newer, with venv. Install it and run this again."; exit 1 ;;
  esac
  echo "This computer has no Python 3.12 that can make a virtual environment: fetching one into $ROOT…"
  rm -rf "$ROOT/uv.tmp"; mkdir -p "$ROOT/uv.tmp"
  fetch "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-$kind.tar.gz" "$ROOT/uv.tmp/uv.tar.gz"
  check "$ROOT/uv.tmp/uv.tar.gz" "$sum" "uv-$kind.tar.gz"
  tar -xzf "$ROOT/uv.tmp/uv.tar.gz" -C "$ROOT/uv.tmp" --strip-components=1
  UV_NO_CONFIG=1 UV_CACHE_DIR="$ROOT/uv.tmp/cache" UV_PYTHON_INSTALL_DIR="$ROOT/python" "$ROOT/uv.tmp/uv" venv --quiet --seed --managed-python --python 3.12 "$ROOT/venv"
  rm -rf "$ROOT/uv.tmp"
}
# Prints what is in a workspace that no install put there: changed files in Zephyr or a module, and folders of its own.
changed() {
  local git
  find "$1" -mindepth 1 -maxdepth 1 ! -name zephyr ! -name modules ! -name .west ! -name bootloader ! -name tools
  while IFS= read -r git; do git -C "${git%/.git}" status --porcelain 2>/dev/null || echo "$git"; done < <(find "$1" -maxdepth 6 -name .git)
}
if [ ! -f "$DONE" ]; then
  echo "Installing Zephyr $VERSION (first time only)…"
  # Each step is skipped when it is already done, so an install that was cut short goes on from where it stopped.
  [ -n "$COMMIT" ] || { echo "Zephyr $VERSION is not a release this installer knows (v4.5.1). To install it, also set ZEPHYR_COMMIT to the commit its tag names, so that what is downloaded can be checked."; exit 1; }
  # Zephyr first, beside the one that is here: where an earlier Deployable installed another release, that one stays
  # whole until everything that replaces it has been downloaded. A clone cut short is never taken for a whole one.
  old=""
  if [ -e "$ROOT/ws/zephyr/.git" ] && [ "$(git -C "$ROOT/ws/zephyr" rev-parse HEAD 2>/dev/null)" != "$COMMIT" ]; then old=1; fi
  if [ -n "$old" ] || [ ! -f "$ROOT/ws/zephyr/west.yml" ]; then
    if [ "$(git -C "$ROOT/ws.new/zephyr" rev-parse HEAD 2>/dev/null)" != "$COMMIT" ]; then
      rm -rf "$ROOT/ws.tmp" "$ROOT/ws.new"
      git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" https://github.com/zephyrproject-rtos/zephyr "$ROOT/ws.tmp/zephyr"
      got="$(git -C "$ROOT/ws.tmp/zephyr" rev-parse HEAD)"
      if [ "$got" != "$COMMIT" ]; then
        rm -rf "$ROOT/ws.tmp"
        echo "The Zephyr that was downloaded is not release $VERSION as this installer knows it (commit $got, expected $COMMIT). Nothing was installed."
        exit 1
      fi
      mv "$ROOT/ws.tmp" "$ROOT/ws.new"
    fi
  fi
  # An environment made for an older Zephyr may hold a Python that is too old for this one: it is made again.
  if [ -x "$ROOT/venv/bin/python" ] && ! "$ROOT/venv/bin/python" -I -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then rm -rf "$ROOT/venv"; fi
  [ -x "$ROOT/venv/bin/pip" ] || make_venv
  # For the release Deployable builds with, every Python package is one version, held to its SHA-256 (the two lists beside
  # this file). For another release there is no such list: the versions named above, and what that Zephyr asks for.
  locked=""; [ "$VERSION" != v4.5.1 ] || [ ! -f "$HERE/zephyr-python.txt" ] || locked=1
  tools=("west==$WEST_VERSION")
  cmake --version 2>/dev/null | awk 'NR == 1 { split($3, v, "."); ok = v[1] > 3 || (v[1] == 3 && v[2] >= 28) } END { exit !ok }' || { tools+=("cmake==$CMAKE_VERSION"); extra=1; }
  command -v ninja >/dev/null || { tools+=("ninja==$NINJA_VERSION"); extra=1; }
  if [ -n "$locked" ]; then "$ROOT/venv/bin/pip" install --quiet --require-hashes -r "$HERE/zephyr-python.txt" ${extra:+-r "$HERE/zephyr-tools.txt"}
  else "$ROOT/venv/bin/pip" install --quiet "${tools[@]}"; fi
  if [ -d "$ROOT/ws.new" ]; then
    rm -f "$ROOT"/.installed-*
    if [ -n "$old" ] && [ -n "$(changed "$ROOT/ws")" ]; then
      # Something in it was changed or added by hand: moved aside, never deleted.
      kept="$ROOT/ws-before-$VERSION-$$"
      mv "$ROOT/ws" "$kept"
      echo "The Zephyr that was here had changes of its own, so it was kept: $kept"
    fi
    rm -rf "$ROOT/ws"
    # The compilers of the releases before 4.4, which this one does not take.
    [ -z "$old" ] || rm -rf "$ROOT/zephyr-sdk-0.17.0"
    mv "$ROOT/ws.new" "$ROOT/ws"
  fi
  [ -f "$ROOT/ws/.west/config" ] || (cd "$ROOT/ws" && "$ROOT/venv/bin/west" init -l zephyr >/dev/null)
  # Two small tools some images are finished with, which Zephyr lists only for its own developers: lpc_checksum (NXP's
  # LPC11U6x) and imgtool (Infineon's PSOC Edge, and any image signed for the MCUboot bootloader).
  [ -n "$locked" ] || "$ROOT/venv/bin/pip" install --quiet -r "$ROOT/ws/zephyr/scripts/requirements-base.txt" "lpc-checksum==$LPC_CHECKSUM_VERSION" "imgtool==$IMGTOOL_VERSION"
  touch "$DONE"
fi
if [ "${#modules[@]}" -gt 0 ]; then
  echo "Fetching Zephyr modules: ${modules[*]}"
  (cd "$ROOT/ws" && "$ROOT/venv/bin/west" update "${modules[@]}" --narrow -o=--depth=1)
  # A chip maker's module may need Python packages of its own (Espressif's image tool): it names a file that lists
  # them. Zephyr's own list is left out: it is for Zephyr's developers, and what a build needs of it is installed above.
  reqs=()
  while IFS= read -r line; do
    case "$line" in "-r "*/zephyr/scripts/requirements.txt) ;; "-r "*) reqs+=(-r "${line#-r }") ;; esac
  done < <(cd "$ROOT/ws" && "$ROOT/venv/bin/west" packages pip 2>/dev/null || true)
  [ "${#reqs[@]}" -eq 0 ] || "$ROOT/venv/bin/pip" install --quiet "${reqs[@]}"
fi
if [ -n "$blobs" ]; then
  # What a chip maker gives only compiled, without its source (a radio's firmware), under a licence of its choosing.
  # Deployable asks the person first unless that is an open one; run by hand, this is the yes. Each file is held to the
  # checksum in Zephyr's own list.
  echo "Fetching what $blobs gives only compiled…"
  only="${only//./\\.}"
  (cd "$ROOT/ws" && "$ROOT/venv/bin/west" blobs fetch "$blobs" --auto-accept ${only:+--allow-regex "^$only\$"})
fi
if [ -n "$sdk" ]; then
  # The compilers are files of the Zephyr SDK's release, fetched by name. West asks GitHub's API for a list of releases
  # first, which is refused where many computers share one address and on networks that allow downloads only.
  sdk_version="$(tr -d '[:space:]' < "$ROOT/ws/zephyr/SDK_VERSION")"
  # The SHA-256 of that release's own list of checksums: this one line pins every file in the release.
  case "$sdk_version" in
    1.0.1) sums=ea547002a221dc5eceec908feab1c04977bb95589e22b6bfc6d6661c0cf7456a ;;
    0.17.0) sums=01239ece6cd1dcf4f8dae7ae49b0858efb1cca497d750e0367b6e2572605a461 ;;
    *) sums="${ZEPHYR_SDK_SUMS:-}" ;;
  esac
  [ -n "$sums" ] || { echo "Zephyr SDK $sdk_version is not one this installer knows. To install it, set ZEPHYR_SDK_SUMS to the SHA-256 of that release's sha256.sum file."; exit 1; }
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) host=linux-x86_64 ;;
    Linux-aarch64 | Linux-arm64) host=linux-aarch64 ;;
    Darwin-x86_64) host=macos-x86_64 ;;
    Darwin-arm64) host=macos-aarch64 ;;
    *) echo "The Zephyr SDK has no compiler for this kind of computer ($(uname -s) $(uname -m))."; exit 1 ;;
  esac
  dir="$ROOT/zephyr-sdk-$sdk_version"
  # From release 1.0 the GNU compilers are in a folder of their own, and their files are named for it.
  case "$sdk_version" in 0.*) gnu="" ;; *) gnu="gnu" ;; esac
  if [ -f "$dir/.installed-$sdk" ] || { [ -n "$live" ] && [ -f "$dir/.live-$sdk" ]; }; then
    echo "The $sdk compiler is already installed."
  else
    echo "Installing the compiler for $([ -n "$live" ] && echo "the live board" || echo "real boards"): $sdk from the Zephyr SDK $sdk_version (first time only, about 100 to 200 MB)…"
    from="https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v$sdk_version"
    rm -rf "$ROOT/sdk.tmp"; mkdir -p "$ROOT/sdk.tmp/new"
    fetch "$from/sha256.sum" "$ROOT/sdk.tmp/sha256.sum"
    check "$ROOT/sdk.tmp/sha256.sum" "$sums" "sha256.sum"
    # get <file of the release>: fetched, checked and unpacked into sdk.tmp/new. Python unpacks where there is no xz.
    get() {
      local sum
      sum="$(awk -v f="$1" '$2 == f { print $1 }' "$ROOT/sdk.tmp/sha256.sum")"
      [ -n "$sum" ] || { echo "The Zephyr SDK $sdk_version has no $1: no such compiler for this kind of computer ($host)."; return 1; }
      fetch "$from/$1" "$ROOT/sdk.tmp/download"
      check "$ROOT/sdk.tmp/download" "$sum" "$1"
      if command -v xz >/dev/null; then tar -xJf "$ROOT/sdk.tmp/download" -C "$ROOT/sdk.tmp/new"
      else "$ROOT/venv/bin/python" -I -c 'import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter="tar")' "$ROOT/sdk.tmp/download" "$ROOT/sdk.tmp/new"; fi
    }
    # Unpacked beside and then moved into place: a half-unpacked copy is never where Deployable looks.
    if [ ! -f "$dir/sdk_version" ]; then
      get "zephyr-sdk-${sdk_version}_${host}_minimal.tar.xz"
      rm -rf "$ROOT/zephyr-sdk-$sdk_version"
      mv "$ROOT/sdk.tmp/new/zephyr-sdk-$sdk_version" "$dir"
    fi
    get "toolchain_${gnu:+gnu_}${host}_$sdk.tar.xz"
    # The live board has one kind of processor: the libraries for every other (nine tenths of a gigabyte) are left out,
    # and the compiler is marked as the live board's, so that a real board of this architecture still gets the whole.
    if [ -n "$live" ]; then
      find "$ROOT/sdk.tmp/new/$sdk" -depth -type d -name 'rv*' -not -path '*/rv32imafc_zicsr_zifencei*' -exec rm -rf {} +
      rm -f "$ROOT/sdk.tmp/new/$sdk"/bin/*-gdb* "$ROOT/sdk.tmp/new/$sdk"/bin/*-lto-dump
    fi
    rm -f "$dir/.live-$sdk"
    rm -rf "$ROOT/zephyr-sdk-$sdk_version/${gnu:-.}/$sdk"
    mkdir -p "$dir/${gnu:-.}"
    mv "$ROOT/sdk.tmp/new/$sdk" "$dir/${gnu:-.}/$sdk"
    rm -rf "$ROOT/sdk.tmp"
    touch "$dir/.$([ -n "$live" ] && echo live || echo installed)-$sdk"
  fi
fi
echo "Zephyr $VERSION is ready in $ROOT."
