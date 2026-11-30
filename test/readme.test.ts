import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { quickstart } from "./live/quickstart.js";

/**
 * Every `ts` code block in README.md type checks against the SDK's source,
 * with the repository's tsconfig.json. A block may use these names without
 * defining them, as the README's prose does: `client`, `sandbox`,
 * `sandboxId` and `sessionToken`. A block that defines one of them shadows
 * the shared one.
 */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const README = readFileSync(join(ROOT, "README.md"), "utf8");
const SNIPPETS_DIR = join(ROOT, "dist-test", "readme-snippets");

const SHARED_NAMES = `import type { Meadow, Sandbox } from "meadow-node";
declare global {
  const client: Meadow;
  const sandbox: Sandbox;
  const sandboxId: string;
  const sessionToken: string;
}
export {};
`;

interface Snippet {
  /** The 1-based line of README.md where the code starts. */
  line: number;
  code: string;
}

function tsBlocks(markdown: string): Snippet[] {
  const blocks: Snippet[] = [];
  for (const match of markdown.matchAll(/^```ts\n([\s\S]*?)^```$/gm)) {
    const line = markdown.slice(0, match.index).split("\n").length + 1;
    blocks.push({ line, code: match[1]! });
  }
  return blocks;
}

/** Type checks each snippet as its own ES module. Returns one `README.md:LINE: message` per error. */
function typeErrors(snippets: Snippet[]): string[] {
  rmSync(SNIPPETS_DIR, { recursive: true, force: true });
  mkdirSync(SNIPPETS_DIR, { recursive: true });
  const shared = join(SNIPPETS_DIR, "shared-names.ts");
  writeFileSync(shared, SHARED_NAMES);
  const files = new Map<string, Snippet>();
  for (const snippet of snippets) {
    const file = join(SNIPPETS_DIR, `readme-line-${snippet.line}.ts`);
    writeFileSync(file, `${snippet.code}\nexport {};\n`);
    files.set(file, snippet);
  }
  const config = ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT);
  // The repository's own declaration files, such as src/undici-agent.d.ts, are roots as in any build.
  const declarations = parsed.fileNames.filter((name) => name.endsWith(".d.ts"));
  const program = ts.createProgram([shared, ...files.keys(), ...declarations], { ...parsed.options, noEmit: true });
  const errors: string[] = [];
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const snippet = diagnostic.file ? files.get(diagnostic.file.fileName) : undefined;
    if (snippet && diagnostic.file && diagnostic.start !== undefined) {
      const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
      errors.push(`README.md:${snippet.line + line}: ${text}`);
    } else {
      errors.push(`${diagnostic.file?.fileName ?? "(no file)"}: ${text}`);
    }
  }
  return errors;
}

describe("README", () => {
  it("every ts code block type checks", { timeout: 120_000 }, () => {
    const snippets = tsBlocks(README);
    assert.ok(snippets.length >= 8, `only ${snippets.length} ts blocks found`);
    assert.deepEqual(typeErrors(snippets), []);
  });

  it("reports a block that does not type check, with its README line", { timeout: 120_000 }, () => {
    const errors = typeErrors([{ line: 7, code: 'import Meadow from "meadow-node";\nawait new Meadow().sandboxes.nope();\n' }]);
    assert.equal(errors.length, 1);
    assert.match(errors[0]!, /^README\.md:8: Property 'nope' does not exist/);
  });

  it("has the quickstart the live contract test runs", () => {
    const code = quickstart(README);
    // The contract test swaps the sandbox name and the import, and expects both lines of output.
    for (const needed of ['"my-first-sandbox"', 'from "meadow-node"', "hello from the sandbox", "hello from my machine", "await using"]) {
      assert.ok(code.includes(needed), needed);
    }
  });
});
