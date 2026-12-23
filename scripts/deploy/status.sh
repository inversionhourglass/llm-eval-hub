#!/usr/bin/env bash
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

compose ps
echo
HEALTH="$(health_url)"
if curl -fsS "$HEALTH" >/dev/null 2>&1; then
  echo "[deploy] Health OK: $(curl -fsS "$HEALTH")"
else
  echo "[deploy] Health unreachable at $HEALTH" >&2
  exit 1
fi
