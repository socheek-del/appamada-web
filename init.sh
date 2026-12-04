#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
pwd
npm ci
npm run build
printf "%s\n" "Start with npm run dev"
if [[ "${RUN_START_COMMAND:-0}" == 1 ]]; then
  npm run dev
fi
