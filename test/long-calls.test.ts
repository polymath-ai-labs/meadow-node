import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { Socket } from "node:net";
import { after, afterEach, before, describe, it } from "node:test";
import { Agent, type Dispatcher, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { APITimeoutError, APIUserAbortError, Meadow } from "../src/index.js";
import { fetchWithDeadline } from "../src/dispatcher.js";
import { eventually, type LocalServer, rawServer } from "./helpers.js";

// Node.js's fetch stops waiting for response headers after 300 seconds, and
// for the next body chunk after 300 seconds. These tests scale that down:
// the runtime's own limits become 300 ms, and the server waits 2 seconds.
const RUNTIME_LIMIT_MS = 300;
const SERVER_WAIT_MS = 2000;

function json(socket: Socket, body: string): void {
  socket.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`);
}

function meadow(server: LocalServer): Meadow {
  return new Meadow({ apiKey: "mdw_test_0000000000000000", baseURL: server.url, maxRetries: 0 });
}

describe("a call longer than the runtime fetch's own limits", () => {
  let saved: Dispatcher;
  before(() => {
    saved = getGlobalDispatcher();
    setGlobalDispatcher(new Agent({ headersTimeout: RUNTIME_LIMIT_MS, bodyTimeout: RUNTIME_LIMIT_MS }));
  });
  after(() => setGlobalDispatcher(saved));

  let server: LocalServer | undefined;
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  it("waits for headers up to its own timeout", async () => {
    server = await rawServer((socket) => {
      setTimeout(() => json(socket, '{"object":"pricing"}'), SERVER_WAIT_MS);
    });
    const pricing = await meadow(server).usage.getPricing({ timeout: 5000 });
    assert.equal((pricing as { object?: string }).object, "pricing");
  });

  it("reads a JSON body that pauses longer than the runtime's body limit", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n");
      socket.write('2\r\n{"\r\n');
      setTimeout(() => socket.end('12\r\nobject":"pricing"}\r\n0\r\n\r\n'), SERVER_WAIT_MS);
    });
    const pricing = await meadow(server).usage.getPricing({ timeout: 5000 });
    assert.equal((pricing as { object?: string }).object, "pricing");
  });

  it("reads a streamed download that pauses longer than the runtime's body limit", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n");
      socket.write("5\r\nhello\r\n");
      setTimeout(() => socket.end("6\r\n world\r\n0\r\n\r\n"), SERVER_WAIT_MS);
    });
    const stream = await meadow(server).sandboxes.downloadFileStream("sbx_1", "/a.txt");
    assert.equal(await new Response(stream).text(), "hello world");
  });

  it("still ends a stream on abort() in a program that loaded undici itself", async () => {
    server = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
      const part = 'event: stdout\ndata: "first"\n\n';
      socket.write(`${Buffer.byteLength(part).toString(16)}\r\n${part}\r\n`);
    });
    const stream = await meadow(server).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
    const events = stream[Symbol.asyncIterator]();
    assert.equal((await events.next()).value?.event, "stdout");
    const next = events.next().catch((e: unknown) => e);
    stream.abort();
    assert.ok((await next) instanceof APIUserAbortError);
    const open = server;
    assert.ok(await eventually(() => open.closed > 0), "the connection stayed open");
  });

  it("still ends at its own timeout, as APITimeoutError", async () => {
    server = await rawServer(() => undefined);
    await assert.rejects(meadow(server).usage.getPricing({ timeout: 500 }), (e: unknown) => e instanceof APITimeoutError);
  });
});

describe("undici's own timeout", () => {
  it("ends the call as APITimeoutError", async () => {
    const fetch = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) });
    };
    const c = new Meadow({ apiKey: "mdw_test_0000000000000000", baseURL: "https://meadow.test", fetch, maxRetries: 0 });
    await assert.rejects(c.usage.getPricing(), (e: unknown) => e instanceof APITimeoutError);
  });
});

describe("loading the SDK", () => {
  // The runtime sets its own dispatcher the first time a fetch global such
  // as Headers is used. Loading the undici package sets undici's instead, so
  // the check runs right after the import, before anything uses fetch.
  function afterImport(specifier: string): string {
    const script = `const key = Symbol.for("undici.globalDispatcher.1");
await import(${JSON.stringify(specifier)});
process.stdout.write(globalThis[key] === undefined ? "untouched" : "replaced");`;
    return execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  }

  it("leaves the runtime's process-wide fetch dispatcher alone", () => {
    assert.equal(afterImport(new URL("../src/index.js", import.meta.url).href), "untouched");
  });

  it("would show a replaced dispatcher: loading the undici package replaces it", () => {
    assert.equal(afterImport(import.meta.resolve("undici")), "replaced");
  });
});

describe("fetchWithDeadline", () => {
  let server: LocalServer | undefined;
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  it("gives each request header and body limits from its own deadline, over the agent's", async () => {
    server = await rawServer((socket) => {
      setTimeout(() => json(socket, "{}"), SERVER_WAIT_MS);
    });
    const agent = new Agent({ headersTimeout: RUNTIME_LIMIT_MS, bodyTimeout: RUNTIME_LIMIT_MS });
    try {
      const response = await fetchWithDeadline(new Request(server.url), 5000, false, agent);
      assert.equal(await response.text(), "{}");
    } finally {
      await agent.close();
    }
  });

  it("without a deadline that long, the agent's limit applies", async () => {
    server = await rawServer((socket) => {
      setTimeout(() => json(socket, "{}"), SERVER_WAIT_MS);
    });
    const agent = new Agent({ headersTimeout: RUNTIME_LIMIT_MS, bodyTimeout: RUNTIME_LIMIT_MS });
    try {
      await assert.rejects(globalThis.fetch(new Request(server.url), { dispatcher: agent } as RequestInit), (e: unknown) => {
        const code = (e as { cause?: { code?: string } }).cause?.code;
        return code === "UND_ERR_HEADERS_TIMEOUT";
      });
    } finally {
      await agent.close();
    }
  });
});
