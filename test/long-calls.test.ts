import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { Socket } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Agent, type Dispatcher, ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { APIConnectionError, APITimeoutError, APIUserAbortError, Meadow } from "../src/index.js";
import { eventually, type LocalServer, rawServer } from "./helpers.js";

// Node.js's fetch stops waiting for response headers after 300 seconds, and
// for the next body chunk after 300 seconds. These tests scale that down:
// the global dispatcher's limits become 300 ms, and the server waits 2 seconds.
const RUNTIME_LIMIT_MS = 300;
const SERVER_WAIT_MS = 2000;
const KEY = "mdw_test_0000000000000000";

function json(socket: Socket, body: string): void {
  socket.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`);
}

function meadow(url: string): Meadow {
  return new Meadow({ apiKey: KEY, baseURL: url, maxRetries: 0 });
}

/** Installs a global dispatcher for each test of the suite, and puts the old one back after. */
function useGlobalDispatcher(make: () => Dispatcher): void {
  let saved: Dispatcher;
  beforeEach(() => {
    saved = getGlobalDispatcher();
    setGlobalDispatcher(make());
  });
  afterEach(() => setGlobalDispatcher(saved));
}

describe("a call longer than the global dispatcher's own limits", () => {
  useGlobalDispatcher(() => new Agent({ headersTimeout: RUNTIME_LIMIT_MS, bodyTimeout: RUNTIME_LIMIT_MS }));
  let server: LocalServer | undefined;
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  it("waits for headers up to its own timeout", async () => {
    server = await rawServer((socket) => {
      setTimeout(() => json(socket, '{"object":"pricing"}'), SERVER_WAIT_MS);
    });
    const pricing = await meadow(server.url).usage.getPricing({ timeout: 5000 });
    assert.equal((pricing as { object?: string }).object, "pricing");
  });

  it("reads a JSON body that pauses longer than the dispatcher's body limit", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n");
      socket.write('2\r\n{"\r\n');
      setTimeout(() => socket.end('12\r\nobject":"pricing"}\r\n0\r\n\r\n'), SERVER_WAIT_MS);
    });
    const pricing = await meadow(server.url).usage.getPricing({ timeout: 5000 });
    assert.equal((pricing as { object?: string }).object, "pricing");
  });

  it("reads a command stream that pauses longer than the dispatcher's body limit, within timeout_seconds", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n");
      const first = 'event: stdout\ndata: "a"\n\n';
      const exit = 'event: exit\ndata: {"exit_code":0}\n\n';
      socket.write(`${Buffer.byteLength(first).toString(16)}\r\n${first}\r\n`);
      setTimeout(() => socket.end(`${Buffer.byteLength(exit).toString(16)}\r\n${exit}\r\n0\r\n\r\n`), SERVER_WAIT_MS);
    });
    const stream = await meadow(server.url).sandboxes.execStream("sbx_0000000000000000000000a1", "x", { timeout_seconds: 10 });
    const events: string[] = [];
    for await (const event of stream) events.push(event.event);
    assert.deepEqual(events, ["stdout", "exit"]);
  });

  it("keeps the dispatcher's body limit on a download stream, so a dead connection still ends", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n");
      socket.write("5\r\nhello\r\n");
    });
    const stream = await meadow(server.url).sandboxes.downloadFileStream("sbx_0000000000000000000000a1", "/a.txt");
    await assert.rejects(new Response(stream).text(), (e: unknown) => e instanceof APIConnectionError);
  });

  it("still ends at its own timeout, as APITimeoutError", async () => {
    server = await rawServer(() => undefined);
    await assert.rejects(meadow(server.url).usage.getPricing({ timeout: 500 }), (e: unknown) => e instanceof APITimeoutError);
  });

  it("still ends a stream on abort()", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
      const part = 'event: stdout\ndata: "first"\n\n';
      socket.write(`${Buffer.byteLength(part).toString(16)}\r\n${part}\r\n`);
    });
    const stream = await meadow(server.url).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
    const events = stream[Symbol.asyncIterator]();
    assert.equal((await events.next()).value?.event, "stdout");
    const next = events.next().catch((e: unknown) => e);
    stream.abort();
    assert.ok((await next) instanceof APIUserAbortError);
    const open = server;
    assert.ok(await eventually(() => open.closed > 0), "the connection stayed open");
  });
});

describe("a global dispatcher the program installed", () => {
  const seen: Record<string, unknown>[] = [];
  class Marker extends Agent {
    override dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
      seen.push(options as unknown as Record<string, unknown>);
      return super.dispatch(options, handler);
    }
  }

  describe("such as a marker", () => {
    useGlobalDispatcher(() => new Marker());
    let server: LocalServer | undefined;
    afterEach(async () => {
      await server?.stop();
      server = undefined;
      seen.length = 0;
    });

    it("sends the call, with header and body limits from the call's deadline", async () => {
      server = await rawServer((socket) => json(socket, "{}"));
      await meadow(server.url).usage.getPricing({ timeout: 5000 });
      assert.equal(seen.length, 1);
      const { headersTimeout, bodyTimeout } = seen[0]!;
      assert.ok(typeof headersTimeout === "number" && headersTimeout > 5000 && headersTimeout <= 6000, String(headersTimeout));
      assert.equal(bodyTimeout, headersTimeout);
    });

    it("gives a blocking exec with no timeout_seconds the server's 600 seconds plus 30", async () => {
      server = await rawServer((socket) => json(socket, '{"exit_code":0,"stdout":"","stderr":"","timed_out":false}'));
      await meadow(server.url).sandboxes.exec("sbx_0000000000000000000000a1", "true");
      assert.equal(seen.length, 1);
      const { headersTimeout } = seen[0]!;
      assert.ok(typeof headersTimeout === "number" && headersTimeout > 630_000 && headersTimeout <= 631_000, String(headersTimeout));
    });
  });

  describe("such as a ProxyAgent", () => {
    let proxy: LocalServer | undefined;
    let proxied = false;
    beforeEach(async () => {
      proxied = false;
      proxy = await rawServer((socket) => {
        // The first data was the CONNECT request; the next is the call itself, through the tunnel.
        proxied = true;
        socket.once("data", () => json(socket, '{"object":"pricing"}'));
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      });
    });
    // After the proxy starts: hooks run in the order they are added.
    useGlobalDispatcher(() => new ProxyAgent(proxy!.url));
    afterEach(async () => {
      await proxy?.stop();
      proxy = undefined;
    });

    it("carries the call", async () => {
      // Nothing listens on the target's port: only the proxy can answer.
      const closed = await rawServer(() => undefined);
      await closed.stop();
      const pricing = await meadow(closed.url).usage.getPricing({ timeout: 5000 });
      assert.ok(proxied);
      assert.equal((pricing as { object?: string }).object, "pricing");
    });
  });

  it("is never replaced by loading the SDK", () => {
    // Loading the undici package sets the global dispatcher. The second check shows the test sees that.
    const afterImport = (specifier: string): string => {
      const script = `const key = Symbol.for("undici.globalDispatcher.1");
await import(${JSON.stringify(specifier)});
process.stdout.write(globalThis[key] === undefined ? "untouched" : "replaced");`;
      return execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    };
    assert.equal(afterImport(new URL("../src/index.js", import.meta.url).href), "untouched");
    assert.equal(afterImport(import.meta.resolve("undici")), "replaced");
  });
});

describe("undici's own timeout", () => {
  it("ends the call as APITimeoutError", async () => {
    const fetch = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) });
    };
    const c = new Meadow({ apiKey: KEY, baseURL: "https://meadow.test", fetch, maxRetries: 0 });
    await assert.rejects(c.usage.getPricing(), (e: unknown) => e instanceof APITimeoutError);
  });
});
