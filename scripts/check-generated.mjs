#!/usr/bin/env node
// Fails when src/generated/schema.ts differs from a fresh generation from
// ./openapi.yaml with the pinned openapi-typescript, and prints how to fix it.
// It writes only to a temporary directory, so it never changes the tree.
//
//   node scripts/check-generated.mjs     (npm run check:generated)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const committed = join(root, "src", "generated", "schema.ts");
const dir = mkdtempSync(join(tmpdir(), "meadow-generated-"));
try {
  const fresh = join(dir, "schema.ts");
  const bin = join(root, "node_modules", "openapi-typescript", "bin", "cli.js");
  // The same arguments as `npm run generate` in package.json.
  execFileSync(process.execPath, [bin, join(root, "openapi.yaml"), "--output", fresh, "--default-non-nullable", "false"], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (!readFileSync(fresh).equals(readFileSync(committed))) {
    console.error("src/generated/schema.ts differs from a fresh generation from openapi.yaml. Run scripts/generate and commit the result.");
    process.exit(1);
  }
  const header = readFileSync(join(root, "openapi.yaml"), "utf8").slice(0, 2000);
  if (!/^# Source: the Meadow API spec at commit [0-9a-f]{7,40}\.$/m.test(header)) {
    console.error("openapi.yaml has no source commit line. Write it with scripts/update-spec PATH COMMIT.");
    process.exit(1);
  }
  console.log("generated code matches openapi.yaml");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
