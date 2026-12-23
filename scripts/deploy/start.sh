#!/usr/bin/env bash
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

apply_image_arg "$@"

compose pull
compose up -d
echo
compose ps
echo
echo "[deploy] Waiting for health check ..."
HEALTH="$(health_url)"
for _ in $(seq 1 15); do
  if curl -fsS "$HEALTH" >/dev/null 2>&1; then
    echo "[deploy] Healthy: $(curl -fsS "$HEALTH")"
    exit 0
  fi
  sleep 2
done
echo "[deploy] Warning: health check failed within 30s. Run: ./scripts/deploy/logs.sh app" >&2
exit 1
