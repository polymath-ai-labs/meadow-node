import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { Meadow } from "../../src/index.js";

/**
 * Runs the README quickstart against a live Meadow. Run it with
 * `scripts/contract` or `npm run contract`, never with `npm test`. It needs
 * MEADOW_CONTRACT_TEST=1 and MEADOW_API_KEY (and MEADOW_BASE_URL for a host
 * other than the hosted API), and a sandbox vendor key stored on that
 * account. It makes one sandbox named meadow-test-sdk-node. The quickstart
 * deletes it with `await using`; this test then deletes every sandbox of that
 * name that is still alive, so a failure between create and exec leaves none.
 */
const NAME = "meadow-test-sdk-node";

export function quickstart(readme: string): string {
  const section = readme.split(/^## Quickstart$/m)[1];
  if (section === undefined) throw new Error("README.md has no ## Quickstart section");
  const match = /```ts\n([\s\S]*?)```/.exec(section);
  if (match?.[1] === undefined) throw new Error("the Quickstart section has no ts code block");
  return match[1];
}

async function deleteLeftovers(): Promise<string[]> {
  const client = new Meadow();
  const deleted: string[] = [];
  for (const status of ["creating", "running"] as const) {
    for await (const sandbox of client.sandboxes.list({ status, limit: 50 })) {
      if (sandbox.name === NAME) {
        await sandbox.delete();
        deleted.push(sandbox.id);
      }
    }
  }
  return deleted;
}

const enabled = process.env["MEADOW_CONTRACT_TEST"] === "1" && Boolean(process.env["MEADOW_API_KEY"]);

(enabled ? describe : describe.skip)("contract: the README quickstart against a live Meadow", () => {
  it("runs to the end and deletes its sandbox", { timeout: 600_000 }, async () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const code = quickstart(readFileSync(join(root, "README.md"), "utf8"))
      .replace('"my-first-sandbox"', JSON.stringify(NAME))
      .replace('from "meadow-node"', `from ${JSON.stringify(pathToFileURL(join(root, "dist-test/src/index.js")).href)}`);
    assert.ok(code.includes(NAME));
    const js = ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ["esnext"] },
    }).outputText;
    const dir = mkdtempSync(join(tmpdir(), "meadow-node-contract-"));
    try {
      const file = join(dir, "quickstart.mjs");
      writeFileSync(file, js);
      const run = spawnSync(process.execPath, [file], { encoding: "utf8", env: process.env, timeout: 590_000 });
      process.stdout.write(run.stdout);
      process.stderr.write(run.stderr);
      assert.equal(run.status, 0);
      assert.match(run.stdout, /hello from the sandbox/);
      assert.match(run.stdout, /hello from my machine/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      const left = await deleteLeftovers();
      if (left.length > 0) console.error(`deleted leftover sandboxes: ${left.join(", ")}`);
    }
  });
});
