import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { inspect } from "node:util";
import { sanitize } from "../src/errors.js";
import { APIStatusError, BadRequestError, ExecStreamError, Meadow, MeadowError } from "../src/index.js";
import { client, reply, scripted } from "./helpers.js";

const KEY = "mdw_test_0000000000000000";

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

function listen(handler: (req: IncomingMessage, body: string, res: import("node:http").ServerResponse) => void) {
  const seen: Seen[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      handler(req, body, res);
    });
  });
  return {
    seen,
    server,
    start: () => new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("redirects are never followed", () => {
  const target = listen((_req, _body, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  let status = 307;
  let targetURL = "";
  const origin = listen((_req, _body, res) => {
    res.writeHead(status, { location: `${targetURL}/v1/stolen` });
    res.end();
  });
  let originURL = "";

  before(async () => {
    targetURL = await target.start();
    originURL = await origin.start();
  });
  after(async () => {
    await target.stop();
    await origin.stop();
  });

  it("a 307 on a call with the bearer key is an error and reaches no other host", async () => {
    status = 307;
    const c = new Meadow({ apiKey: KEY, baseURL: originURL, maxRetries: 2 });
    const err = await c.sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof APIStatusError);
    assert.equal(err.status, 307);
    assert.match(err.message, /redirect \(307\) to http:\/\/127\.0\.0\.1:\d+; redirects are not followed/);
    assert.equal(origin.seen.at(-1)?.headers.authorization, `Bearer ${KEY}`);
    assert.equal(target.seen.length, 0);
  });

  it("a 308 on a provider key write does not resend the credential", async () => {
    status = 308;
    const before = origin.seen.length;
    const c = new Meadow({ apiKey: KEY, baseURL: originURL });
    await assert.rejects(
      c.providerKeys.set("daytona", { credentials: { api_key: "vendor-credential-placeholder" } } as never),
      (e: unknown) => e instanceof APIStatusError && e.status === 308,
    );
    assert.equal(origin.seen.length, before + 1);
    assert.match(origin.seen.at(-1)!.body, /vendor-credential-placeholder/);
    assert.equal(target.seen.length, 0);
  });

  it("a 307 with a custom default header does not forward it", async () => {
    status = 307;
    const c = new Meadow({ apiKey: KEY, baseURL: originURL, defaultHeaders: { "X-Team-Token": "team-placeholder" } });
    await assert.rejects(c.keys.getCurrent(), APIStatusError);
    assert.equal(origin.seen.at(-1)?.headers["x-team-token"], "team-placeholder");
    assert.equal(target.seen.length, 0);
  });

  it("asks fetch not to follow redirects", async () => {
    const { fetch } = scripted((req) => {
      assert.equal(req.redirect, "manual");
      return reply(200, { id: "sbx_0000000000000000000000a1", status: "running" });
    });
    await client(fetch).sandboxes.get("sbx_0000000000000000000000a1");
  });
});

describe("the key never appears when the client is printed", () => {
  it("redacts it in util.inspect and JSON", () => {
    const c = new Meadow({ apiKey: KEY, baseURL: "https://meadow.test" });
    for (const text of [inspect(c), inspect(c, { depth: 10, showHidden: true }), JSON.stringify(c), String(inspect(c.sandboxes, { depth: 10 })), inspect({ c })]) {
      assert.ok(!text.includes(KEY), text);
    }
    assert.match(inspect(c), /\[redacted\]/);
    assert.equal(JSON.parse(JSON.stringify(c)).apiKey, "[redacted]");
  });
});

describe("base URL", () => {
  const ok: [string, string][] = [
    ["https://api.example.test", "https://api.example.test"],
    ["https://api.example.test/", "https://api.example.test"],
    ["https://proxy.example.test/meadow/", "https://proxy.example.test/meadow"],
    ["http://localhost:8080", "http://localhost:8080"],
    ["http://127.0.0.1:8080/", "http://127.0.0.1:8080"],
    ["http://127.1.2.3", "http://127.1.2.3"],
    ["http://[::1]:8080", "http://[::1]:8080"],
  ];
  for (const [raw, want] of ok) {
    it(`accepts ${raw}`, () => {
      assert.equal(new Meadow({ apiKey: KEY, baseURL: raw }).baseURL, want);
    });
  }

  const bad: [string, RegExp][] = [
    ["http://api.example.test", /must use https/],
    ["ftp://api.example.test", /must use https/],
    ["https://user:pass@api.example.test", /user name or password/],
    ["https://api.example.test/?a=1", /query/],
    ["https://api.example.test/?", /query/],
    ["https://api.example.test/#x", /fragment/],
    ["not a url", /not a valid URL/],
  ];
  for (const [raw, rule] of bad) {
    it(`refuses ${raw}`, () => {
      assert.throws(() => new Meadow({ apiKey: KEY, baseURL: raw }), (e: unknown) => e instanceof MeadowError && rule.test(e.message));
    });
  }

  it("allows plain http on another host with allowInsecureHttp", () => {
    assert.equal(new Meadow({ apiKey: KEY, baseURL: "http://api.example.test", allowInsecureHttp: true }).baseURL, "http://api.example.test");
  });

  it("checks MEADOW_BASE_URL the same way", () => {
    const saved = process.env["MEADOW_BASE_URL"];
    process.env["MEADOW_BASE_URL"] = "http://api.example.test";
    try {
      assert.throws(() => new Meadow({ apiKey: KEY }), /must use https/);
    } finally {
      if (saved === undefined) delete process.env["MEADOW_BASE_URL"];
      else process.env["MEADOW_BASE_URL"] = saved;
    }
  });
});

describe("error text", () => {
  it("cuts the server message at 500 characters", async () => {
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", message: "x".repeat(2000) } }));
    const err = await client(fetch).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.ok(err.message.length <= "400 ".length + 500 + 3, String(err.message.length));
  });

  it("redacts the client key and key shapes, and keeps the raw body", async () => {
    const message = [
      `echo ${KEY}`,
      "mdw_otherkey0000000000",
      "sk-ant-api03-0000000000",
      "sk-0000000000000000000000",
      "Authorization: Bearer abc.def",
      "ghp_000000000000000000000000",
      "AKIA0000000000000000",
    ].join(" ");
    const body = { error: { type: "invalid_request", message } };
    const { fetch } = scripted(reply(400, body));
    const c = new Meadow({ apiKey: KEY, baseURL: "https://meadow.test", fetch });
    const err = await c.sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    for (const secret of [KEY, "mdw_otherkey", "sk-ant-api03", "sk-0000000000000000", "abc.def", "ghp_0000", "AKIA0000"]) {
      assert.ok(!err.message.includes(secret), `${secret} in ${err.message}`);
    }
    assert.match(err.message, /\[redacted\]/);
    assert.deepEqual(err.body, body);
  });

  it("redacts a body that is not JSON", async () => {
    const { fetch } = scripted(new Response(`bad gateway for ${KEY}`, { status: 502 }));
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof APIStatusError);
    assert.ok(!err.message.includes(KEY));
  });

  it("redacts an exec stream error", () => {
    const err = new ExecStreamError(`failed with ${KEY}`);
    assert.ok(!err.message.includes(KEY));
  });

  it("sanitize leaves ordinary text alone", () => {
    assert.equal(sanitize("sandbox is not running"), "sandbox is not running");
  });
});
