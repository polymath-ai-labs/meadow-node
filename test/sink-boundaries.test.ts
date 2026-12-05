import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Every sink of a kind goes through one helper. This test scans the SDK's own
 * source (not the generated code) and fails, naming file:line, on a raw
 * primitive outside the file that owns it.
 */

interface Rule {
  kind: string;
  what: string;
  pattern: RegExp;
  /** Files (relative to src/) where the primitive may appear, and why. */
  allowed: Record<string, string>;
}

/**
 * Error classes whose first argument is not message text. Every other error
 * class takes a string literal, so no value reaches a message unsanitized.
 */
export const NON_TEXT_FIRST_ARGUMENT: Record<string, string> = {
  APIConnectionError: "the raw failure, kept behind rawCause(); the message is fixed by kind",
  APITimeoutError: "the raw failure, kept behind rawCause(); the message is fixed",
  InvalidResponseError: "the raw parse error, kept behind rawCause(); the message is fixed",
  RequestBodyError: "the raw read failure, kept behind rawCause(); the message is fixed",
  ResponseTooLargeError: "the limit, a number",
  ExecStreamError: "the server's message, which the constructor sanitizes with the call's secrets",
  FileWatchError: "the server's message, which the constructor sanitizes with the call's secrets",
  ExecError: "the command's result; the message names only the exit code, and the output stays in fields that do not print",
};

const NON_TEXT = Object.keys(NON_TEXT_FIRST_ARGUMENT).join("|");

const RULES: Rule[] = [
  {
    kind: "body",
    what: "a body reader",
    pattern: /\.getReader\s*\(/g,
    allowed: { "body.ts": "the one bounded body reader" },
  },
  {
    kind: "body",
    what: "a whole-body read",
    pattern: /\.(?:text|json|arrayBuffer|blob|formData|bytes)\s*\(\s*\)/g,
    allowed: { "body.ts": "the one bounded body reader" },
  },
  {
    kind: "body",
    what: "a for await loop over a body",
    pattern: /for\s+await\s*\(\s*(?:const|let|var)\s+[^;]*?\s+of\s+(?:[\w$#]+\??\.)*body\s*\)/g,
    allowed: { "body.ts": "the one bounded body reader" },
  },
  {
    kind: "path",
    what: "percent-encoding",
    pattern: /\bencodeURIComponent\s*\(/g,
    allowed: { "ids.ts": "pathSegment checks the id, then encodes it once" },
  },
  {
    kind: "path",
    what: "a path built from a value without pathSegment",
    pattern: /`\/v1\/[^`]*?\$\{(?!\s*path(?:Segment|Id|Port)\s*\()|["'`]\/v1\/[^"'`\n]*["'`]\s*\+/g,
    allowed: {},
  },
  {
    kind: "display",
    what: "an inspect hook",
    pattern: /nodejs\.util\.inspect\.custom|Symbol\.for\s*\(/g,
    allowed: {
      "display.ts": "installView",
      "dispatcher.ts": "reads the runtime's global fetch dispatcher, Symbol.for(\"undici.globalDispatcher.1\"); no inspect hook",
    },
  },
  {
    kind: "display",
    what: "a toJSON definition",
    pattern: /(?:^|[^.\w])toJSON\s*(?:\(\s*\)\s*[:{]|:)|["']toJSON["']/gm,
    allowed: {
      "display.ts": "installView",
      "resources/sandboxes.ts": "Sandbox.toJSON returns the API object's fields, which the response boundary already protected",
    },
  },
  {
    kind: "display",
    what: "a logging call",
    pattern: /\bconsole\s*\.\s*\w+/g,
    allowed: {},
  },
  {
    kind: "error text",
    what: "an error message built from a template",
    pattern: /new\s+\w*Error\s*\(\s*`/g,
    allowed: { "errors.ts": "the error builders, which sanitize what they interpolate" },
  },
  {
    kind: "error text",
    what: "an error message that is not a string literal",
    pattern: new RegExp(`new\\s+(?!(?:${NON_TEXT})\\b)\\w*Error\\s*\\(\\s*(?![\\s)"'\`])`, "g"),
    allowed: { "errors.ts": "errorFor and redirectError build status errors from the parsed body, which the constructor sanitizes" },
  },
  {
    kind: "error text",
    what: "an error message joined with +",
    pattern: /new\s+\w*Error\s*\(\s*(?:"[^"\n]*"|'[^'\n]*')\s*\+/g,
    allowed: {},
  },
  {
    kind: "error text",
    what: "a plain Error",
    pattern: /new\s+Error\s*\(/g,
    allowed: {},
  },
  {
    kind: "error text",
    what: "JSON.stringify",
    pattern: /\bJSON\.stringify\s*\(/g,
    allowed: {
      "resources/sandboxes.ts": "the request body of a streamed command, built from the caller's own parameters",
      "errors.ts": "shownDetails: a status error's details as JSON, sanitized and cut before it reaches the text",
    },
  },
  {
    kind: "abort listener",
    what: "an abort listener",
    pattern: /\.addEventListener\s*\(\s*["']abort["']/g,
    allowed: {
      "core.ts": "send adds one listener per attempt and removes it when the call, or the streamed body, ends",
      "retry.ts": "sleep removes its listener when the wait ends",
      "body.ts": "requestBytes removes its listener when the request body is read or fails",
    },
  },
];

/** Source with comments blanked out, line breaks kept, so line numbers stay true. */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (_match, before: string) => before);
}

export function violations(files: Record<string, string>, rules: Rule[] = RULES): string[] {
  const out: string[] = [];
  for (const [file, source] of Object.entries(files)) {
    const code = stripComments(source);
    for (const rule of rules) {
      if (file in rule.allowed) continue;
      for (const match of code.matchAll(rule.pattern)) {
        const line = code.slice(0, match.index).split("\n").length;
        out.push(`src/${file}:${line}: ${rule.what} outside its helper (${rule.kind}: ${Object.keys(rule.allowed).join(", ") || "not allowed anywhere"})`);
      }
    }
  }
  return out;
}

/** Every `.ts` file under `root`, at any depth, except the generated code. Keys are paths relative to `root`. */
export function sourceFiles(root: string = fileURLToPath(new URL("../../src/", import.meta.url))): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "generated") walk(path);
      } else if (name.endsWith(".ts")) {
        files[relative(root, path).split("\\").join("/")] = readFileSync(path, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

describe("sinks go through their helpers", () => {
  it("the SDK source has no raw primitive outside its helper", () => {
    const files = sourceFiles();
    assert.ok(Object.keys(files).length > 10, "the scan found no source");
    const found = violations(files);
    assert.deepEqual(found, [], `raw primitives outside their helpers:\n${found.join("\n")}`);
  });

  it("every allowlisted file exists", () => {
    const files = sourceFiles();
    for (const rule of RULES) {
      for (const file of Object.keys(rule.allowed)) assert.ok(file in files, `${rule.what}: src/${file} does not exist`);
    }
  });

  it("flags each kind of raw primitive in a sample file", () => {
    const sample = [
      "const r = res.body.getReader();",
      "const t = await response.text();",
      "const p = encodeURIComponent(id);",
      "const hook = Symbol.for('x');",
      "class A { toJSON(): unknown { return {}; } }",
      "throw new MeadowError(`bad ${id}`);",
      "throw new Error('x');",
      "const s = JSON.stringify(value);",
      "signal.addEventListener('abort', f);",
    ].join("\n");
    const found = violations({ "resources/sample.ts": sample });
    assert.equal(found.length, 9, found.join("\n"));
    assert.match(found[0]!, /^src\/resources\/sample\.ts:1: /);
  });

  it("fails on each planted file, found at any depth", () => {
    // One file per case the guard once missed, each in a nested directory,
    // scanned by the same walk the source check uses.
    const plants: Record<string, { code: string; rule: string }> = {
      "a/value-message.ts": { code: "throw new MeadowError(raw);", rule: "an error message that is not a string literal" },
      "a/b/joined-message.ts": { code: 'throw new MeadowError("bad id " + raw);', rule: "an error message joined with +" },
      "a/b/c/logging.ts": { code: "console.error(err);", rule: "a logging call" },
      "d/templated-path.ts": { code: "const path = `/v1/sandboxes/${id}/files`;", rule: "a path built from a value without pathSegment" },
      "d/e/joined-path.ts": { code: 'const path = "/v1/sandboxes/" + id;', rule: "a path built from a value without pathSegment" },
      "f/g/h/i/body-loop.ts": { code: "for await (const chunk of response.body) use(chunk);", rule: "a for await loop over a body" },
      "generated/skipped.ts": { code: "console.log(x);", rule: "" },
      "clean/ok.ts": { code: "const path = `/v1/sandboxes/${pathSegment(id, \"sandboxId\")}/files`;\nthrow new MeadowError(\"a literal\");", rule: "" },
    };
    const root = mkdtempSync(join(tmpdir(), "meadow-sinks-"));
    try {
      for (const [file, plant] of Object.entries(plants)) {
        const path = join(root, file);
        mkdirSync(join(path, ".."), { recursive: true });
        writeFileSync(path, `${plant.code}\n`);
      }
      const files = sourceFiles(root);
      assert.ok(!("generated/skipped.ts" in files), "the walk skips generated code");
      const found = violations(files);
      for (const [file, plant] of Object.entries(plants)) {
        const hits = found.filter((line) => line.startsWith(`src/${file}:`));
        if (plant.rule === "") {
          assert.deepEqual(hits, [], `${file} should pass`);
        } else {
          assert.equal(hits.length, 1, `${file}: ${hits.join("\n")}`);
          assert.ok(hits[0]!.includes(`: ${plant.rule} outside its helper`), `${file} was caught by the wrong rule: ${hits[0]}`);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("allows only the listed constructors to take a value first", () => {
    const sample = [
      "throw new APIConnectionError(err, \"stream\");",
      "throw new InvalidResponseError(err);",
      "throw new ResponseTooLargeError(limit);",
      "throw new ExecStreamError(event.message, { secrets });",
      "throw new APIUserAbortError();",
      "throw new SandboxError(reason);",
    ].join("\n");
    const found = violations({ "resources/sample.ts": sample });
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0]!, /^src\/resources\/sample\.ts:6: an error message that is not a string literal/);
  });

  it("ignores primitives named in comments", () => {
    const sample = "// response.text() and new Error(`x`) are named here only\n/* JSON.stringify(x) console.log(x) */\nconst x = 1;";
    assert.deepEqual(violations({ "resources/sample.ts": sample }), []);
  });
});
