import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import {
  APIConnectionError,
  APITimeoutError,
  APIStatusError,
  BadRequestError,
  ExecStreamError,
  InternalServerError,
  Sandbox,
  type ExecEvent,
} from "../src/index.js";
import { client, connectionReset, json, reply, scripted } from "./helpers.js";

const hang = (req: Request) =>
  new Promise<Response>((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason)));

const KEY = "mdw_test_0000000000000000";
const running = json("sandbox-running.json") as Record<string, unknown>;

/** A private-key-shaped block built from parts, so no key-shaped literal is in the source. */
function pem(kind: string): string {
  const dashes = "-".repeat(5);
  const label = `${kind} ${"PRIVATE"} KEY`;
  return `${dashes}BEGIN ${label}${dashes}\nAAAA\n${dashes}END ${label}${dashes}`;
}

function shows(value: unknown): string[] {
  return [inspect(value), inspect(value, { depth: 10 }), JSON.stringify(value), String(JSON.stringify({ value }))];
}

async function collect(stream: AsyncIterable<ExecEvent>): Promise<ExecEvent[]> {
  const out: ExecEvent[] = [];
  for await (const ev of stream) out.push(ev);
  return out;
}

describe("responses never print a credential", () => {
  it("keys.create and keys.rotate keep secret readable and out of output", async () => {
    const created = { id: "key_0000000000000000000000k1", name: "app", secret: KEY };
    const { fetch } = scripted(reply(201, created), reply(200, { ...created, secret: KEY }));
    const c = client(fetch);
    const key = await c.keys.create({ project_id: "prj_0000000000000000000000p1", name: "app", scopes: ["models"] } as never);
    assert.equal(key.secret, KEY);
    for (const text of shows(key)) assert.ok(!text.includes(KEY), text);
    assert.match(inspect(key), /secret: '\[redacted\]'/);
    const rotated = await c.keys.rotate("key_0000000000000000000000k1");
    assert.equal(rotated.secret, KEY);
    for (const text of shows(rotated)) assert.ok(!text.includes(KEY), text);
  });

  it("projects keep webhook_secret out of output, in lists too", async () => {
    const project = { id: "prj_0000000000000000000000p1", name: "p", created_at: "2026-01-01T00:00:00Z", webhook_secret: "whsec_000000000000" };
    const { fetch } = scripted(reply(201, project), reply(200, { object: "list", data: [project], has_more: false }));
    const c = client(fetch);
    const made = await c.projects.create({ name: "p" });
    assert.equal(made.webhook_secret, "whsec_000000000000");
    for (const text of shows(made)) assert.ok(!text.includes("whsec_"), text);
    const page = await c.projects.list();
    for (const text of shows(page.data)) assert.ok(!text.includes("whsec_"), text);
    assert.equal(page.data[0]!.webhook_secret, "whsec_000000000000");
  });

  it("ssh access hides username and private_key, port access hides url and headers", async () => {
    const { fetch } = scripted(
      reply(200, { host: "ssh.example.test", port: 22, username: "token-user-000000", private_key: pem("OPENSSH") }),
      reply(200, { port: 8080, url: "https://port-000000.example.test", headers: { "x-token": "port-token-000000" } }),
    );
    const c = client(fetch);
    const ssh = await c.sandboxes.createSSHAccess("sbx_0000000000000000000000a1");
    assert.equal(ssh.username, "token-user-000000");
    for (const text of shows(ssh)) {
      assert.ok(!text.includes("token-user"), text);
      assert.ok(!text.includes("PRIVATE KEY"), text);
    }
    const port = await c.sandboxes.getPortAccess("sbx_0000000000000000000000a1", 8080);
    assert.equal(port.url, "https://port-000000.example.test");
    for (const text of shows(port)) {
      assert.ok(!text.includes("port-000000"), text);
      assert.ok(!text.includes("port-token"), text);
    }
  });

  it("exec output prints as its length", async () => {
    const { fetch } = scripted(reply(200, { exit_code: 0, stdout: "top-secret-output\n", stderr: "", timed_out: false }));
    const out = await client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "cat secret");
    assert.equal(out.stdout, "top-secret-output\n");
    for (const text of shows(out)) assert.ok(!text.includes("top-secret-output"), text);
    assert.match(inspect(out), /stdout: '\[18 characters\]'/);
  });

  it("a stream object holds no key", async () => {
    const { fetch } = scripted(new Response('event: exit\ndata: {"exit_code":0}\n\n', { status: 200 }));
    const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "true");
    assert.ok(!inspect(stream, { depth: 10, showHidden: true }).includes(KEY));
    await collect(stream);
  });
});

describe("every response passes one protect boundary", () => {
  it("covers sandbox labels, image responses, pages and the build context", async () => {
    const hidden = "credential-value-000000";
    const sandbox = { ...running, labels: { team: "a", secret: hidden } };
    const image = { id: "img_0000000000000000000000i1", status: "ready", registry_auth: { username: "u", password: hidden } };
    const { fetch } = scripted(
      reply(200, sandbox),
      reply(200, image),
      reply(200, { object: "list", data: [image], has_more: false, next_cursor: null }),
      reply(201, { id: "ctx_0000000000000000000000c1", credentials: { token: hidden } }),
    );
    const c = client(fetch);
    const s = await c.sandboxes.get("sbx_0000000000000000000000a1");
    const i = await c.images.get("img_0000000000000000000000i1");
    const page = await c.images.list();
    const ctx = await c.images.createBuildContext(new Uint8Array([1]));
    for (const value of [s, s.labels, i, page.data, ctx]) {
      for (const text of shows(value)) assert.ok(!text.includes(hidden), text);
    }
    assert.equal((s.labels as Record<string, string>)["secret"], hidden);
    assert.equal((i as unknown as { registry_auth: { password: string } }).registry_auth.password, hidden);
  });
});

describe("error fields are sanitized", () => {
  it("validates, redacts, escapes control characters and cuts every shown field", async () => {
    const body = {
      error: {
        type: "invalid_request\nX-Injected: 1",
        code: "c".repeat(400),
        param: 42,
        message: `line one\r\nline two\tAIza${"0".repeat(30)} xai-${"0".repeat(20)} ak-${"0".repeat(12)} as-${"0".repeat(12)} dtn_${"0".repeat(10)} whsec_${"0".repeat(10)} sk-proj-${"0".repeat(20)} \u0085 ${pem("RSA")}`,
      },
      request_id: "req_000000000000000000000001\u001b[31m",
    };
    const { fetch } = scripted(reply(400, body));
    const err = await client(fetch).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.equal(err.type, "invalid_request\\u000aX-Injected: 1");
    assert.equal(err.code!.length, 128);
    assert.ok(err.code!.endsWith("..."));
    assert.equal(err.param, undefined);
    assert.equal(err.requestID, "req_000000000000000000000001\\u001b[31m");
    assert.ok(!/[\r\n\t\u0085]/.test(err.message), err.message);
    for (const shape of ["AIza0", "xai-0", "ak-0", "as-0", "dtn_0", "whsec_0", "sk-proj-0", "PRIVATE KEY", "AAAA"]) {
      assert.ok(!err.message.includes(shape), `${shape} in ${err.message}`);
    }
  });

  it("a message that is not a string does not throw", async () => {
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", message: { nested: true } } }));
    const err = await client(fetch).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.equal(err.message, "");
    assert.equal(String(err), "BadRequestError: 400: (no message)");
  });

  it("keeps body, headers and attempts readable but out of printed output", async () => {
    const body = { error: { type: "provider_error", message: "x", attempts: [{ provider: "daytona", outcome: "failed", error: `token ${KEY}` }] } };
    const { fetch } = scripted(reply(502, body, { "x-request-id": "req_000000000000000000000002" }));
    const err = await client(fetch, { maxRetries: 0 }).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof InternalServerError);
    assert.deepEqual(err.body, body);
    assert.equal(err.headers.get("x-request-id"), "req_000000000000000000000002");
    assert.equal(err.attempts?.length, 1);
    assert.deepEqual(Object.keys(err).sort(), ["code", "docsURL", "hint", "name", "param", "requestID", "status", "type"].sort());
    for (const text of [inspect(err, { depth: 10 }), JSON.stringify(err)]) assert.ok(!text.includes(KEY), text);
  });

  it("a redirect message names only the scheme, host and port", async () => {
    const { fetch } = scripted(new Response(null, { status: 307, headers: { location: "https://user:pass@evil.example.test:8443/steal?token=abc#x" } }));
    const err = await client(fetch).sandboxes.get("sbx_0000000000000000000000a1").catch((e: unknown) => e);
    assert.ok(err instanceof APIStatusError);
    assert.match(err.message, /to https:\/\/evil\.example\.test:8443; redirects are not followed$/);
    for (const part of ["user", "pass", "steal", "token", "abc"]) assert.ok(!err.message.includes(part), err.message);
  });

  it("an exec stream error event goes through the same sanitizer", async () => {
    const text = `event: error\ndata: {"error":{"type":"unavailable\\n","code":"server_restarting","message":"cut ${KEY}\\nnext"},"request_id":"req_000000000000000000000003"}\n\n`;
    const { fetch } = scripted(new Response(text, { status: 200 }));
    const err = await collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x")).catch((e: unknown) => e);
    assert.ok(err instanceof ExecStreamError);
    assert.ok(!err.message.includes(KEY), err.message);
    assert.ok(!err.message.includes("\n"), err.message);
    assert.equal(err.type, "unavailable\\u000a");
  });
});

describe("calls that are not safe to repeat are sent once", () => {
  it("an image create is not resent on a 502", async () => {
    const { fetch, seen } = scripted(reply(502, { error: { type: "provider_error", message: "x" } }, { "retry-after": "0" }));
    await assert.rejects(client(fetch).images.create({ image: "python:3.12-slim" } as never), InternalServerError);
    assert.equal(seen.length, 1);
  });

  it("a webhook secret rotation is not resent on a 502, a plain update is", async () => {
    const a = scripted(reply(502, { error: { type: "internal", message: "x" } }, { "retry-after": "0" }));
    await assert.rejects(client(a.fetch).projects.update("prj_0000000000000000000000p1", { rotate_webhook_secret: true }), InternalServerError);
    assert.equal(a.seen.length, 1);
    const b = scripted(reply(502, { error: { type: "internal", message: "x" } }, { "retry-after": "0" }), reply(200, { id: "prj_0000000000000000000000p1", name: "q", created_at: "2026-01-01T00:00:00Z" }));
    await client(b.fetch).projects.update("prj_0000000000000000000000p1", { name: "q" });
    assert.equal(b.seen.length, 2);
  });

  it("an image create is still retried on a 429", async () => {
    const { fetch, seen } = scripted(
      reply(429, { error: { type: "rate_limited", message: "x" } }, { "retry-after": "0" }),
      reply(202, { id: "img_0000000000000000000000i1", status: "building" }),
    );
    await client(fetch).images.create({ image: "python:3.12-slim" } as never);
    assert.equal(seen.length, 2);
  });

  it("an image create is not resent after a lost connection or a timeout", async () => {
    const a = scripted(connectionReset());
    await assert.rejects(client(a.fetch).images.create({ image: "python:3.12-slim" } as never), APIConnectionError);
    assert.equal(a.seen.length, 1);
    const b = scripted(hang);
    await assert.rejects(client(b.fetch, { timeout: 20 }).images.create({ image: "python:3.12-slim" } as never), APITimeoutError);
    assert.equal(b.seen.length, 1);
  });

  it("a webhook secret rotation is not resent after a lost connection or a timeout", async () => {
    const a = scripted(connectionReset());
    await assert.rejects(client(a.fetch).projects.update("prj_0000000000000000000000p1", { rotate_webhook_secret: true }), APIConnectionError);
    assert.equal(a.seen.length, 1);
    const b = scripted(hang);
    await assert.rejects(client(b.fetch, { timeout: 20 }).projects.update("prj_0000000000000000000000p1", { rotate_webhook_secret: true }), APITimeoutError);
    assert.equal(b.seen.length, 1);
  });

  it("a webhook secret rotation is still retried on a 429", async () => {
    const { fetch, seen } = scripted(
      reply(429, { error: { type: "rate_limited", message: "x" } }, { "retry-after": "0" }),
      reply(200, { id: "prj_0000000000000000000000p1", name: "p", created_at: "2026-01-01T00:00:00Z", webhook_secret: "whsec_000000000000" }),
    );
    const project = await client(fetch).projects.update("prj_0000000000000000000000p1", { rotate_webhook_secret: true });
    assert.equal(seen.length, 2);
    assert.equal(project.webhook_secret, "whsec_000000000000");
  });
});

describe("streams are bounded and close on early exit", () => {
  function endless(onCancel: () => void, first = 'event: stdout\ndata: "x"\n\n'): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(first));
      },
      cancel() {
        onCancel();
      },
    });
  }

  it("a line over 1 MiB ends the stream", async () => {
    let cancelled = false;
    const big = `data: "${"a".repeat((1 << 20) + 10)}`;
    const { fetch } = scripted(new Response(endless(() => (cancelled = true), big), { status: 200 }));
    const err = await collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x")).catch((e: unknown) => e);
    assert.ok(err instanceof ExecStreamError);
    assert.match(err.message, /1 MiB/);
    assert.ok(cancelled);
  });

  it("an event over 4 MiB ends the stream", async () => {
    const line = `data: ${"b".repeat(1 << 19)}\n`;
    const text = `event: stdout\n${line.repeat(9)}\n`;
    const { fetch } = scripted(new Response(text, { status: 200 }));
    const err = await collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x")).catch((e: unknown) => e);
    assert.ok(err instanceof ExecStreamError);
    assert.match(err.message, /4 MiB/);
  });

  it("skips unknown events", async () => {
    const text = `${"event: ping\ndata: {}\n\n".repeat(5000)}event: exit\ndata: {"exit_code":0}\n\n`;
    const { fetch } = scripted(new Response(text, { status: 200 }));
    const events = await collect(await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x"));
    assert.deepEqual(events, [{ event: "exit", exit_code: 0, timed_out: false }]);
  });

  it("an error answer on a stream request reads at most 1 MiB", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 64 * 1024;
        controller.enqueue(new Uint8Array(64 * 1024).fill(0x61));
        if (pulled > 8 << 20) controller.close();
      },
    });
    const { fetch } = scripted(new Response(body, { status: 500 }));
    await assert.rejects(client(fetch, { maxRetries: 0 }).sandboxes.execStream("sbx_0000000000000000000000a1", "x"), InternalServerError);
    assert.ok(pulled <= (1 << 20) + 8 * 64 * 1024, String(pulled));
  });

  it("leaving the loop early cancels the body and aborts the request", async () => {
    let cancelled = false;
    let request: Request | undefined;
    const { fetch } = scripted((req) => {
      request = req;
      return new Response(endless(() => (cancelled = true)), { status: 200 });
    });
    const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
    for await (const event of stream) {
      assert.equal(event.event, "stdout");
      break;
    }
    assert.ok(cancelled);
    assert.ok(request?.signal.aborted);
  });

  it("abort() after the headers arrived cancels the request", async () => {
    let request: Request | undefined;
    const { fetch } = scripted((req) => {
      request = req;
      return new Response(endless(() => undefined), { status: 200 });
    });
    const stream = await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x");
    assert.equal(request?.signal.aborted, false);
    stream.abort();
    assert.equal(request?.signal.aborted, true);
  });

  it("the caller's signal still cancels after the headers arrived", async () => {
    let request: Request | undefined;
    const { fetch } = scripted((req) => {
      request = req;
      return new Response(endless(() => undefined), { status: 200 });
    });
    const controller = new AbortController();
    await client(fetch).sandboxes.execStream("sbx_0000000000000000000000a1", "x", {}, { signal: controller.signal });
    controller.abort();
    assert.equal(request?.signal.aborted, true);
  });
});

describe("server fields never shadow Sandbox methods", () => {
  it("copies only the schema fields", async () => {
    const hostile = JSON.parse(
      JSON.stringify({ ...running, delete: "x", exec: "x", refresh: 1, toJSON: "x" }).replace(/^\{/, '{"__proto__":{"polluted":true},'),
    ) as Record<string, unknown>;
    assert.ok(Object.prototype.hasOwnProperty.call(hostile, "__proto__"));
    const { fetch, seen } = scripted(reply(200, hostile), reply(200, { exit_code: 0, stdout: "", stderr: "" }), reply(204));
    const c = client(fetch);
    const sandbox = await c.sandboxes.get("sbx_0000000000000000000000a1");
    assert.ok(sandbox instanceof Sandbox);
    assert.equal(Object.getPrototypeOf(sandbox), Sandbox.prototype);
    assert.equal((sandbox as unknown as { polluted?: boolean }).polluted, undefined);
    assert.equal(typeof sandbox.exec, "function");
    assert.equal(typeof sandbox.delete, "function");
    assert.equal(typeof sandbox.refresh, "function");
    await sandbox.exec("true");
    await sandbox.delete();
    assert.equal(seen.length, 3);
    assert.ok(!("exec" in sandbox.toJSON()));
  });
});

describe("third-party notices ship with the package", () => {
  it("names the generator and the runtime dependencies, and package.json ships it", () => {
    const root = new URL("../../", import.meta.url);
    const notices = new URL("THIRD_PARTY_NOTICES.md", root);
    assert.ok(existsSync(notices));
    const text = readFileSync(notices, "utf8");
    for (const name of ["openapi-typescript", "openapi-fetch", "openapi-typescript-helpers", "MIT License"]) assert.ok(text.includes(name), name);
    const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as { files: string[] };
    assert.ok(pkg.files.includes("THIRD_PARTY_NOTICES.md"));
  });
});
