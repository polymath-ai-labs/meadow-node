#!/usr/bin/env bash
# Packs the SDK and installs the tarball into two throwaway projects, one
# ES module and one CommonJS. Each loads the package, runs one call against
# a fake fetch (no network to Meadow), and type checks a consumer file with
# skipLibCheck off. It also checks that every source map in the tarball
# holds its sources.
#
#   scripts/smoke-package.sh [TYPESCRIPT_VERSION]
#
# TYPESCRIPT_VERSION defaults to the version in package-lock.json. npm needs
# the registry to install typescript and @types/node into the projects.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TS_VERSION="${1:-$(node -p 'require(process.argv[1]).packages["node_modules/typescript"].version' "$ROOT/package-lock.json")}"
TYPES_NODE="$(node -p 'require(process.argv[1]).packages["node_modules/@types/node"].version' "$ROOT/package-lock.json")"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/meadow-node-smoke.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

(cd "$ROOT" && npm pack --silent --pack-destination "$WORK" >/dev/null)
TARBALL="$(ls "$WORK"/meadow-node-*.tgz)"
mkdir "$WORK/unpacked"
tar -xzf "$TARBALL" -C "$WORK/unpacked"
node - "$WORK/unpacked/package" <<'JS'
const { readdirSync, readFileSync, statSync } = require("node:fs");
const { join } = require("node:path");
const root = process.argv[2];
const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
const maps = walk(join(root, "dist")).filter((f) => f.endsWith(".map"));
if (maps.length === 0) throw new Error("no source maps in the tarball");
for (const file of maps) {
  const map = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(map.sourcesContent) || map.sourcesContent.length !== map.sources.length || map.sourcesContent.some((s) => typeof s !== "string")) {
    throw new Error(`${file} has sources without sourcesContent`);
  }
}
for (const need of ["dist/esm/index.js", "dist/esm/index.d.ts", "dist/cjs/index.js", "dist/cjs/index.d.ts", "dist/cjs/package.json", "LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  statSync(join(root, need));
}
console.log(`tarball: ${maps.length} source maps hold their sources`);
JS

CONSUMER_TS='import Meadow, { type WithRequestID, type Key, APIStatusError } from "meadow-node";
const fetch = async (req: Request): Promise<Response> =>
  new Response(JSON.stringify({ id: "key_0000000000000000000000k1", user_agent: req.headers.get("user-agent") }), {
    status: 200,
    headers: { "content-type": "application/json", "x-request-id": "req_0000000000000000000000r1" },
  });
export async function main(): Promise<string> {
  const client = new Meadow({ apiKey: "mdw_test_0000000000000000", fetch });
  const key: WithRequestID<Key> = await client.keys.current();
  const id: string | null = key._request_id;
  void APIStatusError;
  return `${id}`;
}
'

make_project() {
  local dir=$1 type=$2 module=$3
  mkdir -p "$dir"
  printf '{ "name": "consumer-%s", "private": true, "type": "%s" }\n' "$type" "$type" > "$dir/package.json"
  (cd "$dir" && npm install --silent --no-audit --no-fund "$TARBALL" "typescript@$TS_VERSION" "@types/node@$TYPES_NODE" >/dev/null)
  printf '{ "compilerOptions": { "module": "%s", "moduleResolution": "%s", "target": "ES2022", "strict": true, "skipLibCheck": false, "noEmit": true, "types": ["node"] }, "include": ["consumer.ts"] }\n' "$module" "$module" > "$dir/tsconfig.json"
  printf '%s' "$CONSUMER_TS" > "$dir/consumer.ts"
  (cd "$dir" && npx --no-install tsc -p tsconfig.json)
}

# ES module project: import, NodeNext types.
make_project "$WORK/esm" module NodeNext
cat > "$WORK/esm/run.mjs" <<'JS'
import Meadow, { Meadow as Named } from "meadow-node";
// import.meta.resolve needs Node 20.6, so compare with the ESM build itself.
const esm = await import("./node_modules/meadow-node/dist/esm/index.js");
if (Meadow !== esm.Meadow) throw new Error("import did not load dist/esm");
const where = "node_modules/meadow-node/dist/esm/index.js";
if (Meadow !== Named) throw new Error("the default export is not Meadow");
const fetch = async (req) => new Response(JSON.stringify({ ua: req.headers.get("user-agent") }), { status: 200, headers: { "content-type": "application/json", "x-request-id": "req_0000000000000000000000r1" } });
const key = await new Meadow({ apiKey: "mdw_test_0000000000000000", fetch }).keys.current();
if (key._request_id !== "req_0000000000000000000000r1") throw new Error("no request id");
console.log(`esm: import ok from ${where}; user agent ${key.ua}`);
JS
(cd "$WORK/esm" && node run.mjs)

# CommonJS project: require, Node16 types (the project is CommonJS).
make_project "$WORK/cjs" commonjs Node16
cat > "$WORK/cjs/run.cjs" <<'JS'
const where = require.resolve("meadow-node");
if (!where.includes("/dist/cjs/")) throw new Error(`require resolved to ${where}`);
const { Meadow } = require("meadow-node");
const fetch = async (req) => new Response(JSON.stringify({ ua: req.headers.get("user-agent") }), { status: 200, headers: { "content-type": "application/json", "x-request-id": "req_0000000000000000000000r1" } });
new Meadow({ apiKey: "mdw_test_0000000000000000", fetch }).keys.current().then((key) => {
  if (key._request_id !== "req_0000000000000000000000r1") throw new Error("no request id");
  console.log(`cjs: require ok from ${where.slice(where.indexOf("node_modules"))}; user agent ${key.ua}`);
});
JS
(cd "$WORK/cjs" && node run.cjs)
echo "smoke-package: ok on node $(node --version) with typescript $TS_VERSION"
