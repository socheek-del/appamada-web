#!/bin/sh
set -eu
cd "$(dirname "$0")"
npm ci
npm run build
printf '%s\n' 'npm run dev'
