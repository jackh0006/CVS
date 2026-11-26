#!/usr/bin/env bash
set -euo pipefail

# Resolve the directory containing this script, even when invoked from another cwd.
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

if [[ ! -f "$here/scripts/install.mjs" ]]; then
  echo "CV: cannot find scripts/install.mjs next to install.sh" >&2
  echo "Run this script from a complete checkout of https://github.com/jackh0006/CV" >&2
  exit 1
fi

exec node "$here/scripts/install.mjs" "$@"
