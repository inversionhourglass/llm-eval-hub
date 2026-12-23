#!/usr/bin/env bash
# Shared helper library for start/stop/restart/update/status/logs scripts.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$DEPLOY_DIR/../.." && pwd)"
cd "$ROOT_DIR"

if [ ! -f .env ]; then
  echo "Error: $ROOT_DIR/.env not found. Run: cp .env.example .env" >&2
  exit 1
fi

if [ -z "${DEPLOY_PROFILE:-}" ]; then
  DEPLOY_PROFILE="$(grep -E '^DEPLOY_PROFILE=' .env | tail -n1 | cut -d= -f2- | tr -d '[:space:]' || true)"
fi
DEPLOY_PROFILE="${DEPLOY_PROFILE:-prod}"

case "$DEPLOY_PROFILE" in
  lan) COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.lan.yml) ;;
  prod) COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.prod.yml) ;;
  *)
    echo "Error: invalid DEPLOY_PROFILE '$DEPLOY_PROFILE' (expected 'lan' or 'prod')" >&2
    exit 1
    ;;
esac

compose() {
  docker compose "${COMPOSE_FILES[@]}" "$@"
}

current_image() {
  grep -E '^SERVER_IMAGE=' .env | tail -n1 | cut -d= -f2- | tr -d '[:space:]' || true
}

resolve_image() {
  local arg="${1#:}"
  if [[ "$arg" == */* ]]; then
    echo "$arg"
    return
  fi
  local repo
  repo="$(current_image)"
  repo="${repo:-ghcr.io/inversionhourglass/llm-eval-hub:latest}"
  repo="${repo%:*}"
  echo "${repo}:${arg}"
}

persist_image() {
  local image="$1"
  if grep -qE '^SERVER_IMAGE=' .env; then
    sed -i.bak "s|^SERVER_IMAGE=.*|SERVER_IMAGE=${image}|" .env && rm -f .env.bak
  else
    printf '\nSERVER_IMAGE=%s\n' "$image" >> .env
  fi
}

apply_image_arg() {
  [ "$#" -ge 1 ] || return 0
  local new
  new="$(resolve_image "$1")"
  persist_image "$new"
  echo "[deploy] Persisted SERVER_IMAGE=$new in .env"
}

health_url() {
  local u
  u="$(grep -E '^HEALTH_URL=' .env | tail -n1 | cut -d= -f2- | tr -d '[:space:]' || true)"
  echo "${u:-http://127.0.0.1:3100/api/health}"
}

echo "[deploy] profile=$DEPLOY_PROFILE image=$(current_image)"
