import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { APIConnectionError, APIConnectionTimeoutError, APIStatusError, Meadow, MeadowError } from "../src/index.js";
import { client, scripted } from "./helpers.js";

const KEY = "mdw_test_0000000000000000";

function rendered(err: unknown): string[] {
  const e = err as Error;
  return [e.message, String(e), inspect(e), inspect(e, { depth: 10 }), e.stack ?? "", JSON.stringify(e)];
}

/** The rendered forms plus `util.inspect` with hidden properties, for errors that hold no raw diagnostics. */
function renderedWithHidden(err: unknown): string[] {
  return [...rendered(err), inspect(err, { depth: 10, showHidden: true })];
}

async function redirectTo(location: string | null) {
  const headers: Record<string, string> = {};
  if (location !== null) headers["location"] = location;
  const { fetch } = scripted(new Response(null, { status: 302, headers }));
  return client(fetch).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
}

describe("redirect messages", () => {
  it("redact a token-shaped host name", async () => {
    const err = await redirectTo("https://mdw_0000000000000000.example/x");
    assert.ok(err instanceof APIStatusError);
    for (const text of rendered(err)) assert.ok(!text.includes("mdw_0000000000000000"), text);
    assert.match(err.message, /\[redacted\]/);
  });

  it("redact the client's own key used as a host name", async () => {
    const err = await redirectTo(`https://${KEY}.example/`);
    assert.ok(err instanceof APIStatusError);
    for (const text of rendered(err)) assert.ok(!text.includes(KEY), text);
  });

  it("call a javascript: location unreadable", async () => {
    const err = await redirectTo("javascript:alert(document.cookie)");
    assert.ok(err instanceof APIStatusError);
    assert.match(err.message, /to an unreadable location; redirects are not followed$/);
    assert.ok(!err.message.includes("cookie"));
  });

  it("name only the scheme and host of an ftp: location", async () => {
    const err = await redirectTo("ftp://files.example/secret/path?token=abc");
    assert.ok(err instanceof APIStatusError);
    assert.match(err.message, /to ftp:\/\/files\.example; redirects are not followed$/);
  });

  it("call a malformed IPv6 location unreadable without a parser error", async () => {
    const err = await redirectTo("http://[::1");
    assert.ok(err instanceof APIStatusError);
    assert.match(err.message, /to an unreadable location; redirects are not followed$/);
  });

  it("call an empty location unreadable", async () => {
    const err = await redirectTo("");
    assert.ok(err instanceof APIStatusError);
    assert.match(err.message, /to an unreadable location; redirects are not followed$/);
  });

  it("stay within 500 characters", async () => {
    const err = await redirectTo(`https://${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.example/`);
    assert.ok(err instanceof APIStatusError);
    assert.ok(err.message.length <= 500);
  });
});

describe("base URL errors never repeat the value", () => {
  const cases: [string, string, RegExp][] = [
    ["user info", `https://user:${KEY}@api.example/`, /must not include a user name or password/],
    ["a query", `https://api.example/?key=${KEY}`, /must not include a query/],
    ["a fragment", `https://api.example/#${KEY}`, /must not include a fragment/],
    ["an invalid URL", `not a url ${KEY}`, /is not a valid URL/],
    ["a scheme", `ftp://api.example/${KEY}`, /must use https/],
  ];
  for (const [label, raw, rule] of cases) {
    it(`with ${label}`, () => {
      let caught: unknown;
      try {
        new Meadow({ apiKey: "mdw_test_0000000000000000", baseURL: raw });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof MeadowError);
      assert.match(caught.message, rule);
      for (const text of renderedWithHidden(caught)) {
        assert.ok(!text.includes(KEY), text);
        assert.ok(!text.includes("api.example"), text);
      }
    });
  }
});

describe("transport errors", () => {
  function leakyError(): Error {
    const inner = Object.assign(new Error(`proxy said: Authorization: Bearer ${KEY}`), { code: "ECONNRESET" });
    const middle = new Error(`request to https://api.example failed with header Bearer ${KEY}`, { cause: inner });
    return new TypeError(`fetch failed: ${KEY}`, { cause: middle });
  }

  it("print a fixed message by kind, never the nested cause", async () => {
    const raw = leakyError();
    const { fetch } = scripted(raw);
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.exec("sbx_0000000000000000000000a1", "true").catch((e: unknown) => e);
    assert.ok(err instanceof APIConnectionError);
    assert.equal(err.message, "Connection reset.");
    assert.equal((err as Error).cause, undefined);
    for (const text of renderedWithHidden(err)) {
      assert.ok(!text.includes(KEY), text);
      assert.ok(!text.includes("Authorization"), text);
    }
    assert.equal(err.rawCause(), raw);
  });

  it("print nothing of the cause on a timeout", async () => {
    const fetch = (req: Request) =>
      new Promise<Response>((_, reject) => req.signal.addEventListener("abort", () => reject(leakyError())));
    const err = await client(fetch, { timeout: 20, maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof APIConnectionTimeoutError);
    for (const text of renderedWithHidden(err)) assert.ok(!text.includes(KEY), text);
    assert.ok(err.rawCause() instanceof Error);
  });

  it("print nothing of the cause when a stream breaks", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: stdout\ndata: "x"\n\n'));
      },
      pull(controller) {
        controller.error(leakyError());
      },
    });
    const { fetch } = scripted(new Response(body, { status: 200 }));
    const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
    let err: unknown;
    try {
      for await (const event of stream) void event;
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof APIConnectionError);
    for (const text of renderedWithHidden(err)) assert.ok(!text.includes(KEY), text);
  });
});
