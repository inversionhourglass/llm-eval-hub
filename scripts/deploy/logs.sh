#!/usr/bin/env bash
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

SERVICE="${1:-app}"
shift || true
compose logs -f --tail="${TAIL:-100}" "$SERVICE" "$@"
