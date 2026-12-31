#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  web) (cd apps/web && node node_modules/vitest/vitest.mjs run --maxWorkers=2) ;;
  types) (cd apps/web && node_modules/.bin/tsc -b --force && node_modules/.bin/vite build) ;;
  node) node --test scripts/*.test.mjs packages/eeclass-extension/*.test.mjs ;;
  python) python -m compileall -q packages/anatomy-pipeline packages/win-worker
          (cd packages/win-worker && python -m unittest discover -s tests) ;;
  sync)
    d=$(mktemp -d)
    trap 'rm -rf "$d"' EXIT
    tar --exclude=bin --exclude=obj -C apps/windows-sync -cf - . | tar -C "$d" -xf -
    dotnet test "$d/MedAtlas.WindowsSync.Tests" --nologo ;;
  *) exit 2 ;;
esac
