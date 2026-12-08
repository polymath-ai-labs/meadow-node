import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { APIStatusError, Machine, MachineFailedError, MeadowError } from "../src/index.js";
import { client, json, reply, scripted, type Seen } from "./helpers.js";

/** The calls the API spec at 066adac added: machine operations, networks, egress secrets and split key limits. */
const running = json("machine-running.json") as Record<string, unknown>;
const ID = running["id"] as string;
const M = `/v1/machines/${ID}`;
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;
const query = (s: Seen) => Object.fromEntries(s.url.searchParams);
const serverError = () => reply(500, { error: { type: "api_error", message: "boom" } });

describe("machines: one call per new operation", () => {
  it("sends each call to its path with its query and body", async () => {
    const entry = { object: "file", name: "run.py", path: "/work/run.py", type: "file", size: 3, mode: "0644", modified_at: "2026-01-01T00:00:00Z", link_target: null };
    const { fetch, seen } = scripted(
      reply(200, running),
      reply(200, running),
      reply(200, { object: "list", machine_id: ID, provider: "e2b", data: [{ timestamp: "2026-01-01T00:00:00Z", message: "booted" }], has_more: false, next_cursor: null }),
      reply(200, { object: "machine_metrics", machine_id: ID, provider: "e2b", source: "provider", sampled_at: "2026-01-01T00:00:00Z", cpu: {}, memory: {}, disk: {} }),
      reply(204),
      reply(204),
      reply(204),
      reply(200, { object: "list", data: [entry], has_more: false, next_cursor: null }),
      reply(200, entry),
      reply(204),
      reply(204),
      reply(204),
    );
    const c = client(fetch);
    assert.ok((await c.machines.attachAgentSignIn(ID, { agent: "codex" })) instanceof Machine);
    assert.ok((await c.machines.recover(ID)) instanceof Machine);
    const lines = [];
    for await (const l of c.machines.logs(ID, { tail: true, limit: 50 })) lines.push(l.message);
    assert.deepEqual(lines, ["booted"]);
    assert.equal((await c.machines.metrics(ID)).source, "provider");
    await c.machines.reloadVolumes(ID);
    await c.machines.unpublishPort(ID, 8080);
    await c.machines.revokeSSHAccess(ID);
    const page = await c.machines.listFiles(ID, "/work", { limit: 10 });
    assert.equal(page.data[0]!.path, "/work/run.py");
    assert.equal((await c.machines.statFile(ID, "/work/run.py")).type, "file");
    await c.machines.deleteFile(ID, "/work/out", { recursive: true });
    await c.machines.moveFile(ID, "/work/a", "/work/b", { overwrite: true });
    await c.machines.makeDirectory(ID, "/work/out");

    assert.deepEqual(seen.map(line), [
      `POST ${M}/agent-sign-ins`,
      `POST ${M}/recover`,
      `GET ${M}/logs`,
      `GET ${M}/metrics`,
      `POST ${M}/volumes/reload`,
      `DELETE ${M}/ports/8080`,
      `DELETE ${M}/ssh`,
      `GET ${M}/files/list`,
      `GET ${M}/files/stat`,
      `DELETE ${M}/files`,
      `POST ${M}/files/move`,
      `POST ${M}/files/mkdir`,
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { agent: "codex" });
    assert.deepEqual(query(seen[2]!), { tail: "true", limit: "50" });
    assert.deepEqual(query(seen[7]!), { limit: "10", path: "/work" });
    assert.deepEqual(query(seen[8]!), { path: "/work/run.py" });
    assert.deepEqual(query(seen[9]!), { recursive: "true", path: "/work/out" });
    assert.deepEqual(query(seen[10]!), { overwrite: "true", path: "/work/a", to: "/work/b" });
    assert.deepEqual(query(seen[11]!), { path: "/work/out" });
  });

  it("publishes a port with public: true and keeps its url out of printed output", async () => {
    const access = { port: 8080, url: "https://8080-secret-link-0001.example", public: true, expires_at: "2026-01-01T00:10:00Z" };
    const { fetch, seen } = scripted(reply(200, access));
    const got = await client(fetch).machines.publishPort(ID, 8080, { ttl_seconds: 600 });
    assert.equal(line(seen[0]!), `POST ${M}/ports/8080`);
    assert.deepEqual(JSON.parse(seen[0]!.body), { ttl_seconds: 600, public: true });
    assert.equal(got.url, access.url);
    for (const shown of [JSON.stringify(got), inspect(got)]) assert.ok(!shown.includes("secret-link-0001"), shown);
  });

  it("runs code with the code's timeout and prints its output as a length", async () => {
    const result = { context_id: "ctx_1", stdout: "42\n", stderr: "", results: [], error: null, truncated: false, duration_ms: 5 };
    const { fetch, seen } = scripted(reply(200, result));
    const got = await client(fetch).machines.runCode(ID, { language: "python", code: "print(42)", new_context: true });
    assert.equal(line(seen[0]!), `POST ${M}/code`);
    assert.deepEqual(JSON.parse(seen[0]!.body), { language: "python", code: "print(42)", new_context: true });
    assert.equal(got.stdout, "42\n");
    assert.ok(inspect(got).includes("[3 characters]"), inspect(got));
  });

  it("sends desktop actions in one call and prints the screenshot as a length", async () => {
    const result = { object: "desktop_actions", actions_sent: 2, screenshot_base64: "iVBORw0KGgo=", content_type: "image/png", width: 1024, height: 768 };
    const { fetch, seen } = scripted(reply(200, result));
    const body = { actions: [{ type: "click" as const, x: 1, y: 2 }, { type: "text" as const, text: "hi" }], screenshot_after: true };
    const got = await client(fetch).machines.desktopActions(ID, body);
    assert.equal(line(seen[0]!), `POST ${M}/desktop/actions`);
    assert.deepEqual(JSON.parse(seen[0]!.body), body);
    assert.equal(got.screenshot_base64, result.screenshot_base64);
    assert.ok(!inspect(got).includes("iVBORw0KGgo="), inspect(got));
  });

  it("checks the id and the port before it sends anything", async () => {
    const { fetch, seen } = scripted();
    const c = client(fetch);
    await assert.rejects(c.machines.statFile("../x", "/"), MeadowError);
    await assert.rejects(c.machines.publishPort(ID, 0), MeadowError);
    await assert.rejects(c.machines.fork("a/b"), MeadowError);
    assert.equal(seen.length, 0);
  });
});

describe("machines: retries", () => {
  it("repeats a safe call after a 500 and sends a move, code run or desktop actions once", async () => {
    const { fetch, seen } = scripted(serverError(), reply(204), serverError(), serverError(), serverError(), serverError());
    const c = client(fetch, { maxRetries: 1 });
    await c.machines.deleteFile(ID, "/tmp/x");
    assert.equal(seen.length, 2);
    await assert.rejects(c.machines.moveFile(ID, "/a", "/b"), APIStatusError);
    await assert.rejects(c.machines.runCode(ID, { language: "python", code: "1" }), APIStatusError);
    await assert.rejects(c.machines.desktopActions(ID, { actions: [{ type: "text", text: "x" }] }), APIStatusError);
    await assert.rejects(c.machines.attachAgentSignIn(ID, { agent: "codex" }), APIStatusError);
    assert.equal(seen.length, 6);
  });
});

describe("machines.fork", () => {
  const fork = (items: unknown[]) => ({ object: "list", source_machine_id: ID, data: items, vendor_copies_may_remain: [] });
  const copy = (n: number, status = "running") => ({ ...running, id: `mch_00000000000000000000000${n}`, status });

  it("returns one Machine per fork, with an Idempotency-Key that every retry repeats", async () => {
    const { fetch, seen } = scripted(serverError(), reply(202, fork([{ index: 0, machine: copy(1), error: null }, { index: 1, machine: copy(2), error: null }]), { "x-request-id": "req_f" }));
    const forks = await client(fetch).machines.fork(ID, { count: 2, wait: true, wait_timeout_seconds: 60 });
    assert.equal(line(seen[0]!), `POST ${M}/fork`);
    assert.deepEqual(query(seen[0]!), { wait: "true", wait_timeout_seconds: "60" });
    assert.deepEqual(JSON.parse(seen[0]!.body), { count: 2 });
    const key = seen[0]!.headers.get("idempotency-key");
    assert.ok(key);
    assert.equal(seen[1]!.headers.get("idempotency-key"), key);
    assert.deepEqual(forks.map((m) => m.id), ["mch_000000000000000000000001", "mch_000000000000000000000002"]);
    assert.ok(forks.every((m) => m instanceof Machine));
    assert.equal(forks._request_id, "req_f");
  });

  it("throws MachineFailedError naming the forks that started", async () => {
    const { fetch } = scripted(reply(202, fork([{ index: 0, machine: copy(1), error: null }, { index: 1, machine: copy(2, "failed"), error: null }])));
    const err = await client(fetch).machines.fork(ID, { count: 2 }).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.deepEqual(err.startedMachineIds, ["mch_000000000000000000000001"]);
  });

  it("is on the Machine handle, which also updates itself after recover", async () => {
    const recovered = { ...running, status_reason: "recovered" };
    const { fetch, seen } = scripted(reply(200, running), reply(202, fork([{ index: 0, machine: copy(1), error: null }])), reply(200, recovered));
    const machine = await client(fetch).machines.get(ID);
    const [only] = await machine.fork();
    assert.equal(only!.id, "mch_000000000000000000000001");
    assert.equal(await machine.recover(), machine);
    assert.equal(machine.status_reason, "recovered");
    assert.deepEqual(seen.map(line), [`GET ${M}`, `POST ${M}/fork`, `POST ${M}/recover`]);
  });
});

describe("networks and egressSecrets", () => {
  const network = { object: "machine_network", id: "net_0000000000000000000000n1", project_id: "prj_0000000000000000000000p1", name: "workers", provider: "daytona", provider_key_id: "pk_1", mesh_scope: "network", members: [], created_at: "2026-01-01T00:00:00Z" };
  const secret = { object: "egress_secret", name: "github", project_id: "prj_0000000000000000000000p1", header: "Authorization", hosts: ["api.github.com"], keys_may_use: [], created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };

  it("networks: create, list, get and delete", async () => {
    const { fetch, seen } = scripted(reply(201, network), reply(200, { object: "list", data: [network] }), reply(200, network), reply(204));
    const c = client(fetch);
    assert.equal((await c.networks.create({ name: "workers", provider: "daytona" })).id, network.id);
    const names = [];
    for await (const n of c.networks.list()) names.push(n.name);
    assert.deepEqual(names, ["workers"]);
    assert.equal((await c.networks.get(network.id)).name, "workers");
    await c.networks.delete(network.id);
    assert.deepEqual(seen.map(line), ["POST /v1/networks", "GET /v1/networks", `GET /v1/networks/${network.id}`, `DELETE /v1/networks/${network.id}`]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { name: "workers", provider: "daytona" });
  });

  it("egressSecrets: list, set and delete, and set is safe to repeat", async () => {
    const { fetch, seen } = scripted(reply(200, { object: "list", has_more: false, data: [secret] }), serverError(), reply(200, secret), reply(204));
    const c = client(fetch, { maxRetries: 1 });
    const names = [];
    for await (const s of c.egressSecrets.list()) names.push(s.name);
    assert.deepEqual(names, ["github"]);
    const body = { value: "Bearer token-0001", header: "Authorization", hosts: ["api.github.com"] };
    assert.equal((await c.egressSecrets.set("github", body)).name, "github");
    await c.egressSecrets.delete("github");
    assert.deepEqual(seen.map(line), ["GET /v1/egress-secrets", "PUT /v1/egress-secrets/github", "PUT /v1/egress-secrets/github", "DELETE /v1/egress-secrets/github"]);
    assert.deepEqual(JSON.parse(seen[2]!.body), body);
  });
});

describe("keys: separate model and machine limits", () => {
  it("sends model_limit and machine_limit on create and update", async () => {
    const key = { id: "key_000000000000000000000001", project_id: "prj_0000000000000000000000p1", limit: 100, model_limit: 20, machine_limit: 50, created_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(201, { ...key, secret: "mdw_secret_0000000000000001" }), reply(200, { ...key, machine_limit: null }));
    const c = client(fetch);
    const created = await c.keys.create({ project_id: "prj_0000000000000000000000p1", limit: 100, model_limit: 20, machine_limit: 50 });
    assert.equal(created.model_limit, 20);
    const updated = await c.keys.update(key.id, { machine_limit: null });
    assert.equal(updated.machine_limit, null);
    assert.deepEqual(JSON.parse(seen[0]!.body), { project_id: "prj_0000000000000000000000p1", limit: 100, model_limit: 20, machine_limit: 50 });
    assert.deepEqual(JSON.parse(seen[1]!.body), { machine_limit: null });
  });
});
