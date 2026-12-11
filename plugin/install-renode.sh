#!/usr/bin/env bash
# Installs the Renode emulator for Deployable into ~/.deployable/renode (about 85 MB). Needs no administrator
# rights. Deployable runs this by itself the first time a register trace is wanted. Linux on x86-64 only.
set -euo pipefail
ROOT="${DEPLOYABLE_RENODE_DIR:-$HOME/.deployable/renode}"
VERSION="1.15.3"
SUM="1d313e2bca5d066b4b084c581c933b26a665be45e71b18145c1570490a0e439d"
[ -x "$ROOT/renode" ] && { echo "Renode is ready in $ROOT."; exit 0; }
[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || { echo "The register trace needs Linux on x86-64 (or Renode installed by hand and on the PATH)."; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
echo "Installing Renode $VERSION (first time only)…"
curl -fsSL "https://github.com/renode/renode/releases/download/v$VERSION/renode-$VERSION.linux-portable.tar.gz" -o "$tmp/renode.tgz"
echo "$SUM  $tmp/renode.tgz" | sha256sum -c - >/dev/null
rm -rf "$ROOT"; mkdir -p "$ROOT"
tar -xzf "$tmp/renode.tgz" -C "$ROOT" --strip-components=1
echo "Renode $VERSION is ready in $ROOT."
