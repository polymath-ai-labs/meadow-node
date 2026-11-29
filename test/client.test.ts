import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { readFileSync } from "node:fs";
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIStatusError,
  AuthenticationError,
  BadRequestError,
  ConflictError,
  InternalServerError,
  Meadow,
  MeadowError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  UnprocessableEntityError,
  VERSION,
} from "../src/index.js";
import { client, connectionRefused, connectionReset, json, reply, scripted } from "./helpers.js";

describe("constructor", () => {
  const saved = { key: process.env["MEADOW_API_KEY"], url: process.env["MEADOW_BASE_URL"] };
  beforeEach(() => {
    delete process.env["MEADOW_API_KEY"];
    delete process.env["MEADOW_BASE_URL"];
  });
  afterEach(() => {
    if (saved.key === undefined) delete process.env["MEADOW_API_KEY"];
    else process.env["MEADOW_API_KEY"] = saved.key;
    if (saved.url === undefined) delete process.env["MEADOW_BASE_URL"];
    else process.env["MEADOW_BASE_URL"] = saved.url;
  });

  it("refuses a client without a key", () => {
    assert.throws(() => new Meadow(), MeadowError);
  });

  it("reads the key and defaults the base URL to the hosted API", () => {
    process.env["MEADOW_API_KEY"] = "mdw_test_0000000000000000";
    const m = new Meadow();
    assert.equal(m.baseURL, "https://api.usemeadow.ai");
    assert.equal(m.maxRetries, 2);
    assert.equal(m.timeout, 60_000);
  });

  it("reads MEADOW_BASE_URL and drops a trailing slash", () => {
    process.env["MEADOW_API_KEY"] = "mdw_test_0000000000000000";
    process.env["MEADOW_BASE_URL"] = "https://meadow.test/";
    assert.equal(new Meadow().baseURL, "https://meadow.test");
  });

  it("sends the key, the user agent and JSON", async () => {
    const { fetch, seen } = scripted(reply(200, json("sandbox-running.json")));
    await client(fetch).sandboxes.get("sbx_0000000000000000000000a1");
    const req = seen[0]!;
    assert.equal(req.url.href, "https://meadow.test/v1/sandboxes/sbx_0000000000000000000000a1");
    assert.equal(req.headers.get("authorization"), "Bearer mdw_test_0000000000000000");
    assert.equal(req.headers.get("user-agent"), `meadow-node/${VERSION} (node ${process.versions.node}; ${process.platform} ${process.arch})`);
  });

  it("keeps VERSION equal to package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    assert.equal(VERSION, pkg.version);
  });
});

describe("errors", () => {
  const cases: [number, new (...args: never[]) => APIStatusError][] = [
    [400, BadRequestError],
    [401, AuthenticationError],
    [402, APIStatusError],
    [403, PermissionDeniedError],
    [404, NotFoundError],
    [409, ConflictError],
    [422, UnprocessableEntityError],
    [500, InternalServerError],
  ];
  for (const [status, cls] of cases) {
    it(`maps ${status} to ${cls.name}`, async () => {
      const { fetch } = scripted(reply(status, json("error-sandbox-not-running.json")));
      await assert.rejects(client(fetch, { maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1"), cls);
    });
  }

  it("carries the envelope fields", async () => {
    const { fetch } = scripted(reply(409, json("error-sandbox-not-running.json"), { "x-request-id": "req_000000000000000000000009" }));
    const err = await client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "true").catch((e: unknown) => e);
    assert.ok(err instanceof ConflictError);
    assert.equal(err.status, 409);
    assert.equal(err.type, "conflict");
    assert.equal(err.code, "sandbox_not_running");
    assert.equal(err.requestID, "req_000000000000000000000001");
    assert.equal(err.headers.get("x-request-id"), "req_000000000000000000000009");
    assert.match(err.message, /sandbox is not running/);
  });

  it("keeps a body that is not JSON", async () => {
    const { fetch } = scripted(new Response("stream timeout", { status: 504 }));
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof InternalServerError);
    assert.equal(err.body, "stream timeout");
    assert.equal(err.code, undefined);
  });
});

describe("retries", () => {
  it("retries a 429 after retry-after, for an unsafe call too", async () => {
    const { fetch, seen } = scripted(
      reply(429, { error: { type: "rate_limited", code: "in_flight_limit_exceeded", message: "busy" } }, { "retry-after": "0" }),
      reply(200, json("exec-result.json")),
    );
    const out = await client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "echo hi");
    assert.equal(out.exit_code, 0);
    assert.equal(seen.length, 2);
  });

  it("does not wait for a retry-after above 60 seconds", async () => {
    const { fetch, seen } = scripted(reply(429, { error: { type: "rate_limited", message: "x" } }, { "retry-after": "61" }));
    await assert.rejects(client(fetch).sandboxes.get("sbx_0000000000000000000000a1"), RateLimitError);
    assert.equal(seen.length, 1);
  });

  it("sends a call at most 3 times", async () => {
    const busy = () => reply(429, { error: { type: "rate_limited", message: "x" } }, { "retry-after": "0" });
    const { fetch, seen } = scripted(busy(), busy(), busy(), busy());
    await assert.rejects(client(fetch).sandboxes.get("sbx_0000000000000000000000a1"), RateLimitError);
    assert.equal(seen.length, 3);
  });

  it("retries a 5xx on a safe call", async () => {
    const { fetch, seen } = scripted(
      reply(502, { error: { type: "provider_error", message: "x" } }, { "retry-after": "0" }),
      reply(200, json("sandbox-running.json")),
    );
    const s = await client(fetch).sandboxes.get("sbx_0000000000000000000000a1");
    assert.equal(s.status, "running");
    assert.equal(seen.length, 2);
  });

  it("sends an exec once on a 5xx", async () => {
    const { fetch, seen } = scripted(reply(502, { error: { type: "provider_error", message: "x" } }, { "retry-after": "0" }));
    await assert.rejects(client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "echo hi"), InternalServerError);
    assert.equal(seen.length, 1);
  });

  it("sends a key create and a project create once on a 5xx", async () => {
    const a = scripted(reply(500, { error: { type: "internal", message: "x" } }));
    await assert.rejects(client(a.fetch).keys.create({ project_id: "prj_0000000000000000000000p1", name: "n", scopes: ["models"] }), InternalServerError);
    assert.equal(a.seen.length, 1);
    const b = scripted(reply(500, { error: { type: "internal", message: "x" } }));
    await assert.rejects(client(b.fetch).projects.create({ name: "n" }), InternalServerError);
    assert.equal(b.seen.length, 1);
  });

  it("retries any call on a 503 server_restarting with x-should-retry true", async () => {
    const { fetch, seen } = scripted(
      reply(503, json("error-server-restarting.json"), { "retry-after": "0", "x-should-retry": "true" }),
      reply(200, json("exec-result.json")),
    );
    await client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "echo hi");
    assert.equal(seen.length, 2);
  });

  it("ignores x-should-retry on other codes and statuses", async () => {
    const a = scripted(reply(503, { error: { type: "unavailable", code: "other", message: "x" } }, { "retry-after": "0", "x-should-retry": "true" }));
    await assert.rejects(client(a.fetch).sandboxes.exec("sbx_0000000000000000000000a1", "true"), InternalServerError);
    assert.equal(a.seen.length, 1);
    const b = scripted(reply(502, json("error-server-restarting.json"), { "retry-after": "0", "x-should-retry": "true" }));
    await assert.rejects(client(b.fetch).sandboxes.exec("sbx_0000000000000000000000a1", "true"), InternalServerError);
    assert.equal(b.seen.length, 1);
  });

  it("x-should-retry false does not stop the retry of a safe call", async () => {
    const { fetch, seen } = scripted(
      reply(503, json("error-server-restarting.json"), { "retry-after": "0", "x-should-retry": "false" }),
      reply(200, json("sandbox-running.json")),
    );
    await client(fetch).sandboxes.get("sbx_0000000000000000000000a1");
    assert.equal(seen.length, 2);
  });

  it("retries a connection that was never opened, for an unsafe call", async () => {
    const { fetch, seen } = scripted(connectionRefused(), reply(200, json("exec-result.json")));
    await client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "true");
    assert.equal(seen.length, 2);
  });

  it("does not resend an exec after a lost connection", async () => {
    const { fetch, seen } = scripted(connectionReset());
    await assert.rejects(client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "true"), APIConnectionError);
    assert.equal(seen.length, 1);
  });

  it("times out a call", async () => {
    const hang = (req: Request) =>
      new Promise<Response>((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason)));
    const { fetch } = scripted(hang);
    await assert.rejects(client(fetch, { timeout: 20, maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1"), APIConnectionTimeoutError);
  });

  it("gives a blocking exec its command timeout plus 30 seconds", async () => {
    let fired = false;
    const slow = (req: Request) =>
      new Promise<Response>((resolve, reject) => {
        req.signal.addEventListener("abort", () => {
          fired = true;
          reject(req.signal.reason);
        });
        setTimeout(() => resolve(reply(200, json("exec-result.json"))), 50);
      });
    const { fetch } = scripted(slow);
    await client(fetch, { timeout: 10 }).sandboxes.exec("sbx_0000000000000000000000a1", "true", { timeout_seconds: 1 });
    assert.equal(fired, false);
  });
});

describe("idempotency", () => {
  it("sends one Idempotency-Key with every retry of a sandbox create", async () => {
    const { fetch, seen } = scripted(
      reply(502, { error: { type: "provider_error", message: "x" } }, { "retry-after": "0" }),
      reply(202, json("sandbox-running.json")),
    );
    await client(fetch).sandboxes.create({ image: "python:3.12-slim", wait: true });
    const keys = seen.map((s) => s.headers.get("idempotency-key"));
    assert.ok(keys[0]);
    assert.equal(keys[0], keys[1]);
    assert.equal(seen[0]!.url.searchParams.get("wait"), "true");
    assert.deepEqual(JSON.parse(seen[0]!.body), { image: "python:3.12-slim" });
  });

  it("uses the key the caller passes", async () => {
    const { fetch, seen } = scripted(reply(200, { id: "img_0000000000000000000000i1", status: "ready" }));
    await client(fetch).images.create({ image: "python:3.12-slim" } as never, { idempotencyKey: "my-key" });
    assert.equal(seen[0]!.headers.get("idempotency-key"), "my-key");
  });

  it("sends a key on a background exec and none on a foreground one", async () => {
    const { fetch, seen } = scripted(
      reply(202, { id: "exec_0000000000000000000000e1", status: "running" }),
      reply(200, json("exec-result.json")),
    );
    const c = client(fetch);
    await c.sandboxes.execBackground("sbx_0000000000000000000000a1", ["sleep", "1"]);
    await c.sandboxes.exec("sbx_0000000000000000000000a1", "true");
    assert.ok(seen[0]!.headers.get("idempotency-key"));
    assert.deepEqual(JSON.parse(seen[0]!.body), { command: ["sleep", "1"], background: true });
    assert.equal(seen[1]!.headers.get("idempotency-key"), null);
  });
});
