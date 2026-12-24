#!/usr/bin/env bash
# Installs Zephyr for Deployable into ~/.deployable/zephyr (or $DEPLOYABLE_ZEPHYR_DIR). Needs no administrator rights.
#   install-zephyr.sh               Zephyr itself: enough for simulated runs (about 500 MB).
#   install-zephyr.sh hal_stm32 …   Also the named Zephyr modules, which real boards need.
#   install-zephyr.sh --sdk arm     Also the compiler real boards with that kind of processor are built with: the
#                                   Zephyr SDK with only that toolchain (about 100 to 200 MB). Takes arm, arm64,
#                                   riscv, x86, arc, or a Zephyr SDK toolchain name such as arm-zephyr-eabi.
# Safe to run again: what is already there is left alone, and an install that was cut short is finished. The last
# step writes a mark that the install is complete; Deployable trusts nothing before it. Deployable runs this by
# itself when it is needed.
set -euo pipefail
ROOT="${DEPLOYABLE_ZEPHYR_DIR:-$HOME/.deployable/zephyr}"
case "$ROOT" in /*) ;; *) ROOT="$PWD/$ROOT" ;; esac
VERSION="${ZEPHYR_VERSION:-v4.1.0}"
# The commit the release's tag names. What is cloned is checked against it, so that a tag moved to other code is not
# installed as if it were the release. Another release (ZEPHYR_VERSION) needs its own commit in ZEPHYR_COMMIT.
case "$VERSION" in
  v4.1.0) COMMIT="${ZEPHYR_COMMIT:-7823374e872145b5bd018bfe447839eb36042611}" ;;
  *) COMMIT="${ZEPHYR_COMMIT:-}" ;;
esac
# The version of west this was tested with: the newest one is not taken unseen.
WEST_VERSION="1.5.0"
DONE="$ROOT/.installed-$VERSION"
sdk=""; modules=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --sdk) sdk="${2:-}"; shift 2 || { echo "--sdk needs a processor kind, such as --sdk arm"; exit 2; } ;;
    --sdk=*) sdk="${1#--sdk=}"; shift ;;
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
command -v python3 >/dev/null || need python3 python3-venv
command -v git >/dev/null || need git git
command -v cmake >/dev/null || need cmake cmake
command -v ninja >/dev/null || need ninja ninja-build
command -v gcc >/dev/null || command -v cc >/dev/null || need gcc gcc
# Debian and Ubuntu ship python3 without what makes a virtual environment.
if command -v python3 >/dev/null && ! python3 -I -c 'import ensurepip, venv' 2>/dev/null; then need python3-venv python3-venv; fi
if [ "${#missing[@]}" -gt 0 ]; then
  names="$(printf '%s, ' "${missing[@]}")"
  how=""
  ! command -v apt-get >/dev/null || how=" The command: sudo apt-get install -y ${packages[*]}"
  echo "Missing: ${names%, }. Install it and run this again.$how"
  exit 1
fi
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
waiting=""
until mkdir "$LOCK" 2>/dev/null; do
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
echo "$me" > "$LOCK/owner"
trap '[ "$(cat "$LOCK/owner" 2>/dev/null || true)" != "$me" ] || rm -rf "$LOCK"' EXIT
if [ ! -f "$DONE" ]; then
  echo "Installing Zephyr $VERSION (first time only)…"
  # Each step is skipped when it is already done, so an install that was cut short goes on from where it stopped.
  [ -n "$COMMIT" ] || { echo "Zephyr $VERSION is not the release this installer knows (v4.1.0). To install it, also set ZEPHYR_COMMIT to the commit its tag names, so that what is downloaded can be checked."; exit 1; }
  # -I: python takes no modules from the current folder or the environment.
  [ -x "$ROOT/venv/bin/pip" ] || { rm -rf "$ROOT/venv"; python3 -I -m venv "$ROOT/venv"; }
  "$ROOT/venv/bin/pip" install --quiet "west==$WEST_VERSION"
  if [ ! -f "$ROOT/ws/zephyr/west.yml" ]; then
    # Cloned beside and then moved into place: a clone cut short is never taken for a whole one.
    rm -rf "$ROOT/ws" "$ROOT/ws.tmp"
    git clone --quiet --depth 1 --branch "$VERSION" https://github.com/zephyrproject-rtos/zephyr "$ROOT/ws.tmp/zephyr"
    got="$(git -C "$ROOT/ws.tmp/zephyr" rev-parse HEAD)"
    if [ "$got" != "$COMMIT" ]; then
      rm -rf "$ROOT/ws.tmp"
      echo "The Zephyr that was downloaded is not release $VERSION as this installer knows it (commit $got, expected $COMMIT). Nothing was installed."
      exit 1
    fi
    mv "$ROOT/ws.tmp" "$ROOT/ws"
  fi
  [ -f "$ROOT/ws/.west/config" ] || (cd "$ROOT/ws" && "$ROOT/venv/bin/west" init -l zephyr >/dev/null)
  "$ROOT/venv/bin/pip" install --quiet -r "$ROOT/ws/zephyr/scripts/requirements-base.txt"
  touch "$DONE"
fi
if [ "${#modules[@]}" -gt 0 ]; then
  echo "Fetching Zephyr modules: ${modules[*]}"
  (cd "$ROOT/ws" && "$ROOT/venv/bin/west" update "${modules[@]}" --narrow -o=--depth=1)
fi
if [ -n "$sdk" ]; then
  if [ -f "$ROOT/.installed-sdk-$sdk" ]; then
    echo "The $sdk compiler is already installed."
  else
    echo "Installing the compiler for real boards: $sdk from the Zephyr SDK (first time only, about 100 to 200 MB)…"
    # A toolchain folder left by an install that was cut short would be taken as whole: it goes first.
    rm -rf "$ROOT"/zephyr-sdk-*/"$sdk"
    # Only the one toolchain and no host tools: the rest of the SDK is for boards and tools Deployable does not use here.
    (cd "$ROOT/ws" && "$ROOT/venv/bin/west" sdk install --no-hosttools --toolchains "$sdk" --install-base "$ROOT")
    touch "$ROOT/.installed-sdk-$sdk"
  fi
fi
echo "Zephyr $VERSION is ready in $ROOT."
