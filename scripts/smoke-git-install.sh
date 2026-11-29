#!/usr/bin/env bash
# Installs this checkout the way `npm install github:...` does, from a git
# URL, into a clean project, and checks the result loads. npm clones the
# commit, installs the dev dependencies, runs the prepare script (the build)
# and packs it. Uses a throwaway npm cache. It commits nothing: it clones
# HEAD into a temporary bare repository.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/meadow-node-git.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
git clone --quiet --bare "$ROOT" "$WORK/repo.git"
mkdir "$WORK/app"
cd "$WORK/app"
printf '{ "name": "consumer", "private": true }\n' > package.json
npm install --silent --no-audit --no-fund --cache "$WORK/cache" "git+file://$WORK/repo.git#$(git -C "$ROOT" rev-parse HEAD)" >/dev/null
test -f node_modules/meadow-node/dist/esm/index.js
test -f node_modules/meadow-node/dist/cjs/index.js
node -e 'const { Meadow, VERSION } = require("meadow-node"); if (typeof Meadow !== "function") throw new Error("no Meadow"); console.log("git install: require ok, version " + VERSION)'
node --input-type=module -e 'import Meadow from "meadow-node"; if (typeof Meadow !== "function") throw new Error("no Meadow"); console.log("git install: import ok")'
