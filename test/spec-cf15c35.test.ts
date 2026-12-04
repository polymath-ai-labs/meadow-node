import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { parse } from "yaml";
import { APIConnectionError, BadRequestError, ExecError, FileWatchError, NotFoundError, StreamError, type FileWatchEvent } from "../src/index.js";
import { client, reply, scripted, type Seen } from "./helpers.js";

/** Features of the API spec at commit cf15c35: providers, files, ports, models, exec check, error hints, and the other new operations. */
const ID = "sbx_0000000000000000000000a1";
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;
const spec = parse(readFileSync(new URL("../../openapi.yaml", import.meta.url), "utf8"), { maxAliasCount: -1 }) as {
  paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { examples?: Record<string, { value: unknown }> }> }> }>>;
};

/** The first example of an operation's response, as the spec gives it. */
function example(path: string, method: string, status: string, type = "application/json"): unknown {
  const examples = spec.paths[path]![method]!.responses[status]!.content![type]!.examples!;
  return Object.values(examples)[0]!.value;
}

function sse(text: string, headers: Record<string, string> = {}): Response {
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream", ...headers } });
}

describe("providers.list", () => {
  it("parses the spec's example response", async () => {
    const body = example("/v1/providers", "get", "200") as { providers: { id: string }[]; capabilities: { name: string }[] };
    const { fetch, seen } = scripted(reply(200, body, { "x-request-id": "req_providers" }));
    const list = await client(fetch).providers.list();
    assert.deepEqual(seen.map(line), ["GET /v1/providers"]);
    assert.deepEqual(
      list.providers.map((p) => p.id),
      body.providers.map((p) => p.id),
    );
    assert.equal(list.providers[0]!.access, "direct");
    assert.deepEqual(list.providers[0]!.configurations[0]!.capabilities.slice(0, 2), ["pause", "snapshot"]);
    assert.equal(list.providers[1]!.configurations.length, 2);
    assert.equal(list.capabilities[0]!.name, "pause");
    assert.equal(list._request_id, "req_providers");
  });
});

describe("sandboxes.files", () => {
  const entry = { object: "file_entry", name: "a.txt", path: "/w/a.txt", type: "file", size: 1, mode: "0644", modified_at: "2026-01-01T00:00:00Z", link_target: null };

  it("sends each operation to its path, with its query and body", async () => {
    const replies = [
      reply(204), // write
      new Response(new Uint8Array([104, 105]), { status: 200, headers: { "content-type": "application/octet-stream" } }), // read
      new Response("hi", { status: 200, headers: { "content-type": "application/octet-stream" } }), // readText
      reply(200, entry), // stat
      reply(204), // mkdir
      reply(204), // move
      reply(204), // copy
      reply(204), // delete
      reply(204), // chmod
      reply(204), // setPermissions
      reply(204), // symlink
      reply(200, { object: "list", data: [] }), // searchContents
      reply(200, { object: "list", data: [] }), // search
      reply(200, { object: "list", data: [] }), // find
      reply(200, { object: "list", data: [] }), // replace
      reply(200, { object: "list", data: [] }), // writeMany
      reply(200, { object: "list", data: [] }), // readMany
      reply(200, { object: "sandbox_file_link_revocation", sandbox_id: ID, revoked: 2, direct_links_revoked: false }), // revokeLinks
    ];
    const { fetch, seen } = scripted(...replies);
    const files = client(fetch).sandboxes.files;
    await files.write(ID, "/w/a.txt", "hi");
    assert.deepEqual([...(await files.read(ID, "/w/a.txt"))], [104, 105]);
    assert.equal(await files.readText(ID, "/w/a.txt"), "hi");
    assert.equal((await files.stat(ID, "/w/a.txt")).size, 1);
    await files.mkdir(ID, "/w/d");
    await files.move(ID, "/w/a.txt", "/w/b.txt", { overwrite: true });
    await files.copy(ID, "/w/b.txt", "/w/c.txt");
    await files.delete(ID, "/w/d", { recursive: true });
    await files.chmod(ID, "/w/c.txt", "0755");
    await files.setPermissions(ID, { path: "/w/c.txt", mode: "0700" });
    await files.symlink(ID, "/w/l", "/w/c.txt", { overwrite: false });
    await files.searchContents(ID, "/w", "needle", { limit: 5 });
    await files.search(ID, { path: "/w", pattern: "*.txt" });
    await files.find(ID, { path: "/w", query: "needle" });
    await files.replace(ID, { files: ["/w/c.txt"], pattern: "a", new_value: "b" });
    await files.writeMany(ID, { files: [{ path: "/w/x", content: "eA==" }] } as never);
    await files.readMany(ID, ["/w/x"]);
    assert.equal((await files.revokeLinks(ID)).revoked, 2);

    const base = `/v1/sandboxes/${ID}/files`;
    assert.deepEqual(seen.map(line), [
      `PUT ${base}`,
      `GET ${base}`,
      `GET ${base}`,
      `GET ${base}/stat`,
      `POST ${base}/mkdir`,
      `POST ${base}/move`,
      `POST ${base}/copy`,
      `DELETE ${base}`,
      `POST ${base}/chmod`,
      `POST ${base}/permissions`,
      `POST ${base}/symlink`,
      `GET ${base}/search`,
      `POST ${base}/search`,
      `POST ${base}/find`,
      `POST ${base}/replace`,
      `POST ${base}/bulk-write`,
      `POST ${base}/bulk-read`,
      `DELETE ${base}/sign`,
    ]);
    const q = (i: number) => Object.fromEntries(seen[i]!.url.searchParams);
    assert.deepEqual(q(0), { path: "/w/a.txt" });
    assert.equal(seen[0]!.body, "hi");
    assert.deepEqual(q(5), { path: "/w/a.txt", to: "/w/b.txt", overwrite: "true" });
    assert.deepEqual(JSON.parse(seen[6]!.body), { path: "/w/b.txt", to: "/w/c.txt" });
    assert.deepEqual(q(7), { path: "/w/d", recursive: "true" });
    assert.deepEqual(q(8), { path: "/w/c.txt", mode: "0755" });
    assert.deepEqual(JSON.parse(seen[10]!.body), { path: "/w/l", target: "/w/c.txt", overwrite: false });
    assert.deepEqual(q(11), { path: "/w", query: "needle", limit: "5" });
    assert.deepEqual(JSON.parse(seen[16]!.body), { paths: ["/w/x"] });
  });

  it("lists a directory page by page with the cursor", async () => {
    const { fetch, seen } = scripted(
      reply(200, { object: "list", data: [entry], has_more: true, next_cursor: "c2" }),
      reply(200, { object: "list", data: [{ ...entry, name: "b.txt" }], has_more: false, next_cursor: null }),
    );
    const names: string[] = [];
    for await (const e of client(fetch).sandboxes.files.list(ID, "/w", { limit: 1 })) names.push(e.name);
    assert.deepEqual(names, ["a.txt", "b.txt"]);
    assert.deepEqual(Object.fromEntries(seen[0]!.url.searchParams), { limit: "1", path: "/w" });
    assert.deepEqual(Object.fromEntries(seen[1]!.url.searchParams), { limit: "1", cursor: "c2", path: "/w" });
  });

  it("keeps a signed link's bearer fields readable but out of printed output", async () => {
    const link = {
      object: "sandbox_file_link",
      sandbox_id: ID,
      mode: "proxy",
      method: "GET",
      url: "https://meadow.test/f/secret-link-0001",
      ticket: "ticket-secret-0001",
      header: "x-ticket",
      path: "/w/a.txt",
      operation: "read",
      max_bytes: null,
      expires_at: "2026-01-01T00:15:00Z",
      survives_key_revocation: false,
      direct_refused_reason: null,
    };
    const { fetch, seen } = scripted(reply(201, link));
    const got = await client(fetch).sandboxes.files.signLink(ID, { path: "/w/a.txt", operation: "read" });
    assert.equal(got.url, link.url);
    assert.equal(got.ticket, link.ticket);
    assert.ok(!inspect(got).includes("secret-link-0001"));
    assert.ok(!JSON.stringify(got).includes("ticket-secret-0001"));
    assert.deepEqual(seen.map(line), [`POST /v1/sandboxes/${ID}/files/sign`]);
  });

  it("the Sandbox's files and the old flat methods send the same calls", async () => {
    const sandbox = { id: ID, object: "sandbox", status: "running" };
    const { fetch, seen } = scripted(
      reply(200, sandbox),
      reply(204),
      reply(204),
      new Response("x", { status: 200 }),
      new Response("x", { status: 200 }),
      new Response("x", { status: 200 }),
      reply(204),
    );
    const c = client(fetch);
    const s = await c.sandboxes.get(ID);
    await s.files.write("/w/a", "x");
    await s.uploadFile("/w/a", "x");
    await s.downloadFile("/w/a");
    await c.sandboxes.downloadFile(ID, "/w/a");
    await (await s.files.readStream("/w/a")).cancel();
    await c.sandboxes.uploadFile(ID, "/w/a", "x", { archive: "tar" });
    assert.deepEqual(seen.slice(1).map(line), [
      `PUT /v1/sandboxes/${ID}/files`,
      `PUT /v1/sandboxes/${ID}/files`,
      `GET /v1/sandboxes/${ID}/files`,
      `GET /v1/sandboxes/${ID}/files`,
      `GET /v1/sandboxes/${ID}/files`,
      `PUT /v1/sandboxes/${ID}/files`,
    ]);
    assert.equal(seen[6]!.url.searchParams.get("archive"), "tar");
    assert.equal("files" in s.toJSON(), false);
    assert.ok(!inspect(s).includes("SandboxFiles"));
  });

  it("watch yields the spec example's events, then ends", async () => {
    const text = example(`/v1/sandboxes/{sandbox_id}/files/watch`, "get", "200", "text/event-stream") as string;
    const { fetch, seen } = scripted(sse(text, { "x-request-id": "req_watch" }));
    const watch = await client(fetch).sandboxes.files.watch(ID, "/tmp/project", { idle_timeout_seconds: 60 });
    assert.equal(watch._request_id, "req_watch");
    const events: FileWatchEvent[] = [];
    for await (const e of watch) events.push(e);
    assert.deepEqual(
      events.map((e) => e.event),
      ["ready", "created", "deleted", "end"],
    );
    assert.deepEqual(events[0], { event: "ready", path: "/tmp/project", entries: 2 });
    assert.equal(events[1]!.event === "created" ? events[1]!.entry.name : "", "out.txt");
    assert.deepEqual(events[3], { event: "end", reason: "idle_timeout" });
    assert.deepEqual(Object.fromEntries(seen[0]!.url.searchParams), { path: "/tmp/project", idle_timeout_seconds: "60" });
    assert.equal(seen[0]!.headers.get("accept"), "text/event-stream");
  });

  it("watch throws FileWatchError on an error event, and when the end event is missing", async () => {
    const error = 'event: ready\ndata: {"path":"/w","entries":0}\n\nevent: error\ndata: {"error":{"type":"not_found","code":"path_not_found","message":"the directory was deleted"},"request_id":"req_w"}\n\n';
    const { fetch } = scripted(sse(error), sse('event: ready\ndata: {"path":"/w","entries":0}\n\n'));
    const c = client(fetch);
    const drain = async () => {
      for await (const e of await c.sandboxes.files.watch(ID, "/w")) void e;
    };
    const first = await drain().catch((e: unknown) => e);
    assert.ok(first instanceof FileWatchError);
    assert.ok(first instanceof StreamError);
    assert.equal(first.code, "path_not_found");
    assert.equal(first.requestID, "req_w");
    assert.equal(first.message, "the directory was deleted");
    const second = await drain().catch((e: unknown) => e);
    assert.ok(second instanceof FileWatchError);
    assert.match(second.message, /without an end event/);
  });
});

describe("sandboxes.ports", () => {
  it("gets, publishes and unpublishes a port, and lists an exec's ports", async () => {
    const access = { port: 8080, url: "https://8080-x.example/secret-0001", headers: { "x-token": "port-secret-0001" }, expires_at: null, public: false };
    const { fetch, seen } = scripted(
      reply(200, { id: ID, object: "sandbox", status: "running", ports: [8080] }),
      reply(200, access),
      reply(200, { ...access, public: true }),
      reply(204),
      reply(200, { object: "exec_ports", exec_id: "exec_0000000000000000000000e1", pid: 7, ports: [] }),
      reply(200, access),
    );
    const c = client(fetch);
    const s = await c.sandboxes.get(ID);
    assert.deepEqual(s.ports, [8080]);
    const got = await s.getPort(8080);
    assert.equal(got.url, access.url);
    assert.ok(!inspect(got).includes("port-secret-0001"));
    assert.equal((await s.publishPort(8080, { public: true, ttl_seconds: 600 })).public, true);
    await s.unpublishPort(8080);
    assert.equal((await c.sandboxes.ports.listForExec(ID, "exec_0000000000000000000000e1")).pid, 7);
    await c.sandboxes.getPortAccess(ID, 8080);
    assert.deepEqual(seen.slice(1).map(line), [
      `GET /v1/sandboxes/${ID}/ports/8080`,
      `POST /v1/sandboxes/${ID}/ports/8080`,
      `DELETE /v1/sandboxes/${ID}/ports/8080`,
      `GET /v1/sandboxes/${ID}/execs/exec_0000000000000000000000e1/ports`,
      `GET /v1/sandboxes/${ID}/ports/8080`,
    ]);
    assert.deepEqual(JSON.parse(seen[2]!.body), { public: true, ttl_seconds: 600 });
    await assert.rejects(c.sandboxes.ports.get(ID, 0), /port must be an integer/);
  });
});

describe("models", () => {
  it("lists, gets (escaping a slash), and reads the Gemini format", async () => {
    const list = example("/v1/models", "get", "200") as { data: { id: string }[] };
    const { fetch, seen } = scripted(
      reply(200, list),
      reply(200, { id: "openrouter/some-model", object: "model", created: 0, owned_by: "openrouter", providers: [] }),
      reply(200, { models: [], nextPageToken: "p2" }),
      reply(200, { name: "models/gemini-x" }),
    );
    const c = client(fetch);
    const got = await c.models.list();
    assert.equal(got.data[0]!.id, list.data[0]!.id);
    assert.equal((await c.models.get("openrouter/some-model")).owned_by, "openrouter");
    assert.equal((await c.models.listGemini({ pageSize: 10, pageToken: "p1" })).nextPageToken, "p2");
    await c.models.getGemini("models/gemini-x");
    assert.deepEqual(
      seen.map((s) => `${s.method} ${s.url.pathname}${s.url.search}`),
      ["GET /v1/models", "GET /v1/models/openrouter%2Fsome-model", "GET /v1beta/models?pageSize=10&pageToken=p1", "GET /v1beta/models/gemini-x"],
    );
    await assert.rejects(c.models.get("a b"), /model must be/);
    assert.equal(seen.length, 4);
  });

  it("returns the base URLs for the OpenAI, Anthropic and Google SDKs", () => {
    const c = client(async () => reply(200, {}), { baseURL: "https://meadow.test/" });
    assert.equal(c.models.openAIBaseURL(), "https://meadow.test/v1");
    assert.equal(c.models.anthropicBaseURL(), "https://meadow.test");
    assert.equal(c.models.googleBaseURL(), "https://meadow.test");
    const withPath = client(async () => reply(200, {}), { baseURL: "https://proxy.test/meadow" });
    assert.equal(withPath.models.openAIBaseURL(), "https://proxy.test/meadow/v1");
  });
});

describe("exec check", () => {
  const result = (exit_code: number, extra: Record<string, unknown> = {}) => ({ exit_code, stdout: "out-text", stderr: "err-text", timed_out: false, ...extra });

  it("returns the result on exit 0, and does not send check", async () => {
    const { fetch, seen } = scripted(reply(200, result(0)));
    const got = await client(fetch).sandboxes.exec(ID, "true", { check: true, cwd: "/w" });
    assert.equal(got.exit_code, 0);
    assert.deepEqual(JSON.parse(seen[0]!.body), { cwd: "/w", command: "true" });
  });

  it("throws ExecError with the exit code, stdout and stderr on a non-zero exit", async () => {
    const { fetch } = scripted(reply(200, result(3), { "x-request-id": "req_exec" }));
    const err = await client(fetch)
      .sandboxes.exec(ID, "echo mdw_secret_0000000000000000 && exit 3", { check: true })
      .catch((e: unknown) => e);
    assert.ok(err instanceof ExecError);
    assert.equal(err.exitCode, 3);
    assert.equal(err.stdout, "out-text");
    assert.equal(err.stderr, "err-text");
    assert.equal(err.timedOut, false);
    assert.equal(err.requestID, "req_exec");
    assert.equal(err.message, "The command exited with code 3.");
    const shown = `${inspect(err)} ${JSON.stringify(err)} ${String(err)}`;
    for (const hidden of ["out-text", "err-text", "mdw_secret", "echo"]) assert.ok(!shown.includes(hidden), hidden);
  });

  it("throws on a timeout, and leaves a non-zero exit alone without check", async () => {
    const { fetch } = scripted(reply(200, result(124, { timed_out: true })), reply(200, result(1)));
    const c = client(fetch);
    const err = await c.sandboxes.exec(ID, "sleep 9", { check: true, timeout_seconds: 1 }).catch((e: unknown) => e);
    assert.ok(err instanceof ExecError);
    assert.equal(err.timedOut, true);
    assert.equal((await c.sandboxes.exec(ID, "false")).exit_code, 1);
  });

  it("execStream calls onStdout and onStderr, and wait returns the exit", async () => {
    const text = 'event: stdout\ndata: "a"\n\nevent: stderr\ndata: "b"\n\nevent: stdout\ndata: "c"\n\nevent: exit\ndata: {"exit_code":0}\n\n';
    const { fetch, seen } = scripted(sse(text));
    const out: string[] = [];
    const errs: string[] = [];
    const stream = await client(fetch).sandboxes.execStream(ID, "run", { onStdout: (d) => out.push(d), onStderr: (d) => errs.push(d), check: true });
    assert.deepEqual(await stream.wait(), { exit_code: 0, timed_out: false });
    assert.deepEqual(out, ["a", "c"]);
    assert.deepEqual(errs, ["b"]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { command: "run", stream: true });
  });

  it("execStream with check throws ExecError after the exit event", async () => {
    const text = 'event: stdout\ndata: "a"\n\nevent: stderr\ndata: "boom"\n\nevent: exit\ndata: {"exit_code":2}\n\n';
    const { fetch } = scripted(sse(text), sse(text));
    const c = client(fetch);
    const seenEvents: string[] = [];
    const err = await (async () => {
      for await (const e of await c.sandboxes.execStream(ID, "run", { check: true })) seenEvents.push(e.event);
    })().catch((e: unknown) => e);
    assert.deepEqual(seenEvents, ["stdout", "stderr", "exit"]);
    assert.ok(err instanceof ExecError);
    assert.equal(err.exitCode, 2);
    assert.equal(err.stdout, "a");
    assert.equal(err.stderr, "boom");
    const viaWait = await (await c.sandboxes.execStream(ID, "run", { check: true })).wait().catch((e: unknown) => e);
    assert.ok(viaWait instanceof ExecError);
  });

  it("an error a callback throws reaches the caller as it is", async () => {
    const { fetch } = scripted(sse('event: stdout\ndata: "a"\n\nevent: exit\ndata: {"exit_code":0}\n\n'));
    const mine = new RangeError("from my callback");
    const stream = await client(fetch).sandboxes.execStream(ID, "run", {
      onStdout: () => {
        throw mine;
      },
    });
    const err = await stream.wait().catch((e: unknown) => e);
    assert.equal(err, mine);
    assert.ok(!(err instanceof APIConnectionError));
  });
});

describe("error hint and docs_url", () => {
  it("are fields of the error and part of its text", async () => {
    const body = {
      error: { type: "invalid_request", code: "no_eligible_provider", message: "no provider fits", hint: "Drop the gpu filter.", docs_url: "https://docs.usemeadow.ai/errors/no-eligible-provider" },
      request_id: "req_hint",
    };
    const { fetch } = scripted(reply(400, body));
    const err = await client(fetch).sandboxes.get(ID).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.equal(err.hint, "Drop the gpu filter.");
    assert.equal(err.docsURL, "https://docs.usemeadow.ai/errors/no-eligible-provider");
    assert.equal(err.message, "no provider fits");
    assert.equal(
      String(err),
      "BadRequestError: 400 no_eligible_provider: no provider fits hint: Drop the gpu filter. docs: https://docs.usemeadow.ai/errors/no-eligible-provider (request_id: req_hint)",
    );
  });

  it("are undefined when the body has none, and the text is as before", async () => {
    const { fetch } = scripted(reply(404, { error: { type: "not_found", code: "sandbox_not_found", message: "no such sandbox" }, request_id: "req_1" }));
    const err = await client(fetch).sandboxes.get(ID).catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.hint, undefined);
    assert.equal(err.docsURL, undefined);
    assert.equal(String(err), "NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_1)");
  });

  it("drop a docs_url that is not https, and redact keys and sent values from the hint", async () => {
    const sent = "my-private-label-value-0001";
    const body = {
      error: { type: "invalid_request", code: "bad", message: "m", hint: `retry with mdw_${"a".repeat(20)} or ${sent}`, docs_url: "javascript:alert(1)" },
    };
    const { fetch } = scripted(reply(400, body));
    const err = await client(fetch)
      .sandboxes.create({ labels: { team: sent } })
      .catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.equal(err.docsURL, undefined);
    assert.equal(err.hint, "retry with [redacted] or [redacted]");
    assert.ok(!String(err).includes(sent));
    assert.ok(!String(err).includes("javascript"));
  });
});

describe("the other operations of the spec", () => {
  it("send each call to its path", async () => {
    const ok = () => reply(200, { object: "x", data: [] });
    const calls: [string, (c: ReturnType<typeof client>) => Promise<unknown>][] = [
      [`DELETE /v1/sandboxes/${ID}/ssh`, (c) => c.sandboxes.revokeSSHAccess(ID)],
      [`GET /v1/sandboxes/${ID}/metrics`, (c) => c.sandboxes.getMetrics(ID)],
      [`GET /v1/sandboxes/${ID}/logs`, (c) => c.sandboxes.getLogs(ID, { limit: 5 })],
      [`GET /v1/sandboxes/${ID}/execs/exec_1/attach`, (c) => c.sandboxes.attachExec(ID, "exec_1")],
      [`POST /v1/sandboxes/${ID}/volumes/reload`, (c) => c.sandboxes.reloadVolumes(ID)],
      [`POST /v1/sandboxes/${ID}/mounts`, (c) => c.sandboxes.mountSnapshot(ID, { path: "/m" })],
      [`DELETE /v1/sandboxes/${ID}/mounts`, (c) => c.sandboxes.unmountSnapshot(ID, "/m")],
      [`POST /v1/sandboxes/${ID}/mcp/token`, (c) => c.sandboxes.createMCPToken(ID)],
      [`POST /v1/sandboxes/${ID}/code`, (c) => c.sandboxes.runCode(ID, { language: "python", code: "1+1" })],
      [`GET /v1/sandboxes/${ID}/code/contexts`, (c) => c.sandboxes.listCodeContexts(ID)],
      [`DELETE /v1/sandboxes/${ID}/code/contexts/ctx_1`, (c) => c.sandboxes.deleteCodeContext(ID, "ctx_1")],
      [`POST /v1/sandboxes/${ID}/code/contexts/ctx_1/restart`, (c) => c.sandboxes.restartCodeContext(ID, "ctx_1")],
      [`GET /v1/sandboxes/${ID}/desktop/info`, (c) => c.sandboxes.getDesktopInfo(ID)],
      [`GET /v1/sandboxes/${ID}/desktop/windows`, (c) => c.sandboxes.listDesktopWindows(ID)],
      [`GET /v1/sandboxes/${ID}/desktop/a11y/tree`, (c) => c.sandboxes.getDesktopA11yTree(ID)],
      [`POST /v1/sandboxes/${ID}/desktop/a11y/find`, (c) => c.sandboxes.findDesktopA11yNodes(ID, {} as never)],
      [`POST /v1/sandboxes/${ID}/desktop/a11y/action`, (c) => c.sandboxes.runDesktopA11yAction(ID, {} as never)],
      [`GET /v1/sandboxes/${ID}/desktop/recordings`, (c) => c.sandboxes.listDesktopRecordings(ID)],
      [`POST /v1/sandboxes/${ID}/desktop/recordings`, (c) => c.sandboxes.startDesktopRecording(ID)],
      [`POST /v1/sandboxes/${ID}/desktop/recordings/rec_1/stop`, (c) => c.sandboxes.stopDesktopRecording(ID, "rec_1")],
      [`DELETE /v1/sandboxes/${ID}/desktop/recordings/rec_1`, (c) => c.sandboxes.deleteDesktopRecording(ID, "rec_1")],
      [`GET /v1/sandboxes/${ID}/desktop/recordings/rec_1/download`, (c) => c.sandboxes.downloadDesktopRecording(ID, "rec_1")],
      [`GET /v1/sandboxes/${ID}/sidecars`, (c) => c.sandboxes.sidecars.list(ID)],
      [`POST /v1/sandboxes/${ID}/sidecars`, (c) => c.sandboxes.sidecars.start(ID, { name: "db", image: "postgres:17" })],
      [`GET /v1/sandboxes/${ID}/sidecars/db`, (c) => c.sandboxes.sidecars.get(ID, "db")],
      [`DELETE /v1/sandboxes/${ID}/sidecars/db`, (c) => c.sandboxes.sidecars.terminate(ID, "db")],
      [`POST /v1/sandboxes/${ID}/sidecars/db/exec`, (c) => c.sandboxes.sidecars.exec(ID, "db", { command: ["true"] } as never)],
      [`GET /v1/sandboxes/${ID}/sidecars/db/files`, (c) => c.sandboxes.sidecars.readFile(ID, "db", "/etc/x")],
      [`PUT /v1/sandboxes/${ID}/sidecars/db/files`, (c) => c.sandboxes.sidecars.writeFile(ID, "db", "/etc/x", "y")],
      [`GET /v1/providers/e2b/account`, (c) => c.providers.getAccount("e2b")],
      [`GET /v1/providers/e2b/templates`, (c) => c.providers.listTemplates("e2b")],
      [`POST /v1/providers/e2b/templates/cleanup`, (c) => c.providers.cleanupTemplates("e2b")],
      [`GET /v1/providers/e2b/templates/tags`, (c) => c.providers.listTemplateTags("e2b", "tpl")],
      [`POST /v1/providers/e2b/templates/tags`, (c) => c.providers.assignTemplateTags("e2b", { target: "tpl", tags: ["a"] })],
      [`DELETE /v1/providers/e2b/templates/tags`, (c) => c.providers.deleteTemplateTags("e2b", { template: "tpl", tags: ["a"] })],
      [`GET /v1/images/img_1/builds/modal/logs`, (c) => c.images.getBuildLogs("img_1", "modal")],
      [`POST /v1/networks`, (c) => c.networks.create({ name: "n", provider: "modal" } as never)],
      [`GET /v1/networks`, (c) => c.networks.list()],
      [`GET /v1/networks/net_1`, (c) => c.networks.get("net_1")],
      [`DELETE /v1/networks/net_1`, (c) => c.networks.delete("net_1")],
      [`GET /v1/egress-secrets`, (c) => c.egressSecrets.list()],
      [`PUT /v1/egress-secrets/gh`, (c) => c.egressSecrets.set("gh", { value: "v", hosts: ["api.github.com"] })],
      [`DELETE /v1/egress-secrets/gh`, (c) => c.egressSecrets.delete("gh")],
      [`GET /v1/mcp-secrets`, (c) => c.mcpSecrets.list()],
      [`PUT /v1/mcp-secrets/s`, (c) => c.mcpSecrets.set("s", { value: "v", provider_key: "k", server: "srv", field: "f" } as never)],
      [`DELETE /v1/mcp-secrets/s`, (c) => c.mcpSecrets.delete("s")],
      [`GET /v1/webhooks/providers/e2b`, (c) => c.providerWebhooks.listE2B()],
      [`POST /v1/webhooks/providers/e2b`, (c) => c.providerWebhooks.createE2B()],
      [`DELETE /v1/webhooks/providers/e2b/wh_1`, (c) => c.providerWebhooks.deleteE2B("wh_1")],
      [`PUT /v1/provider-keys/openai/keys/main/zdr`, (c) => c.providerKeys.setZDR("openai", "main", {} as never)],
      [`DELETE /v1/provider-keys/openai/keys/main/zdr`, (c) => c.providerKeys.deleteZDR("openai", "main")],
    ];
    for (const [want, call] of calls) {
      const { fetch, seen } = scripted(ok());
      await call(client(fetch));
      assert.equal(line(seen[0]!), want);
    }
  });

  it("fork and volumes.fork carry an Idempotency-Key; recover returns a Sandbox", async () => {
    const { fetch, seen } = scripted(
      reply(202, { object: "sandbox_fork", source_sandbox_id: ID, data: [], vendor_copies_may_remain: false }),
      reply(201, { id: "vol_0000000000000000000000v2", name: "copy" }),
      reply(200, { id: ID, object: "sandbox", status: "running" }),
    );
    const c = client(fetch);
    await c.sandboxes.fork(ID, { count: 2, wait: true });
    await c.volumes.fork("vol_0000000000000000000000v1", { name: "copy" });
    const s = await c.sandboxes.recover(ID);
    assert.equal(typeof s.exec, "function");
    assert.ok(seen[0]!.headers.get("idempotency-key"));
    assert.deepEqual(Object.fromEntries(seen[0]!.url.searchParams), { wait: "true" });
    assert.deepEqual(JSON.parse(seen[0]!.body), { count: 2 });
    assert.ok(seen[1]!.headers.get("idempotency-key"));
  });

  it("runCode sends stream: false; an attach ticket and an MCP token do not print", async () => {
    const { fetch, seen } = scripted(
      reply(200, { object: "code_run" }),
      reply(200, { object: "exec_attach", sandbox_id: ID, exec_id: "e", mode: "rw", websocket_url: "wss://x/attach-secret-0001", ticket: "ticket-secret-0002", ticket_expires_at: "2026-01-01T00:01:00Z", expires_at: "2026-01-01T00:10:00Z" }),
      reply(200, { object: "mcp_gateway_token", sandbox_id: ID, url: "https://mcp.example/secret-0003", token: "mcp-secret-0004", mcp_servers: [] }),
    );
    const c = client(fetch);
    await c.sandboxes.runCode(ID, { language: "python", code: "1" });
    assert.equal(JSON.parse(seen[0]!.body).stream, false);
    const attach = await c.sandboxes.attachExec(ID, "e");
    const token = await c.sandboxes.createMCPToken(ID);
    assert.equal(attach.ticket, "ticket-secret-0002");
    assert.equal(token.token, "mcp-secret-0004");
    const shown = inspect(attach) + inspect(token) + JSON.stringify(attach) + JSON.stringify(token);
    for (const s of ["secret-0001", "secret-0002", "secret-0003", "secret-0004"]) assert.ok(!shown.includes(s), s);
  });
});
