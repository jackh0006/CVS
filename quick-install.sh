#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# One-command install/update for CVS.
#
#   bash quick-install.sh
#
# Clones (or updates) the repository into ./CVS and runs the installer with
# --quick: non-interactive, updates an existing installation, never writes the
# password to disk. Requires git, Node.js 20+, and a Cloudflare login:
#
#   npx wrangler@4.70.0 login
#   # or: export CLOUDFLARE_API_TOKEN=...
#
# Environment:
#   CVS_DIR   target directory (default: ./CVS)
#   CVS_REPO  git remote (default: the public repository)
set -euo pipefail

dir="${CVS_DIR:-$PWD/CVS}"
repo="${CVS_REPO:-https://github.com/jackh0006/CVS.git}"

command -v git >/dev/null || { echo "git is required" >&2; exit 1; }
command -v node >/dev/null || { echo "Node.js 20+ is required" >&2; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' \
  || { echo "Node.js 20+ is required (found $(node -v))" >&2; exit 1; }

if [ -d "$dir/.git" ]; then
  echo "Updating $dir"
  git -C "$dir" pull --ff-only
else
  echo "Cloning into $dir"
  git clone --depth 1 "$repo" "$dir"
fi

cd "$dir"
exec bash install.sh --quick
