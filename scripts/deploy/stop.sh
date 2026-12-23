#!/usr/bin/env bash
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
# Never pass --volumes / -v: persistent /data directory must be preserved.
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

compose down
echo "[deploy] Stopped. Data directory is preserved."
