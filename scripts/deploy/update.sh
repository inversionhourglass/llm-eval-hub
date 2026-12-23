#!/usr/bin/env bash
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
# Update app container to configured or specified image tag and verify health.
# Examples:
#   ./scripts/deploy/update.sh              # pull current SERVER_IMAGE
#   ./scripts/deploy/update.sh 0.2.0        # pin release tag and persist to .env
#   ./scripts/deploy/update.sh prerelease   # pull latest prerelease tag image
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

apply_image_arg "$@"

echo "[deploy] Pulling app image: $(current_image)"
compose pull app
echo "[deploy] Recreating app container ..."
compose up -d app
echo
compose ps
echo
HEALTH="$(health_url)"
for _ in $(seq 1 15); do
  if curl -fsS "$HEALTH" >/dev/null 2>&1; then
    echo "[deploy] Update healthy: $(curl -fsS "$HEALTH")"
    exit 0
  fi
  sleep 2
done
echo "[deploy] Warning: health check failed within 30s. Roll back with: ./scripts/deploy/update.sh <prev-tag>" >&2
exit 1
