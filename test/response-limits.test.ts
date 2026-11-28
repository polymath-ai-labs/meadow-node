import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import { APIConnectionTimeoutError, Meadow, ResponseTooLargeError } from "../src/index.js";
import { client, eventually, rawServer, scripted } from "./helpers.js";

const KEY = "mdw_test_0000000000000000";

function head(lines: string[]): string {
  return `HTTP/1.1 200 OK\r\n${lines.join("\r\n")}\r\nconnection: close\r\n\r\n`;
}

describe("response size limits", () => {
  it("a chunked JSON body with no length over the limit is cut and reported", async () => {
    const server = await rawServer((socket) => {
      socket.write(head(["content-type: application/json", "transfer-encoding: chunked"]));
      const chunk = `{"pad":"${"a".repeat(4096)}`;
      socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
      const timer = setInterval(() => {
        if (socket.destroyed) return clearInterval(timer);
        const more = "a".repeat(4096);
        socket.write(`${more.length.toString(16)}\r\n${more}\r\n`);
      }, 5);
      socket.on("close", () => clearInterval(timer));
    });
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url, maxResponseBytes: 16 * 1024, maxRetries: 0 });
      const err = await c.sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
      assert.ok(err instanceof ResponseTooLargeError, String(err));
      assert.match(err.message, /larger than 16384 bytes/);
      assert.ok(await eventually(() => server.closed > 0), "the connection stayed open");
    } finally {
      await server.stop();
    }
  });

  it("a content-length smaller than the body reads no more than the declared length", async () => {
    const body = JSON.stringify({ id: "sbx_0000000000000000000000a1", status: "running" });
    const server = await rawServer((socket) => {
      socket.write(head(["content-type: application/json", `content-length: ${body.length}`]));
      socket.write(body + "x".repeat(64 * 1024));
      socket.end();
    });
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url, maxResponseBytes: 1024, maxRetries: 0 });
      const sandbox = await c.sandboxes.get("sbx_0000000000000000000000a1");
      assert.equal(sandbox.status, "running");
    } finally {
      await server.stop();
    }
  });

  it("a content-length over the limit fails before the body is read", async () => {
    const { fetch } = scripted(new Response("{}", { status: 200, headers: { "content-type": "application/json", "content-length": "999999" } }));
    await assert.rejects(client(fetch, { maxResponseBytes: 1024 }).sandboxes.get("sbx_0000000000000000000000a1"), ResponseTooLargeError);
  });

  it("a gzip body that expands past the limit is counted after decompression", async () => {
    const compressed = gzipSync(Buffer.from(JSON.stringify({ pad: "a".repeat(256 * 1024) })));
    assert.ok(compressed.length < 16 * 1024);
    const server = await rawServer((socket) => {
      socket.write(head(["content-type: application/json", "content-encoding: gzip", `content-length: ${compressed.length}`]));
      socket.write(compressed);
      socket.end();
    });
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url, maxResponseBytes: 16 * 1024, maxRetries: 0 });
      await assert.rejects(c.sandboxes.get("sbx_0000000000000000000000a1"), ResponseTooLargeError);
    } finally {
      await server.stop();
    }
  });

  it("a slow drip that beats each read but not the total deadline times out", async () => {
    const server = await rawServer((socket) => {
      socket.write(head(["content-type: application/json", "transfer-encoding: chunked"]));
      const timer = setInterval(() => {
        if (socket.destroyed) return clearInterval(timer);
        socket.write("1\r\n \r\n");
      }, 20);
      socket.on("close", () => clearInterval(timer));
    });
    try {
      const c = new Meadow({ apiKey: KEY, baseURL: server.url, timeout: 300, maxRetries: 0 });
      const started = Date.now();
      await assert.rejects(c.sandboxes.get("sbx_0000000000000000000000a1"), APIConnectionTimeoutError);
      assert.ok(Date.now() - started < 2000);
    } finally {
      await server.stop();
    }
  });

  it("a download over maxDownloadBytes is cut, and the stream form is limited too", async () => {
    const big = new Uint8Array(64 * 1024);
    const a = scripted(new Response(big, { status: 200, headers: { "content-type": "application/octet-stream" } }));
    await assert.rejects(
      client(a.fetch, { maxDownloadBytes: 1024 }).sandboxes.downloadFile("sbx_0000000000000000000000a1", "/tmp/x"),
      ResponseTooLargeError,
    );
    const b = scripted(new Response(big, { status: 200, headers: { "content-type": "application/octet-stream" } }));
    const stream = await client(b.fetch).sandboxes.downloadFileStream("sbx_0000000000000000000000a1", "/tmp/x", { maxBytes: 1024 });
    const reader = stream.getReader();
    await assert.rejects(
      (async () => {
        for (;;) if ((await reader.read()).done) break;
      })(),
      ResponseTooLargeError,
    );
  });

  it("a download within the limit is returned whole, and streams without buffering", async () => {
    const data = new TextEncoder().encode("hello\n");
    const a = scripted(new Response(data, { status: 200 }));
    assert.equal(new TextDecoder().decode(await client(a.fetch).sandboxes.downloadFile("sbx_0000000000000000000000a1", "/tmp/x")), "hello\n");
    const b = scripted(new Response(data, { status: 200 }));
    const stream = await client(b.fetch).sandboxes.downloadFileStream("sbx_0000000000000000000000a1", "/tmp/x");
    assert.equal(await new Response(stream).text(), "hello\n");
  });
});
