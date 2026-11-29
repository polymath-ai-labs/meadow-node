# Sourced by scripts/generate, scripts/test and scripts/contract. Runs a
# command with Node 20.4.0 or newer: the local one when it is new enough, else
# the node:22-slim image, pinned by digest, with only this directory mounted.
set -euo pipefail
SDK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_IMAGE="${NODE_IMAGE:-node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb}"

# run_node COMMAND [ENV_NAME...]: runs COMMAND in the SDK directory. Only the
# environment variables named after COMMAND reach a container.
run_node() {
  local cmd=$1
  shift
  local ok=0
  if command -v node >/dev/null 2>&1; then
    ok="$(node -p 'const [a, b] = process.versions.node.split(".").map(Number); a > 20 || (a === 20 && b >= 4) ? 1 : 0' 2>/dev/null || echo 0)"
  fi
  if [ "$ok" = 1 ] && command -v npm >/dev/null 2>&1; then
    (cd "$SDK_DIR" && bash -c "$cmd")
  elif command -v docker >/dev/null 2>&1; then
    local env_args=() name
    for name in "$@"; do
      if [ -n "${!name:-}" ]; then env_args+=(-e "$name"); fi
    done
    if [ -n "${RUN_NODE_NETWORK:-}" ]; then env_args+=(--network "$RUN_NODE_NETWORK"); fi
    docker run --rm --init --user "$(id -u):$(id -g)" \
      -e HOME=/tmp -e npm_config_cache=/sdk/.npm-cache -e npm_config_update_notifier=false \
      ${env_args[@]+"${env_args[@]}"} \
      -v "$SDK_DIR:/sdk" -w /sdk "$NODE_IMAGE" bash -c "$cmd"
  else
    echo "need Node 20.4.0 or newer, or docker" >&2
    return 2
  fi
}
