import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { APIUserAbortError, Meadow } from "../src/index.js";
import { eventually, rawServer } from "./helpers.js";

// A garbage collection between the request and the abort used to cut the
// abort off: the signal reached fetch only through the Request, which the
// runtime follows through a weak reference. These tests force collections.
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

async function collect(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const KEY = "mdw_test_0000000000000000";

describe("an abort after a garbage collection", () => {
  it("ends a stream on abort() and closes its connection", async () => {
    const server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
      const part = 'event: stdout\ndata: "first"\n\n';
      socket.write(`${Buffer.byteLength(part).toString(16)}\r\n${part}\r\n`);
    });
    try {
      const stream = await new Meadow({ apiKey: KEY, baseURL: server.url }).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
      const events = stream[Symbol.asyncIterator]();
      assert.equal((await events.next()).value?.event, "stdout");
      await collect();
      const next = events.next().catch((e: unknown) => e);
      stream.abort();
      const result = await Promise.race([next, new Promise((resolve) => setTimeout(() => resolve("still waiting"), 1000))]);
      assert.ok(result instanceof APIUserAbortError, String(result));
      assert.ok(await eventually(() => server.closed > 0), "the connection stayed open");
    } finally {
      await server.stop();
    }
  });

  it("ends a call waiting for headers on the caller's signal", async () => {
    const server = await rawServer(() => undefined);
    try {
      const controller = new AbortController();
      const call = new Meadow({ apiKey: KEY, baseURL: server.url })
        .usage.getPricing({ signal: controller.signal, maxRetries: 0 })
        .catch((e: unknown) => e);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await collect();
      controller.abort();
      const result = await Promise.race([call, new Promise((resolve) => setTimeout(() => resolve("still waiting"), 1000))]);
      assert.ok(result instanceof APIUserAbortError, String(result));
      assert.ok(await eventually(() => server.closed > 0), "the connection stayed open");
    } finally {
      await server.stop();
    }
  });
});
