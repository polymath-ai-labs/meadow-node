import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { inspect } from "node:util";
import { Meadow, MeadowError } from "../src/index.js";
import { client, reply, scripted } from "./helpers.js";

const SECRET = "mdw_SECRETVALUE0123456789";

/** Every place an error can show text: message, stack, inspect output, the cause chain and rawCause(). */
function shownText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 10; depth++) {
    parts.push(String(current), inspect(current, { depth: Infinity, showHidden: true }));
    if (current instanceof Error) parts.push(current.message, current.stack ?? "");
    const raw = (current as { rawCause?: () => unknown }).rawCause;
    if (typeof raw === "function") parts.push(inspect(raw.call(current), { depth: Infinity, showHidden: true }));
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join("\n");
}

function assertHidden(err: unknown, secret: string): true {
  assert.ok(err instanceof MeadowError, `expected a MeadowError, got ${inspect(err)}`);
  assert.equal(err.cause, undefined);
  assert.ok(!shownText(err).includes(secret), "the error shows the secret");
  return true;
}

const BAD_CREDENTIALS: [string, string][] = [
  ["a line feed inside", `${SECRET}\nx`],
  ["a line feed inside, with one at the end too", `${SECRET}\nx\n`],
  ["a carriage return", `${SECRET}\r\nx`],
  ["a NUL", `${SECRET}\0x`],
  ["a NUL at the end, which is not whitespace", `${SECRET}\0`],
  ["a character above U+00FF", `${SECRET}€`],
];

describe("a credential that cannot be sent as a header", () => {
  const saved = process.env["MEADOW_API_KEY"];
  beforeEach(() => {
    delete process.env["MEADOW_API_KEY"];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env["MEADOW_API_KEY"];
    else process.env["MEADOW_API_KEY"] = saved;
  });

  for (const [what, value] of BAD_CREDENTIALS) {
    it(`throws when the client is built, without the key, for ${what}`, () => {
      for (const options of [{ apiKey: value }, { sessionToken: value }]) {
        assert.throws(() => new Meadow({ ...options, baseURL: "https://meadow.test" }), (e) => assertHidden(e, SECRET));
      }
      // Node.js cuts an environment variable at a NUL, so that one cannot reach the client.
      if (!value.includes("\0")) {
        process.env["MEADOW_API_KEY"] = value;
        assert.throws(() => new Meadow({ baseURL: "https://meadow.test" }), (e) => assertHidden(e, SECRET));
      }
    });
  }

  it("names the option or variable that holds it", () => {
    assert.throws(() => new Meadow({ apiKey: `${SECRET}\nx` }), /apiKey option/);
    assert.throws(() => new Meadow({ sessionToken: `${SECRET}\nx` }), /sessionToken option/);
    process.env["MEADOW_API_KEY"] = `${SECRET}\nx`;
    assert.throws(() => new Meadow({}), /MEADOW_API_KEY environment variable/);
  });
});

describe("a credential with whitespace at its ends", () => {
  const saved = process.env["MEADOW_API_KEY"];
  beforeEach(() => {
    delete process.env["MEADOW_API_KEY"];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env["MEADOW_API_KEY"];
    else process.env["MEADOW_API_KEY"] = saved;
  });

  const padded: [string, string][] = [
    ["a trailing line feed, as from a file", `${SECRET}\n`],
    ["a trailing CR LF", `${SECRET}\r\n`],
    ["spaces and tabs at both ends", ` \t${SECRET}\t `],
    ["line breaks at both ends", `\n\n${SECRET}\n\n`],
  ];
  for (const [what, value] of padded) {
    it(`sends the key without it, for ${what}`, async () => {
      for (const options of [{ apiKey: value }, { sessionToken: value }, {}]) {
        if (!("apiKey" in options) && !("sessionToken" in options)) process.env["MEADOW_API_KEY"] = value;
        const { fetch, seen } = scripted(reply(200, { id: "key_1" }));
        await new Meadow({ ...options, baseURL: "https://meadow.test", fetch }).keys.getCurrent();
        assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${SECRET}`);
      }
    });
  }

  it("counts a value of only whitespace as empty", () => {
    assert.throws(() => new Meadow({ apiKey: " \n" }), /^MeadowError: The apiKey option is empty\./);
    assert.throws(() => new Meadow({ sessionToken: "\t\r\n" }), /^MeadowError: The sessionToken option is empty\./);
    process.env["MEADOW_API_KEY"] = "\n";
    assert.throws(() => new Meadow({}), /MEADOW_API_KEY environment variable is missing or empty/);
  });
});

describe("a header value that cannot be sent", () => {
  const value = `trace-SECRETVALUE\nx`;

  it("in defaultHeaders throws when the client is built, naming the header and not the value", () => {
    assert.throws(
      () => new Meadow({ apiKey: "mdw_test_0000000000000000", defaultHeaders: { "X-Trace": value } }),
      (e) => assertHidden(e, "SECRETVALUE") && /X-Trace/.test((e as Error).message),
    );
  });

  it("in a call's headers rejects before a request, on a generated call and on a file upload", async () => {
    const { fetch, seen } = scripted(reply(200, {}), reply(204));
    const meadow = client(fetch);
    await assert.rejects(
      meadow.sandboxes.get("sbx_1", { headers: { "X-Trace": value } }),
      (e) => assertHidden(e, "SECRETVALUE") && /X-Trace/.test((e as Error).message),
    );
    await assert.rejects(meadow.sandboxes.uploadFile("sbx_1", "/a.txt", "hi", { headers: { "X-Trace": value } }), (e) =>
      assertHidden(e, "SECRETVALUE"),
    );
    assert.equal(seen.length, 0);
  });
});
