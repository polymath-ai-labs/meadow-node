import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import {
  APIConnectionError,
  APITimeoutError,
  APIUserAbortError,
  BadRequestError,
  ExecStreamError,
  NotFoundError,
  PermissionDeniedError,
  RequestBodyError,
  ResponseTooLargeError,
} from "../src/index.js";
import { Core, type Fetch } from "../src/core.js";
import { client, eventually, json, reply, scripted } from "./helpers.js";

const KEY = "mdw_test_0000000000000000";
const SANDBOX = "sbx_0000000000000000000000a1";
const running = json("sandbox-running.json") as Record<string, unknown>;

/** Values with no secret shape: only the request-value rule can remove them. */
const VENDOR_TOKEN = "vendor-opaque-credential-value";
const REGISTRY_PASSWORD = "registry-opaque-password";
const HEADER_VALUE = "proxy-opaque-header-value";
const OPAQUE = "transport-opaque-diagnostic-value";

/**
 * Every way the error prints. With `raw`, the view with hidden properties is
 * left out: a status error keeps the raw body there on purpose.
 */
function shown(err: unknown, raw = false): string[] {
  const e = err as Error;
  const out = [e.message, String(e), inspect(e), inspect(e, { depth: 10 }), e.stack ?? "", JSON.stringify(e)];
  return raw ? out : [...out, inspect(e, { depth: 10, showHidden: true })];
}

function assertHidden(err: unknown, value: string, raw = false): void {
  for (const text of shown(err, raw)) assert.ok(!text.includes(value), text);
}

/** Fails the test instead of hanging when `promise` never settles. */
async function within<T>(promise: Promise<T>, ms = 3000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`still pending after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

describe("server errors redact what the request sent", () => {
  it("an opaque vendor token echoed in a 4xx message is redacted", async () => {
    const { fetch } = scripted(
      reply(400, { error: { type: "invalid_request", code: "credential_rejected", message: `Daytona refused ${VENDOR_TOKEN}`, param: VENDOR_TOKEN } }),
    );
    const err = await client(fetch)
      .providerKeys.set("daytona", { credentials: { api_key: VENDOR_TOKEN } })
      .catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError, String(err));
    assert.equal(err.message, "Daytona refused [redacted]");
    assert.equal(String(err), "BadRequestError: 400 credential_rejected: Daytona refused [redacted]");
    assert.equal(err.param, "[redacted]");
    assertHidden(err, VENDOR_TOKEN, true);
  });

  it("a vendor token sent to setKey and echoed in a 4xx message is redacted", async () => {
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", message: `refused ${VENDOR_TOKEN}` } }));
    const err = await client(fetch)
      .providerKeys.setKey("anthropic", "batch", { credentials: { api_key: VENDOR_TOKEN } })
      .catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError, String(err));
    assert.equal(err.message, "refused [redacted]");
    assertHidden(err, VENDOR_TOKEN, true);
  });

  it("a registry password echoed in an error is redacted", async () => {
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", message: `login failed for user bob with ${REGISTRY_PASSWORD}` } }));
    const err = await client(fetch)
      .images.create({ dockerfile: "FROM private.example/base", registry_auth: { username: "bob", password: REGISTRY_PASSWORD } })
      .catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError, String(err));
    assert.equal(String(err), "BadRequestError: 400: login failed for user bob with [redacted]");
  });

  it("a header value and a query value echoed in an error are redacted", async () => {
    const { fetch } = scripted(
      reply(403, { error: { type: "forbidden", message: `proxy header ${HEADER_VALUE} refused` } }),
      reply(404, { error: { type: "not_found", message: "no file at /tmp/opaque-file-name" } }),
    );
    const c = client(fetch, { defaultHeaders: { "X-Proxy-Auth": HEADER_VALUE }, maxRetries: 0 });
    const denied = await c.sandboxes.get(SANDBOX).catch((e: unknown) => e);
    assert.ok(denied instanceof PermissionDeniedError, String(denied));
    assert.equal(String(denied), "PermissionDeniedError: 403: proxy header [redacted] refused");
    const missing = await c.sandboxes.downloadFile(SANDBOX, "/tmp/opaque-file-name").catch((e: unknown) => e);
    assert.ok(missing instanceof NotFoundError, String(missing));
    assert.equal(String(missing), "NotFoundError: 404: no file at [redacted]");
  });

  it("a command echoed in a stream's error event is redacted", async () => {
    const command = "deploy --secret command-opaque-argument";
    const event = JSON.stringify({ error: { type: "exec_failed", message: `sh: ${command}: not found` } });
    const { fetch } = scripted(new Response(`event: error\ndata: ${event}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const stream = await client(fetch).sandboxes.execStream(SANDBOX, command);
    const err = await (async () => {
      for await (const _ of stream) void _;
    })().catch((e: unknown) => e);
    assert.ok(err instanceof ExecStreamError, String(err));
    assert.equal(err.message, "sh: [redacted]: not found");
  });

  it("a string shorter than 8 characters is left in place", async () => {
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", message: "name abc is taken" } }));
    const err = await client(fetch).projects.create({ name: "abc" }).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError, String(err));
    assert.equal(err.message, "name abc is taken");
  });
});

describe("transport errors carry a fixed message by kind", () => {
  it("an opaque string in a transport error never appears", async () => {
    const raw = new TypeError(`fetch failed: ${OPAQUE}`, { cause: Object.assign(new Error(OPAQUE), { code: "ENOTSUP" }) });
    const { fetch } = scripted(raw);
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.exec(SANDBOX, "true").catch((e: unknown) => e);
    assert.ok(err instanceof APIConnectionError, String(err));
    assert.equal(err.message, "Connection failed.");
    assertHidden(err, OPAQUE);
    assertHidden(err, "ENOTSUP");
    assert.equal(err.rawCause(), raw);
  });

  it("a reset says only that the connection was reset", async () => {
    const raw = new TypeError(`fetch failed: ${OPAQUE}`, { cause: Object.assign(new Error(OPAQUE), { code: "ECONNRESET" }) });
    const { fetch } = scripted(raw);
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.exec(SANDBOX, "true").catch((e: unknown) => e);
    assert.ok(err instanceof APIConnectionError, String(err));
    assert.equal(err.message, "Connection reset.");
    assertHidden(err, OPAQUE);
  });

  it("a timeout says only that the request timed out", async () => {
    const fetch = (req: Request) =>
      new Promise<Response>((_resolve, reject) => req.signal.addEventListener("abort", () => reject(new Error(OPAQUE)), { once: true }));
    const err = await client(fetch, { maxRetries: 0, timeout: 30 }).sandboxes.get(SANDBOX).catch((e: unknown) => e);
    assert.ok(err instanceof APITimeoutError, String(err));
    assert.equal(err.message, "Request timed out.");
    assertHidden(err, OPAQUE);
  });
});

describe("sandbox polling", () => {
  it("an abort during the polling delay is APIUserAbortError, not the caller's reason", async () => {
    const reason = { token: VENDOR_TOKEN };
    const { fetch, seen } = scripted(reply(200, { ...running, status: "creating" }));
    const controller = new AbortController();
    const waiting = client(fetch).sandboxes.waitRunning(SANDBOX, { interval: 60_000, signal: controller.signal });
    assert.ok(await eventually(() => seen.length === 1));
    // The first poll is answered at once; after it, the only listener left is the polling delay's.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    controller.abort(reason);
    const err = await within(waiting.catch((e: unknown) => e));
    assert.ok(err instanceof APIUserAbortError, String(err));
    assert.notEqual(err, reason);
    assertHidden(err, VENDOR_TOKEN);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });

  it("a signal aborted before the delay also gives APIUserAbortError", async () => {
    const controller = new AbortController();
    const fetch = async () => {
      controller.abort({ token: VENDOR_TOKEN });
      return reply(200, { ...running, status: "creating" });
    };
    const err = await client(fetch).sandboxes.waitRunning(SANDBOX, { interval: 60_000, signal: controller.signal }).catch((e: unknown) => e);
    assert.ok(err instanceof APIUserAbortError, String(err));
    assertHidden(err, VENDOR_TOKEN);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
});

function core(fetch: Fetch, timeout = 60_000): Core {
  return new Core({ apiKey: KEY, baseURL: "https://meadow.test", fetch, maxRetries: 0, timeout });
}

function streamRequest(body: ReadableStream<Uint8Array>): Request {
  return new Request("https://meadow.test/v1/x", { method: "PUT", body, duplex: "half" } as RequestInit);
}

describe("the request body", () => {
  it("a failing request-body stream is RequestBodyError, with the failure behind rawCause()", async () => {
    let calls = 0;
    const fetch = async () => {
      calls += 1;
      return reply(204);
    };
    const raw = new Error(`disk said ${OPAQUE}`);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(raw);
      },
    });
    const err = await within(core(fetch).send(streamRequest(body), { safe: true }).catch((e: unknown) => e));
    assert.ok(err instanceof RequestBodyError, String(err));
    assert.equal(err.message, "The request body could not be read.");
    assertHidden(err, OPAQUE);
    assert.equal(err.rawCause(), raw);
    assert.equal(calls, 0);
  });

  it("a slow request-body stream fails at the call's timeout", async () => {
    let calls = 0;
    let cancelled = false;
    const fetch = async () => {
      calls += 1;
      return reply(204);
    };
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => undefined),
      cancel() {
        cancelled = true;
      },
    });
    const started = Date.now();
    const err = await within(core(fetch, 100).send(streamRequest(body), { safe: true }).catch((e: unknown) => e));
    assert.ok(err instanceof APITimeoutError, String(err));
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
    assert.equal(calls, 0);
    assert.ok(await eventually(() => cancelled), "the body was not cancelled");
  });

  it("an abort while the request body is read is APIUserAbortError, and the listener is removed", async () => {
    const controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => undefined) });
    const sending = core(async () => reply(204)).send(streamRequest(body), { safe: true, signal: controller.signal });
    setTimeout(() => controller.abort({ token: VENDOR_TOKEN }), 20);
    const err = await within(sending.catch((e: unknown) => e));
    assert.ok(err instanceof APIUserAbortError, String(err));
    assertHidden(err, VENDOR_TOKEN);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });

  it("a cancel that fails after the timeout does not replace the timeout", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => undefined),
      cancel() {
        throw new Error(`cleanup said ${OPAQUE}`);
      },
    });
    const err = await within(core(async () => reply(204), 50).send(streamRequest(body), { safe: true }).catch((e: unknown) => e));
    assert.ok(err instanceof APITimeoutError, String(err));
    assertHidden(err, OPAQUE);
  });
});

describe("cleanup after a primary error", () => {
  function oversized(cancel: () => void | PromiseLike<void>): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(16));
      },
      pull: () => new Promise<void>(() => undefined),
      cancel,
    });
    return new Response(body, { status: 200, headers: { "content-type": "application/octet-stream" } });
  }

  it("a cancel that throws after the size limit leaves ResponseTooLargeError", async () => {
    const { fetch } = scripted(
      oversized(() => {
        throw new Error(`cleanup said ${OPAQUE}`);
      }),
    );
    const err = await within(client(fetch).sandboxes.downloadFile(SANDBOX, "/tmp/x", { maxBytes: 4 }).catch((e: unknown) => e));
    assert.ok(err instanceof ResponseTooLargeError, String(err));
    assertHidden(err, OPAQUE);
  });

  it("a cancel that never settles does not hold back ResponseTooLargeError", async () => {
    const { fetch } = scripted(oversized(() => new Promise<void>(() => undefined)));
    const err = await within(client(fetch).sandboxes.downloadFile(SANDBOX, "/tmp/x", { maxBytes: 4 }).catch((e: unknown) => e));
    assert.ok(err instanceof ResponseTooLargeError, String(err));
  });
});
