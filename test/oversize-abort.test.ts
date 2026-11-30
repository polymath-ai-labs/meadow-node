import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APIStatusError, ResponseTooLargeError } from "../src/index.js";
import { client, eventually, rawServer } from "./helpers.js";

// Cancelling a body's reader does not close the connection on every Node.js
// version: the undici in Node.js 22.0 keeps reading a chunked body after it.
// So a body the client stops reading must abort its request too.

/** A body that never ends: a 1 KiB chunk on each read. */
function endless(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(1024));
    },
  });
}

/** A fetch that answers with `status` and an endless body, and keeps each request's signal. */
function endlessFetch(status: number) {
  const signals: AbortSignal[] = [];
  const fetch = async (req: Request): Promise<Response> => {
    signals.push(req.signal);
    return new Response(endless(), { status, headers: { "content-type": "application/octet-stream" } });
  };
  return { fetch, signals };
}

describe("a body the client stops reading", () => {
  it("aborts the request of a download stream past maxBytes", async () => {
    const { fetch, signals } = endlessFetch(200);
    const stream = await client(fetch).sandboxes.downloadFileStream("sbx_0000000000000000000000a1", "/big", { maxBytes: 4096 });
    await assert.rejects(new Response(stream).arrayBuffer(), (e: unknown) => e instanceof ResponseTooLargeError);
    assert.equal(signals.length, 1);
    assert.ok(signals[0]!.aborted, "the request was not aborted");
  });

  it("aborts the request of an error body cut at 1 MiB", async () => {
    const { fetch, signals } = endlessFetch(500);
    await assert.rejects(client(fetch, { maxRetries: 0 }).sandboxes.downloadFile("sbx_0000000000000000000000a1", "/big"), (e: unknown) => e instanceof APIStatusError);
    assert.equal(signals.length, 1);
    assert.ok(signals[0]!.aborted, "the request was not aborted");
  });

  it("closes the connection of a download stream past maxBytes", async () => {
    const server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ntransfer-encoding: chunked\r\n\r\n");
      const chunk = `400\r\n${"x".repeat(1024)}\r\n`;
      const timer = setInterval(() => {
        if (socket.destroyed) clearInterval(timer);
        else socket.write(chunk);
      }, 5);
      socket.on("close", () => clearInterval(timer));
    });
    try {
      const meadow = client(undefined, { baseURL: server.url });
      const stream = await meadow.sandboxes.downloadFileStream("sbx_0000000000000000000000a1", "/big", { maxBytes: 4096 });
      await assert.rejects(new Response(stream).arrayBuffer(), (e: unknown) => e instanceof ResponseTooLargeError);
      assert.ok(await eventually(() => server.closed > 0), "the connection stayed open");
    } finally {
      await server.stop();
    }
  });
});
