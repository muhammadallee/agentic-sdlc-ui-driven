#!/usr/bin/env sh
# Runs the engine tests, typecheck, lint and the S5 launcher checks inside a Linux container.
# Needs a working Docker daemon. From the repository root:  sh agentic-sdlc/spikes/s5-platform/run-linux.sh
set -eu
repo="$(cd "$(dirname "$0")/../../.." && pwd)"
out="$repo/agentic-sdlc/docs/m0/evidence/s5-platform-linux.txt"
MSYS_NO_PATHCONV=1 docker run --rm -v "$repo:/src:ro" node:22.23.3-bookworm sh -euc '
  mkdir /work && cd /src && git -c safe.directory=/src ls-files -z agentic-sdlc .gitattributes | xargs -0 tar -c | tar -x -C /work
  cd /work && git init -q . && cd agentic-sdlc
  npm i -g pnpm@12.14.0 >/dev/null
  pnpm install --frozen-lockfile
  pnpm lint && pnpm typecheck && pnpm test && pnpm schemas:check
  node scripts/launch.mjs --check
  sh scripts/mission-control.sh --check
  echo LINUX_OK
' 2>&1 | tee "$out"
grep -q LINUX_OK "$out"
