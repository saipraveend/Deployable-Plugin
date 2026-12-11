#!/usr/bin/env bash
# Installs Zephyr for Deployable into ~/.deployable/zephyr. Needs no administrator rights.
#   install-zephyr.sh               Zephyr itself: enough for simulated runs (about 500 MB).
#   install-zephyr.sh hal_stm32 …   Also the named Zephyr modules, which real boards need.
# Safe to run again: what is already there is left alone. Deployable runs this by itself when it is needed.
set -euo pipefail
ROOT="${DEPLOYABLE_ZEPHYR_DIR:-$HOME/.deployable/zephyr}"
VERSION="${ZEPHYR_VERSION:-v4.1.0}"
for tool in python3 git cmake ninja; do command -v "$tool" >/dev/null || { echo "Missing: $tool. Install it and run this again."; exit 1; }; done
if [ ! -f "$ROOT/ws/zephyr/west.yml" ]; then
  echo "Installing Zephyr $VERSION (first time only)…"
  rm -rf "$ROOT/ws" "$ROOT/venv"
  mkdir -p "$ROOT"
  python3 -m venv "$ROOT/venv"
  "$ROOT/venv/bin/pip" install --quiet west
  git clone --quiet --depth 1 --branch "$VERSION" https://github.com/zephyrproject-rtos/zephyr "$ROOT/ws/zephyr"
  (cd "$ROOT/ws" && "$ROOT/venv/bin/west" init -l zephyr >/dev/null)
  "$ROOT/venv/bin/pip" install --quiet -r "$ROOT/ws/zephyr/scripts/requirements-base.txt"
fi
if [ "$#" -gt 0 ]; then
  echo "Fetching Zephyr modules: $*"
  (cd "$ROOT/ws" && "$ROOT/venv/bin/west" update "$@" --narrow -o=--depth=1)
fi
echo "Zephyr $VERSION is ready in $ROOT."
