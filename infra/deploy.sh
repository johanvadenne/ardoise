#!/usr/bin/env bash
# Runs ON THE VPS, inside the directory holding docker-compose.yml and .env.
# No build happens here — only the pre-built image from the registry is pulled.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

docker compose pull api web
docker compose up -d
docker image prune -f
