import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parse } from "yaml";

/**
 * Every example in this SDK's openapi.yaml is built from synthetic patterns,
 * so none reads as captured. The same rules run in the Python and Go SDKs.
 *
 * Under every `example` and `examples` key, at any depth:
 *
 * - an integer above 20 has one significant digit, except protocol values
 *   (status, exit_code, port, sequence and index numbers, version);
 * - a float has one significant digit;
 * - `last4` is `0000`;
 * - a timestamp is one of the synthetic ones (2026-01-01 to 2026-01-28,
 *   whole minutes);
 * - a run of 8 or more letters and digits that mixes both is a made-up id
 *   (four or more zeros, then up to four hex digits).
 *
 * Over the whole file: every timestamp is synthetic, and no note says a
 * value was captured or replaced.
 */

const SPEC = new URL("../../openapi.yaml", import.meta.url);
const KEEP_INT_KEYS = new Set(["status", "exit_code", "port", "sequence_number", "output_index", "content_index", "index", "version"]);
const DATETIME = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g;
const SYNTHETIC_DATETIME = /^2026-01-(0[1-9]|1\d|2[0-8])T\d\d:\d\d:00Z$/;
const MIXED_RUN = /[A-Za-z0-9]{8,}/g;
const MADE_UP_RUN = /^0{4,}[0-9a-f]{0,4}$|^0{4,}[0-9A-F]{0,4}$/;
const PROVENANCE_EXACT = /REPLACED/g;
const PROVENANCE_ANY_CASE =
  /\bcaptured\b|hosted beta|replaced here|replaced\)|shortened[,)]|,\s*shortened\b|(?:written|added|filled in) by hand/gi;

/** Parses YAML keeping integers (as `bigint`) apart from floats (as `number`). */
export function load(text: string): unknown {
  return parse(text, { intAsBigInt: true });
}

function oneDigitInteger(value: bigint): boolean {
  const digits = (value < 0n ? -value : value).toString().replace(/0+$/, "");
  return digits.length <= 1;
}

function oneDigitFloat(value: number): boolean {
  return value === 0 || Number(value.toPrecision(1)) === value;
}

export function violations(spec: unknown): string[] {
  const out: string[] = [];

  const check = (node: unknown, path: string, key: string | null): void => {
    if (Array.isArray(node)) {
      node.forEach((value, i) => check(value, `${path}[${i}]`, key));
    } else if (typeof node === "object" && node !== null) {
      for (const [k, value] of Object.entries(node)) check(value, `${path}.${k}`, k);
    } else if (typeof node === "bigint") {
      const big = node < 0n ? -node : node;
      if ((key === null || !KEEP_INT_KEYS.has(key)) && big > 20n && !oneDigitInteger(node)) out.push(`${path}: ${node}`);
    } else if (typeof node === "number") {
      if (!oneDigitFloat(node)) out.push(`${path}: ${node}`);
    } else if (typeof node === "string") {
      if (key === "last4" && node !== "0000") out.push(`${path}: ${node}`);
      for (const match of node.matchAll(DATETIME)) {
        if (!SYNTHETIC_DATETIME.test(match[0])) out.push(`${path}: ${match[0]}`);
      }
      for (const match of node.matchAll(MIXED_RUN)) {
        const run = match[0];
        if (/\d/.test(run) && /[A-Za-z]/.test(run) && !MADE_UP_RUN.test(run)) out.push(`${path}: ${run}`);
      }
    }
  };

  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((value, i) => walk(value, `${path}[${i}]`));
    } else if (typeof node === "object" && node !== null) {
      for (const [k, value] of Object.entries(node)) {
        if (k === "example" || k === "examples") check(value, `${path}.${k}`, null);
        else walk(value, `${path}.${k}`);
      }
    }
  };

  walk(spec, "$");
  return out;
}

export function textViolations(text: string): string[] {
  const stamps = [...text.matchAll(DATETIME)].map((m) => m[0]).filter((stamp) => !SYNTHETIC_DATETIME.test(stamp));
  const notes = [...text.matchAll(PROVENANCE_EXACT), ...text.matchAll(PROVENANCE_ANY_CASE)]
    .sort((a, b) => a.index - b.index)
    .map((m) => m[0]);
  return [...stamps, ...notes];
}

describe("spec examples", () => {
  it("every example in openapi.yaml is synthetic", () => {
    const text = readFileSync(SPEC, "utf8");
    assert.deepEqual(violations(load(text)), []);
    assert.deepEqual(textViolations(text), []);
  });

  const captured: [Record<string, unknown>, string][] = [
    [{ tokens_used: 3120n }, "a measured number"],
    [{ cost: 0.00205 }, "a precise cost"],
    [{ last4: "e5F6" }, "a key suffix"],
    [{ created_at: "2026-11-24T18:02:11Z" }, "a real-looking time"],
    [{ ref: "x9" + "Lm4Qa7Rk" }, "a token-shaped value"],
  ];
  for (const [example, why] of captured) {
    it(`fails on ${why}`, () => {
      assert.notDeepEqual(violations({ paths: { "/v1/x": { examples: { e: { value: example } } } } }), [], why);
    });
  }

  it("fails on a planted bad example in YAML text", () => {
    const planted = [
      "paths:",
      "  /v1/x:",
      "    examples:",
      "      e:",
      "        value:",
      "          tokens_used: 1930",
      "          cost: 0.25",
      "          last4: e5F6",
      "          at: '2026-11-24T18:02:11Z'",
      "          status: 1930",
      "          flag: true",
      "",
    ].join("\n");
    assert.deepEqual(violations(load(planted)), [
      "$.paths./v1/x.examples.e.value.tokens_used: 1930",
      "$.paths./v1/x.examples.e.value.cost: 0.25",
      "$.paths./v1/x.examples.e.value.last4: e5F6",
      "$.paths./v1/x.examples.e.value.at: 2026-11-24T18:02:11Z",
    ]);
    assert.deepEqual(textViolations(planted), ["2026-11-24T18:02:11Z"]);
  });

  it("passes synthetic examples", () => {
    const good = {
      tokens_used: 3000n,
      status: 429n,
      cost: 0.002,
      last4: "0000",
      id: "prj_0000223e",
      created_at: "2026-01-01T00:12:00Z",
    };
    assert.deepEqual(violations({ components: { schemas: { S: { example: good } } } }), []);
    assert.deepEqual(violations(load("example:\n  tokens_used: 2000\n  cost: 2.0\n")), []);
    assert.deepEqual(textViolations("summary: The secret is replaced here."), ["replaced here"]);
    assert.deepEqual(textViolations("note: REPLACED, Captured, written by hand"), ["REPLACED", "Captured", "written by hand"]);
    assert.deepEqual(textViolations("description: Required if proposed and may only be shortened."), []);
    assert.deepEqual(textViolations("summary: Two entries, shortened"), [", shortened"]);
    assert.deepEqual(textViolations("summary: A token (shortened)"), ["shortened)"]);
  });
});
