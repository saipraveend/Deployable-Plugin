#!/usr/bin/env bash
# Installs the Renode emulator for Deployable into ~/.deployable/renode (or $DEPLOYABLE_RENODE_DIR; about 85 MB).
# Needs no administrator rights. Deployable runs this by itself the first time a register trace is wanted. Linux on
# x86-64 only. The last step writes a mark that the install is complete; Deployable trusts nothing before it.
set -euo pipefail
ROOT="${DEPLOYABLE_RENODE_DIR:-$HOME/.deployable/renode}"
case "$ROOT" in /*) ;; *) ROOT="$PWD/$ROOT" ;; esac
VERSION="1.15.3"
SUM="1d313e2bca5d066b4b084c581c933b26a665be45e71b18145c1570490a0e439d"
[ -f "$ROOT/.installed" ] && { echo "Renode is ready in $ROOT."; exit 0; }
# A copy installed before the mark existed is kept when it starts.
if [ -x "$ROOT/renode" ] && "$ROOT/renode" --version >/dev/null 2>&1; then echo "$VERSION" > "$ROOT/.installed"; echo "Renode is ready in $ROOT."; exit 0; fi
[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || { echo "The register trace needs Linux on x86-64 (or Renode installed by hand and on the PATH)."; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp" "$ROOT.tmp"' EXIT
# From here on in a folder of its own, not the one this was started in.
cd "$tmp"
echo "Installing Renode $VERSION (first time only)…"
curl -fsSL "https://github.com/renode/renode/releases/download/v$VERSION/renode-$VERSION.linux-portable.tar.gz" -o "$tmp/renode.tgz"
echo "$SUM  $tmp/renode.tgz" | sha256sum -c - >/dev/null
# Unpacked beside and then moved into place: a half-unpacked copy is never where Deployable looks.
rm -rf "$ROOT.tmp"; mkdir -p "$ROOT.tmp"
tar -xzf "$tmp/renode.tgz" -C "$ROOT.tmp" --strip-components=1
echo "$VERSION" > "$ROOT.tmp/.installed"
rm -rf "$ROOT"; mkdir -p "$(dirname "$ROOT")"; mv "$ROOT.tmp" "$ROOT"
echo "Renode $VERSION is ready in $ROOT."
