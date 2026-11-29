import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { APIUserAbortError, ExecStreamError, Meadow, type ExecEvent } from "../src/index.js";
import { client, eventually, rawServer, scripted } from "./helpers.js";

const KEY = "mdw_test_0000000000000000";

async function collect(stream: AsyncIterable<ExecEvent>): Promise<ExecEvent[]> {
  const out: ExecEvent[] = [];
  for await (const ev of stream) out.push(ev);
  return out;
}

async function run(text: string): Promise<unknown> {
  const { fetch } = scripted(new Response(text, { status: 200 }));
  const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
  return collect(stream).catch((e: unknown) => e);
}

describe("exit events", () => {
  const bad: [string, string][] = [
    ["a missing exit_code", "{}"],
    ["a null exit_code", '{"exit_code":null}'],
    ["a string exit_code", '{"exit_code":"0"}'],
    ["a fractional exit_code", '{"exit_code":1.5}'],
    ["a negative exit_code", '{"exit_code":-1}'],
    ["an exit_code over 255", '{"exit_code":256}'],
    ["null data", "null"],
    ["data that is not JSON", "exit"],
  ];
  for (const [label, data] of bad) {
    it(`end the stream with an error on ${label}`, async () => {
      const result = await run(`event: exit\ndata: ${data}\n\n`);
      assert.ok(result instanceof ExecStreamError, String(result));
      assert.match(result.message, /exit_code/);
    });
  }

  it("accept 0 and 255", async () => {
    for (const code of [0, 255]) {
      const events = (await run(`event: exit\ndata: {"exit_code":${code}}\n\n`)) as ExecEvent[];
      assert.deepEqual(events, [{ event: "exit", exit_code: code, timed_out: false }]);
    }
  });
});

describe("output events", () => {
  it("keep data readable and print only its length", async () => {
    const events = (await run('event: stdout\ndata: "secret output"\n\nevent: exit\ndata: {"exit_code":0}\n\n')) as ExecEvent[];
    const out = events[0]!;
    assert.equal(out.event, "stdout");
    assert.equal(out.event === "stdout" ? out.data : "", "secret output");
    for (const text of [inspect(out), inspect(events, { depth: 10 }), JSON.stringify(out), JSON.stringify(events)]) {
      assert.ok(!text.includes("secret output"), text);
    }
    assert.match(JSON.stringify(out), /\[13 characters\]/);
  });
});

describe("a blocked body read ends on cancel", () => {
  async function stalled() {
    return rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
      const part = 'event: stdout\ndata: "first"\n\n';
      socket.write(`${Buffer.byteLength(part).toString(16)}\r\n${part}\r\n`);
    });
  }

  it("on abort()", async () => {
    const server = await stalled();
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url });
      const stream = await c.sandboxes.execStream("sbx_0000000000000000000000a1", "x");
      const seen: string[] = [];
      const done = (async () => {
        for await (const event of stream) seen.push(event.event);
      })().catch((e: unknown) => e);
      assert.ok(await eventually(() => seen.length === 1));
      const started = Date.now();
      stream.abort();
      const result = await done;
      assert.ok(Date.now() - started < 1000);
      assert.ok(result instanceof APIUserAbortError, String(result));
      assert.ok(await eventually(() => server.closed > 0));
    } finally {
      await server.stop();
    }
  });

  it("on break", async () => {
    const server = await stalled();
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url });
      const stream = await c.sandboxes.execStream("sbx_0000000000000000000000a1", "x");
      const started = Date.now();
      for await (const event of stream) {
        assert.equal(event.event, "stdout");
        break;
      }
      assert.ok(Date.now() - started < 1000);
      assert.ok(await eventually(() => server.closed > 0));
    } finally {
      await server.stop();
    }
  });

  it("on the caller's signal", async () => {
    const server = await stalled();
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url });
      const controller = new AbortController();
      const stream = await c.sandboxes.execStream("sbx_0000000000000000000000a1", "x", {}, { signal: controller.signal });
      const seen: string[] = [];
      const done = (async () => {
        for await (const event of stream) seen.push(event.event);
      })().catch((e: unknown) => e);
      assert.ok(await eventually(() => seen.length === 1));
      const started = Date.now();
      controller.abort();
      const result = await done;
      assert.ok(Date.now() - started < 1000);
      assert.ok(result instanceof APIUserAbortError, String(result));
      assert.ok(await eventually(() => server.closed > 0));
    } finally {
      await server.stop();
    }
  });
});
