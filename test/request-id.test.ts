import assert from "node:assert/strict";
import { inspect } from "node:util";
import { describe, it } from "node:test";
import { client, json, reply, scripted } from "./helpers.js";

const running = json("sandbox-running.json") as Record<string, unknown>;
const ID = { "x-request-id": "req_0000000000000000000000r1" };

describe("request id on a successful call", () => {
  it("is on a plain object, readable and left out of JSON and console output", async () => {
    const { fetch } = scripted(reply(200, { id: "key_0000000000000000000000k1", project_id: "prj_0000000000000000000000p1", created_at: "2026-01-01T00:00:00Z" }, ID));
    const key = await client(fetch).keys.get("key_0000000000000000000000k1");
    assert.equal(key._request_id, "req_0000000000000000000000r1");
    assert.ok(!JSON.stringify(key).includes("req_"));
    assert.ok(!inspect(key).includes("req_"));
    assert.ok(!Object.keys(key).includes("_request_id"));
  });

  it("is on a build context, which is sent and read outside openapi-fetch", async () => {
    const { fetch } = scripted(reply(201, { id: "bctx_0000000000000000000000c1", object: "build_context" }, ID));
    const context = await client(fetch).images.createBuildContext(new Uint8Array([0x1f, 0x8b]));
    assert.equal(context._request_id, "req_0000000000000000000000r1");
    assert.ok(!JSON.stringify(context).includes("req_"));
  });

  it("is null when the answer has no x-request-id", async () => {
    const { fetch } = scripted(reply(200, { id: "key_0000000000000000000000k1" }));
    const key = await client(fetch).keys.getCurrent();
    assert.equal(key._request_id, null);
  });

  it("is on a Sandbox and follows refresh and waitRunning", async () => {
    const { fetch } = scripted(
      reply(202, { ...running, status: "creating" }, ID),
      reply(200, running, { "x-request-id": "req_0000000000000000000000r2" }),
      reply(200, running, { "x-request-id": "req_0000000000000000000000r3" }),
    );
    const sandbox = await client(fetch).sandboxes.create({ image: "python:3.12-slim" });
    assert.equal(sandbox._request_id, "req_0000000000000000000000r1");
    await sandbox.refresh();
    assert.equal(sandbox._request_id, "req_0000000000000000000000r2");
    await sandbox.waitRunning({ interval: 1 });
    assert.equal(sandbox._request_id, "req_0000000000000000000000r3");
    assert.deepEqual(sandbox.toJSON(), running);
  });

  it("is on each list page and on a command result", async () => {
    const { fetch } = scripted(
      reply(200, { object: "list", data: [running], has_more: false, next_cursor: null }, ID),
      reply(200, json("exec-result.json"), { "x-request-id": "req_0000000000000000000000r2" }),
    );
    const c = client(fetch);
    const page = await c.sandboxes.list();
    assert.equal(page._request_id, "req_0000000000000000000000r1");
    // An item of a page carries no id of its own: the page has it.
    assert.equal(page.data[0]!._request_id, null);
    const out = await page.data[0]!.exec("true");
    assert.equal(out._request_id, "req_0000000000000000000000r2");
  });
});
