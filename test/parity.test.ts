import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as meadow from "../src/index.js";
import { APIStatusError, type ExecEvent } from "../src/index.js";
import { client, reply, scripted } from "./helpers.js";

// The same four cases are in the Python and Go SDKs' tests, so the message
// and the text of a status error are the same in every Meadow SDK.
describe("status error text", () => {
  const cases: { status: number; body: unknown; headers: Record<string, string>; message: string; text: string }[] = [
    {
      status: 404,
      body: { error: { type: "not_found", code: "sandbox_not_found", message: "no such sandbox" }, request_id: "req_123" },
      headers: {},
      message: "no such sandbox",
      text: "404 sandbox_not_found: no such sandbox (request_id: req_123)",
    },
    {
      status: 409,
      body: { error: { type: "conflict", message: "sandbox is not running" } },
      headers: { "x-request-id": "req_9" },
      message: "sandbox is not running",
      text: "409: sandbox is not running (request_id: req_9)",
    },
    {
      status: 500,
      body: { error: { type: "api_error", code: "internal_error", message: "boom" } },
      headers: {},
      message: "boom",
      text: "500 internal_error: boom",
    },
    {
      status: 502,
      body: { error: { type: "api_error" } },
      headers: {},
      message: "",
      text: "502: (no message)",
    },
  ];
  for (const c of cases) {
    it(`reads ${c.text}`, async () => {
      const { fetch } = scripted(reply(c.status, c.body, c.headers));
      const err = await client(fetch, { maxRetries: 0 })
        .images.get("img_0000000000000000000000i1")
        .catch((e: unknown) => e);
      assert.ok(err instanceof APIStatusError);
      assert.equal(err.message, c.message);
      assert.equal(String(err), `${err.name}: ${c.text}`);
      assert.equal(err.toString(), `${err.name}: ${c.text}`);
      assert.equal(err.stack?.split("\n")[0], `${err.name}: ${c.text}`);
    });
  }

  it("cuts the server message, never the request id", async () => {
    const { fetch } = scripted(reply(400, { error: { code: "too_long", message: "x".repeat(2000) }, request_id: "req_long" }));
    const err = await client(fetch).images.get("img_0000000000000000000000i1").catch((e: unknown) => e);
    assert.ok(err instanceof APIStatusError);
    assert.equal(err.message.length, 500);
    assert.ok(String(err).startsWith("BadRequestError: 400 too_long: xxx"));
    assert.ok(String(err).endsWith(" (request_id: req_long)"));
  });
});

describe("one name per operation", () => {
  it("has one name per operation, with no alias such as createSsh, retrieve or current", () => {
    const c = client(async () => reply(200, {}));
    const has = (o: object, name: string) => typeof (o as Record<string, unknown>)[name] === "function";
    assert.ok(has(c.sandboxes, "update"));
    assert.ok(has(c.sandboxes, "createSSHAccess"));
    assert.ok(!has(c.sandboxes, "createSsh"));
    assert.ok(!has(c.sandboxes, "retrieve"));
    assert.ok(has(c.sandboxes, "waitRunning"));
    assert.ok(has(c.images, "createBuildContext"));
    assert.ok(!has(c.images, "uploadBuildContext"));
    assert.ok(has(c.keys, "getCurrent"));
    assert.ok(!has(c.keys, "current"));
    for (const name of ["get", "set", "delete", "getProject", "setProject", "deleteProject"]) assert.ok(has(c.budgets, name), name);
  });

  it("uses the release names, the same in every Meadow SDK, and not the old ones", () => {
    const c = client(async () => reply(200, {}));
    const has = (o: object, name: string) => typeof (o as Record<string, unknown>)[name] === "function";
    const renamed: [object, string, string][] = [
      [c.sandboxes, "getPortAccess", "getPort"],
      [c.sandboxes, "previewRoute", "route"],
      [c.sandboxes, "createSSHAccess", "createSshAccess"],
      [c.budgets, "set", "put"],
      [c.budgets, "setProject", "putProject"],
      [c.me, "setPreferences", "putPreferences"],
      [c.providerKeys, "set", "put"],
    ];
    for (const [group, name, old] of renamed) {
      assert.ok(has(group, name), name);
      assert.ok(!has(group, old), old);
    }
  });

  it("names no method put: a write that replaces a resource is set", () => {
    const c = client(async () => reply(200, {})) as unknown as Record<string, object>;
    const groups = Object.entries(c).filter(([, resource]) => typeof resource === "object" && resource !== null);
    assert.equal(groups.length, 16);
    // The one exception: agentCredentials.put, the name the Python and Go
    // SDKs use for the same call (agent_credentials.put, AgentCredentials.Put).
    const sharedPut: Record<string, string[]> = { agentCredentials: ["put"] };
    for (const [group, resource] of groups) {
      const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(resource));
      assert.deepEqual(methods.filter((m) => /^put/.test(m)), sharedPut[group] ?? [], group);
    }
  });

  it("exports the error classes and not the internal helpers", () => {
    const exported = Object.keys(meadow);
    for (const name of ["APITimeoutError", "APIStatusError", "NotFoundError", "ExecStreamError", "MeadowError"]) assert.ok(exported.includes(name), name);
    for (const name of ["APIConnectionTimeoutError", "sanitize", "sanitizeField", "errorFor", "redirectError", "invalidIdError", "TIMEOUT_REASON", "STREAM_CANCELLED"]) {
      assert.ok(!exported.includes(name), name);
    }
  });

  it("sends a project budget call to the project path and the account call to the account path", async () => {
    const { fetch, seen } = scripted(reply(200, { id: "bud_0000000000000000000000b1" }), reply(200, { id: "bud_0000000000000000000000b1" }));
    const c = client(fetch);
    await c.budgets.getProject("prj_0000000000000000000000p1");
    await c.budgets.get();
    assert.deepEqual(
      seen.map((s) => s.url.pathname),
      ["/v1/projects/prj_0000000000000000000000p1/budget", "/v1/budget"],
    );
  });
});

describe("streamed command events", () => {
  it("use the API's field names: event and data, then exit_code and timed_out", async () => {
    const text = 'event: stdout\ndata: "hi\\n"\n\nevent: exit\ndata: {"exit_code":0}\n\n';
    const { fetch } = scripted(new Response(text, { status: 200, headers: { "content-type": "text/event-stream", "x-request-id": "req_stream" } }));
    const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "echo hi");
    assert.equal(stream._request_id, "req_stream");
    assert.equal("requestID" in stream, false);
    const events: ExecEvent[] = [];
    for await (const e of stream) events.push(e);
    assert.equal(events[0]!.event, "stdout");
    assert.equal(events[0]!.event === "stdout" ? events[0]!.data : "", "hi\n");
    assert.deepEqual(events[1], { event: "exit", exit_code: 0, timed_out: false });
    assert.equal("type" in events[0]!, false);
  });
});
