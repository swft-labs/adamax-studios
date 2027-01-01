#!/bin/sh
# Runs the tracking end-to-end suite locally. Usage: sh tests/tracking/run.sh
set -e
cd "$(dirname "$0")"
[ -d node_modules/playwright ] || npm i --no-save --prefix . playwright@1 >/dev/null
node devserver.mjs > /tmp/adx-devserver.log 2>&1 & DEV=$!
node tls-standin.mjs > /tmp/adx-tls.log 2>&1 & TLS=$!
trap 'kill $DEV $TLS 2>/dev/null' EXIT
sleep 1.5
NODE_TLS_REJECT_UNAUTHORIZED=0 node e2e.mjs
