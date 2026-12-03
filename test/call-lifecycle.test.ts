import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import {
  APIConnectionError,
  APITimeoutError,
  InternalServerError,
  Meadow,
  MeadowError,
  SandboxFailedError,
  type ExecEvent,
} from "../src/index.js";
import { client, json, reply, scripted } from "./helpers.js";

const KEY = "mdw_test_0000000000000000";
const running = json("sandbox-running.json") as Record<string, unknown>;

function leaky(): Error {
  const inner = Object.assign(new Error(`upstream said Authorization: Bearer ${KEY}`), { code: "ECONNRESET" });
  return new TypeError(`read failed for ${KEY}`, { cause: inner });
}

function shown(err: unknown): string[] {
  const e = err as Error;
  return [e.message, String(e), inspect(e, { depth: 10, showHidden: true }), e.stack ?? "", JSON.stringify(e)];
}

function failingBody(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("partial"));
    },
    pull(controller) {
      controller.error(leaky());
    },
  });
}

describe("download read errors", () => {
  it("a buffered download that fails mid-read is a sanitized connection error", async () => {
    const { fetch } = scripted(new Response(failingBody(), { status: 200 }));
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.downloadFile("sbx_0000000000000000000000a1", "/tmp/x").catch((e: unknown) => e);
    assert.ok(err instanceof APIConnectionError, String(err));
    for (const text of shown(err)) assert.ok(!text.includes(KEY), text);
    assert.ok(err.rawCause() instanceof Error);
  });

  it("a streamed download that fails mid-read is a sanitized connection error", async () => {
    const { fetch } = scripted(new Response(failingBody(), { status: 200 }));
    const stream = await client(fetch).sandboxes.downloadFileStream("sbx_0000000000000000000000a1", "/tmp/x");
    const reader = stream.getReader();
    let err: unknown;
    try {
      for (;;) if ((await reader.read()).done) break;
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof APIConnectionError, String(err));
    assert.equal(err.message, "The download connection was reset.");
    for (const text of shown(err)) assert.ok(!text.includes(KEY), text);
    assert.equal((err.rawCause() as Error).message, `read failed for ${KEY}`);
  });
});

describe("one deadline for the whole call", () => {
  it("three 503 retries whose waits and reads pass the timeout end with the timeout error at about the timeout", async () => {
    const restarting = () =>
      reply(503, { error: { type: "unavailable", code: "server_restarting", message: "restarting" } }, { "retry-after": "0.15", "x-should-retry": "true" });
    const { fetch, seen } = scripted(restarting(), restarting(), restarting(), restarting());
    const started = Date.now();
    const err = await client(fetch, { timeout: 300, maxRetries: 3 }).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    const elapsed = Date.now() - started;
    assert.ok(err instanceof APITimeoutError, String(err));
    assert.ok(elapsed >= 250 && elapsed < 600, `ended after ${elapsed} ms`);
    assert.ok(seen.length <= 3, `sent ${seen.length} times`);
  });

  it("a slow error body counts against the same deadline", async () => {
    const fetch = async (req: Request): Promise<Response> => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const timer = setInterval(() => controller.enqueue(new TextEncoder().encode(" ")), 20);
          req.signal.addEventListener("abort", () => {
            clearInterval(timer);
            controller.error(req.signal.reason);
          });
        },
      });
      return new Response(body, { status: 500 });
    };
    const started = Date.now();
    const err = await client(fetch, { timeout: 200, maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof APITimeoutError, String(err));
    assert.ok(Date.now() - started < 600);
  });

  it("an error answer within the deadline is still the status error", async () => {
    const { fetch } = scripted(reply(500, { error: { type: "internal", message: "x" } }));
    await assert.rejects(client(fetch, { maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1"), InternalServerError);
  });
});

describe("only the base URL's origin is shown", () => {
  it("in inspect and JSON of a client whose base URL path holds a token", () => {
    const token = "mdw_0000000000000000";
    const c = new Meadow({ apiKey: KEY, baseURL: `https://gateway.example/${token}/meadow/` });
    assert.equal(c.baseURL, `https://gateway.example/${token}/meadow`);
    for (const text of [inspect(c), inspect(c, { depth: 10, showHidden: true }), JSON.stringify(c), String(inspect({ c }))]) {
      assert.ok(!text.includes(token), text);
      assert.ok(!text.includes(KEY), text);
    }
    assert.equal(JSON.parse(JSON.stringify(c)).baseURL, "https://gateway.example");
  });

  it("errors never repeat an id", async () => {
    const id = "sbx_secret\u0000value";
    const { fetch } = scripted();
    const err = await client(fetch).sandboxes.get(id).catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, 'sandboxId must be 1 to 256 characters of letters, digits, ".", "_", ":" and "-", and not "." or "..".');
    const portErr = await client(fetch).sandboxes.getPortAccess("sbx_0000000000000000000000a1", 70000).catch((e: unknown) => e);
    assert.ok(portErr instanceof MeadowError);
    assert.ok(!portErr.message.includes("70000"));
  });

  it("a sandbox wait failure names the id the server sent, and a timeout names no id", async () => {
    const id = "sbx_0000000000000000000000a1";
    const { fetch } = scripted(reply(200, { ...running, id: "sbx_from_server\u0000x", status: "failed", failure_reason: "image_pull_failed" }));
    const err = await client(fetch).sandboxes.waitRunning(id).catch((e: unknown) => e);
    assert.ok(err instanceof SandboxFailedError);
    assert.equal(err.message, "sandbox sbx_from_server\\u0000x failed: image_pull_failed");
    assert.ok(!err.message.includes(id), err.message);
    const slow = scripted(reply(200, { ...running, status: "creating" }));
    const late = await client(slow.fetch).sandboxes.waitRunning(id, { timeout: 1 }).catch((e: unknown) => e);
    assert.ok(late instanceof MeadowError);
    assert.ok(!late.message.includes(id), late.message);
  });
});

describe("abort listeners on a long-lived signal", () => {
  it("are all removed after 1000 calls, downloads and streams that finish, fail or are cancelled", { timeout: 60_000 }, async () => {
    const fetch = async (req: Request): Promise<Response> => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/exec")) {
        return new Response('event: stdout\ndata: "x"\n\nevent: exit\ndata: {"exit_code":0}\n\n', { status: 200 });
      }
      if (url.pathname.endsWith("/files")) return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      if (url.pathname.endsWith("/sbx_0000000000000000000000f1")) return reply(404, { error: { type: "not_found", message: "x" } });
      return reply(200, running);
    };
    const c = client(fetch);
    const controller = new AbortController();
    const signal = controller.signal;
    const id = "sbx_0000000000000000000000a1";
    for (let i = 0; i < 1000; i++) {
      switch (i % 6) {
        case 0:
          await c.sandboxes.get(id, { signal });
          break;
        case 1:
          await c.sandboxes.downloadFile(id, "/tmp/x", { signal });
          break;
        case 2: {
          const stream = await c.sandboxes.downloadFileStream(id, "/tmp/x", { signal });
          await new Response(stream).arrayBuffer();
          break;
        }
        case 3: {
          const stream = await c.sandboxes.downloadFileStream(id, "/tmp/x", { signal });
          await stream.cancel();
          break;
        }
        case 4: {
          const events: ExecEvent[] = [];
          for await (const event of await c.sandboxes.execStream(id, "true", {}, { signal })) events.push(event);
          assert.equal(events.at(-1)?.event, "exit");
          break;
        }
        default:
          await assert.rejects(c.sandboxes.get("sbx_0000000000000000000000f1", { signal }));
      }
    }
    assert.equal(getEventListeners(signal, "abort").length, 0);
  });
});
