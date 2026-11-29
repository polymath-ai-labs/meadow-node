import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExecStreamError, MeadowError, NotFoundError, Sandbox, type ExecEvent } from "../src/index.js";
import { client, fixture, json, reply, scripted } from "./helpers.js";

const running = json("sandbox-running.json") as Record<string, unknown>;

function sse(text: string): Response {
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function collect(stream: AsyncIterable<ExecEvent>): Promise<ExecEvent[]> {
  const out: ExecEvent[] = [];
  for await (const ev of stream) out.push(ev.event === "exit" ? ev : { event: ev.event, data: ev.data });
  return out;
}

describe("sandbox object", () => {
  it("has the API fields and acts on its own id", async () => {
    const { fetch, seen } = scripted(reply(202, running), reply(200, json("exec-result.json")), reply(204));
    const c = client(fetch);
    const sandbox = await c.sandboxes.create({ image: "python:3.12-slim", timeout_seconds: 600, wait: true });
    assert.ok(sandbox instanceof Sandbox);
    assert.equal(sandbox.id, "sbx_0000000000000000000000a1");
    assert.equal(sandbox.status, "running");
    const out = await sandbox.exec("python --version");
    assert.match(out.stdout, /hello from the sandbox/);
    assert.equal(await sandbox.delete(), null);
    assert.equal(seen[1]!.url.pathname, "/v1/sandboxes/sbx_0000000000000000000000a1/exec");
    assert.equal(seen[2]!.method, "DELETE");
    assert.deepEqual(sandbox.toJSON(), running);
  });

  it("deletes itself at the end of an await using block", async () => {
    const { fetch, seen } = scripted(reply(202, running), reply(404, { error: { type: "not_found", message: "gone" } }));
    const c = client(fetch);
    {
      await using sandbox = await c.sandboxes.create({ image: "python:3.12-slim" });
      assert.equal(sandbox.id, "sbx_0000000000000000000000a1");
    }
    assert.equal(seen[1]!.method, "DELETE");
  });

  it("returns the sandbox when the vendor is slow to delete", async () => {
    const { fetch } = scripted(reply(202, { ...running, status: "terminating" }));
    const left = await client(fetch).sandboxes.delete("sbx_0000000000000000000000a1");
    assert.equal(left?.status, "terminating");
  });

  it("uploads and downloads bytes", async () => {
    const { fetch, seen } = scripted(reply(204), new Response("hello\n", { status: 200, headers: { "content-type": "application/octet-stream" } }));
    const c = client(fetch);
    await c.sandboxes.uploadFile("sbx_0000000000000000000000a1", "/tmp/a b.txt", "hello\n");
    const bytes = await c.sandboxes.downloadFile("sbx_0000000000000000000000a1", "/tmp/a b.txt");
    assert.equal(new TextDecoder().decode(bytes), "hello\n");
    assert.equal(seen[0]!.method, "PUT");
    assert.equal(seen[0]!.url.searchParams.get("path"), "/tmp/a b.txt");
    assert.equal(seen[0]!.headers.get("content-type"), "application/octet-stream");
    assert.equal(seen[0]!.body, "hello\n");
  });

  it("refreshes and waits until running", async () => {
    const { fetch } = scripted(reply(200, { ...running, status: "creating" }), reply(200, running));
    const s = await client(fetch).sandboxes.waitRunning("sbx_0000000000000000000000a1", { interval: 1 });
    assert.equal(s.status, "running");
  });

  it("ends the wait at its timeout when a poll stalls", async () => {
    const stalled = (req: Request) =>
      new Promise<Response>((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true }));
    const started = Date.now();
    const err = await client(stalled).sandboxes.waitRunning("sbx_0000000000000000000000a1", { timeout: 200 }).catch((e: unknown) => e);
    const took = Date.now() - started;
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, "The sandbox was still creating when the wait ended.");
    assert.ok(took < 2_000, `the wait took ${took} ms`);
  });

  it("does not poll again after the timeout, so a sandbox that runs later is not reported running", async () => {
    const { fetch, seen } = scripted(reply(200, { ...running, status: "creating" }), reply(200, running));
    const started = Date.now();
    const err = await client(fetch)
      .sandboxes.waitRunning("sbx_0000000000000000000000a1", { timeout: 150, interval: 60_000 })
      .catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, "The sandbox was still creating when the wait ended.");
    assert.equal(seen.length, 1);
    assert.ok(Date.now() - started < 2_000);
  });

  it("fails the wait when the sandbox failed", async () => {
    const { fetch } = scripted(reply(200, { ...running, status: "failed", failure_reason: "image not found" }));
    await assert.rejects(client(fetch).sandboxes.waitRunning("sbx_0000000000000000000000a1"), /failed: image not found/);
  });

  it("a NotFoundError from the server is typed", async () => {
    const { fetch } = scripted(reply(404, { error: { type: "not_found", code: "sandbox_not_found", message: "no such sandbox" } }));
    await assert.rejects(client(fetch).sandboxes.get("sbx_0000000000000000000000a1"), NotFoundError);
  });
});

describe("streamed exec", () => {
  it("yields output chunks and the exit", async () => {
    const { fetch, seen } = scripted(sse(fixture("exec-stream.txt")));
    const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "make test");
    assert.deepEqual(await collect(stream), [
      { event: "stdout", data: "line 1\n" },
      { event: "stdout", data: "line 2\n" },
      { event: "stderr", data: "warn\n" },
      { event: "exit", exit_code: 2, timed_out: false },
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { command: "make test", stream: true });
    assert.equal(seen[0]!.headers.get("accept"), "text/event-stream");
  });

  it("reads events split across chunks and CRLF line ends", async () => {
    const parts = ['event: stdout\r\ndata: "a', 'b\\n"\r\n\r\nevent: ex', 'it\r\ndata: {"exit_code":0,"timed_out":true}\r\n\r\n'];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const p of parts) controller.enqueue(new TextEncoder().encode(p));
        controller.close();
      },
    });
    const { fetch } = scripted(new Response(body, { status: 200 }));
    const events = await collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x"));
    assert.deepEqual(events, [
      { event: "stdout", data: "ab\n" },
      { event: "exit", exit_code: 0, timed_out: true },
    ]);
  });

  it("throws on an error event", async () => {
    const text = 'event: stdout\ndata: "x"\n\nevent: error\ndata: {"error":{"type":"unavailable","code":"server_restarting","message":"restarting"},"request_id":"req_000000000000000000000003"}\n\n';
    const { fetch } = scripted(sse(text));
    const err = await collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x")).catch((e: unknown) => e);
    assert.ok(err instanceof ExecStreamError);
    assert.equal(err.code, "server_restarting");
    assert.equal(err.requestID, "req_000000000000000000000003");
  });

  it("throws when the stream ends without exit", async () => {
    const { fetch } = scripted(sse('event: stdout\ndata: "x"\n\n'));
    await assert.rejects(collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x")), ExecStreamError);
  });

  it("is never sent again once it has started", async () => {
    const { fetch, seen } = scripted(reply(502, { error: { type: "provider_error", message: "x" } }, { "retry-after": "0" }));
    await assert.rejects(client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x"));
    assert.equal(seen.length, 1);
  });
});
