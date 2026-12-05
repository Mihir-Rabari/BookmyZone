#!/usr/bin/env bash
# Builds a real Redis from source when no redis-server package/container is available.
# Output: <repo>/../.bmz-tools/redis-7.2.5/src/redis-server (picked up by scripts/with-services.mjs),
# or set REDIS_SERVER_BIN to any redis-server binary.
set -euo pipefail
DEST="${1:-$(cd "$(dirname "$0")/../../.." && pwd)/.bmz-tools}"
mkdir -p "$DEST" && cd "$DEST"
[ -f redis.tgz ] || curl -fsSL -o redis.tgz https://download.redis.io/releases/redis-7.2.5.tar.gz
tar xzf redis.tgz && cd redis-7.2.5 && make -j"$(nproc)" MALLOC=libc
echo "built: $DEST/redis-7.2.5/src/redis-server"
