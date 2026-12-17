import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BadRequestError,
  ConflictError,
  InternalServerError,
  MeadowError,
  Machine,
  MachineFailedError,
  UnprocessableEntityError,
  type MachineCreate,
} from "../src/index.js";
import { client, json, reply, scripted, type Seen } from "./helpers.js";

/** Answers recorded from a live run on 2026-12-03, with synthetic ids and times. */
const recorded = json("recorded-flow.json") as Record<string, Record<string, unknown>>;
const running = recorded["machine_running"]!;
const paused = recorded["machine_paused"]!;
const resumed = recorded["machine_resumed"]!;
const ID = "mch_0000000000000000000000a1";
const SNAP = "snap_0000000000000000000000s1";
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;
const server500 = () => reply(500, { error: { type: "internal", message: "boom" } }, { "retry-after": "0" });
const rid = (id: string) => ({ "x-request-id": id });

function failed(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...running,
    status: "failed",
    failure_reason: "image_pull_failed",
    provider: null,
    attempts: [{ provider: "daytona", outcome: "error", reason: "image_pull_failed", detail: "pull access denied for ghcr.io/example/none" }],
    ...overrides,
  };
}

describe("machines.update", () => {
  it("retries a fixed lifetime after a 500 but never adds time twice", async () => {
    const { fetch, seen } = scripted(server500(), server500(), reply(200, { ...running, auto_extend_while_active: true }));
    const c = client(fetch, { maxRetries: 1 });
    await assert.rejects(c.machines.update(ID, { extend_by_seconds: 60 }), InternalServerError);
    assert.equal(seen.length, 1);
    const machine = await c.machines.update(ID, { timeout_seconds: 3600 });
    assert.equal(machine.auto_extend_while_active, true);
    assert.equal(seen.length, 3);
  });
});

describe("machines.create", () => {
  it("sends no image when none is given, and every new create field as given", async () => {
    const { fetch, seen } = scripted(reply(202, running), reply(202, running));
    const c = client(fetch);
    await c.machines.create({ wait: true });
    assert.deepEqual(JSON.parse(seen[0]!.body), {});
    const body: MachineCreate = {
      capabilities: ["pause", "desktop"],
      snapshot_id: SNAP,
      agent: "claude-code",
      agent_sign_in: "experts",
      gpu: { type: ["H100"], count: 2 },
      isolation: "vm",
      os: "linux",
      provider: { order: ["daytona"], only: ["daytona", "modal"], ignore: ["e2b"], options: { modal: { environment: "main" } } },
      volumes: [{ id: "vol_0000000000000000000000v1", path: "/data", read_only: true }],
    };
    await c.machines.create(body);
    assert.deepEqual(JSON.parse(seen[1]!.body), body);
  });

  it("takes the top-level gpu as a string", async () => {
    const { fetch, seen } = scripted(reply(202, running));
    await client(fetch).machines.create({ gpu: "H100" });
    assert.deepEqual(JSON.parse(seen[0]!.body), { gpu: "H100" });
  });

  it("makes one machine even when a caller passes count", async () => {
    const { fetch, seen } = scripted(reply(202, running));
    await client(fetch).machines.create({ image: "python:3.12-slim", count: 3 } as never);
    assert.deepEqual(JSON.parse(seen[0]!.body), { image: "python:3.12-slim" });
  });

  it("returns the recorded machine with its new fields", async () => {
    const { fetch } = scripted(reply(202, running, rid("req_c1")));
    const machine = await client(fetch).machines.create({ capabilities: ["pause"], provider: { only: ["daytona"] }, wait: true });
    assert.equal(machine.status, "running");
    assert.deepEqual(machine.capabilities, ["pause", "snapshot", "volumes", "docker", "desktop"]);
    assert.equal(machine.isolation, "container");
    assert.equal(machine.image, "daytonaio/sandbox:0.11.0");
    assert.equal(machine.paused_at, null);
    assert.equal(machine._request_id, "req_c1");
    assert.deepEqual(machine.toJSON(), running);
  });

  it("throws MachineFailedError when the machine in the answer is failed", async () => {
    const { fetch } = scripted(reply(202, failed(), rid("req_000000000000000000000f02")));
    const err = await client(fetch)
      .machines.create({ image: "ghcr.io/example/none:none", wait: true })
      .catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.machineId, ID);
    assert.equal(err.code, "image_pull_failed");
    assert.equal(err.requestID, "req_000000000000000000000f02");
    assert.equal(err.attempts.length, 1);
    assert.equal(err.machine?.status, "failed");
    assert.deepEqual(err.startedMachineIds, []);
    assert.equal(
      err.message,
      `machine ${ID} failed: image_pull_failed (request id req_000000000000000000000f02): daytona: pull access denied for ghcr.io/example/none`,
    );
    assert.equal(String(err), `MachineFailedError: ${err.message}`);
  });

  it("throws MachineFailedError without wait too, and copes with no reason and no attempts", async () => {
    const { fetch } = scripted(reply(202, failed({ failure_reason: null, attempts: [] })));
    const err = await client(fetch).machines.create({ provider: { only: ["e2b" as never] } }).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.equal(err.code, undefined);
    assert.equal(err.requestID, undefined);
    assert.equal(err.message, `machine ${ID} failed`);
  });

  it("redacts a key-shaped value and escapes control characters in the failure text", async () => {
    const attempts = [{ provider: "modal", outcome: "error", detail: "token mdw_live_0123456789abcdef\nleaked" }];
    const { fetch } = scripted(reply(202, failed({ attempts })));
    const err = await client(fetch).machines.create({}).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.ok(err.message.endsWith("modal: token [redacted]\\u000aleaked"), err.message);
  });

  it("redacts what the create sent from every shown field of a MachineFailedError", async () => {
    const secret = "env-value-sent-by-the-caller-0001";
    const attempts = [{ provider: "daytona", outcome: "error", detail: `start failed with TOKEN=${secret}` }];
    const body = failed({ attempts, failure_reason: `reason ${secret}` });
    const { fetch } = scripted(reply(202, body));
    const err = await client(fetch).machines.create({ env: { TOKEN: secret } }).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    for (const shown of [err.message, String(err), err.code ?? "", err.machineId ?? "", err.requestID ?? "", JSON.stringify(err)]) {
      assert.ok(!shown.includes(secret), shown);
    }
    assert.match(err.message, /daytona: start failed with TOKEN=\[redacted\]$/);

    const batch = { object: "list", data: [{ index: 0, machine: null, error: { type: "provider_error", code: "error", message: `refused ${secret}` } }] };
    const second = scripted(reply(202, batch));
    const batchErr = await client(second.fetch).machines.createBatch({ count: 1, env: { TOKEN: secret } }).catch((e: unknown) => e);
    assert.ok(batchErr instanceof MachineFailedError);
    assert.ok(!batchErr.message.includes(secret), batchErr.message);
  });

  it("a Machine's waitRunning redacts what its create sent, and Machines.waitRunning the client's key", async () => {
    const secret = "env-value-sent-by-the-caller-0002";
    const key = "mdw_test_0000000000000000";
    const attempts = [{ provider: "daytona", outcome: "error", detail: `died with ${secret} and ${key}` }];
    const { fetch } = scripted(reply(202, { ...running, status: "creating" }), reply(200, failed({ attempts })), reply(200, failed({ attempts })));
    const c = client(fetch);
    const machine = await c.machines.create({ env: { TOKEN: secret } });
    const err = await machine.waitRunning({ interval: 1 }).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.ok(!err.message.includes(secret) && !err.message.includes(key), err.message);
    const plain = await c.machines.waitRunning(ID, { interval: 1 }).catch((e: unknown) => e);
    assert.ok(plain instanceof MachineFailedError);
    assert.ok(!plain.message.includes(key), plain.message);
  });

  it("a 400 no_eligible_provider carries the code, the details and the request id", async () => {
    const body = recorded["no_eligible_provider"]!;
    const { fetch } = scripted(reply(400, body, rid("req_000000000000000000000f01")));
    const err = await client(fetch).machines.create({ isolation: "vm", provider: { only: ["daytona"] } }).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.equal(err.code, "no_eligible_provider");
    assert.equal(err.requestID, "req_000000000000000000000f01");
    const details = err.details as { excluded: { provider: string; reason: string }[] };
    assert.equal(details.excluded[0]!.reason, "isolation");
    assert.match(String(err), /^BadRequestError: 400 no_eligible_provider: no provider in the route can serve this request: daytona \(.*\) details: \{"excluded":\[\{.*"reason":"isolation".*\}\]\} \(request_id: req_000000000000000000000f01\)$/);
    assert.equal(Object.keys(err).includes("details"), false);
  });

  it("a 422 no_provider_key carries the code and the request id, and has no details", async () => {
    const { fetch } = scripted(reply(422, recorded["no_provider_key"]!));
    const err = await client(fetch).machines.create({ provider: { only: ["e2b" as never] }, wait: true }).catch((e: unknown) => e);
    assert.ok(err instanceof UnprocessableEntityError);
    assert.equal(err.code, "no_provider_key");
    assert.equal(err.requestID, "req_000000000000000000000f01");
    assert.equal(err.details, undefined);
    assert.ok(String(err).startsWith("UnprocessableEntityError: 422 no_provider_key: no usable machine provider key"));
    assert.ok(!String(err).includes("details:"));
  });
});

describe("machines.createBatch", () => {
  const copyId = (n: number) => `mch_00000000000000000000000${n}`;
  const copy = (n: number, status = "creating") => ({ ...running, id: copyId(n), status });

  it("returns every copy as a Machine, with the batch's request id", async () => {
    const batch = { object: "list", data: [0, 1, 2].map((i) => ({ index: i, machine: copy(i), error: null })) };
    const { fetch, seen } = scripted(reply(202, batch, rid("req_b1")));
    const copies = await client(fetch).machines.createBatch({ snapshot_id: SNAP, count: 3, wait: true });
    assert.deepEqual(JSON.parse(seen[0]!.body), { snapshot_id: SNAP, count: 3 });
    assert.equal(seen[0]!.url.searchParams.get("wait"), "true");
    assert.ok(seen[0]!.headers.get("idempotency-key"));
    assert.equal(copies.length, 3);
    assert.ok(copies.every((s) => s instanceof Machine));
    assert.deepEqual(copies.map((s) => s._request_id), ["req_b1", "req_b1", "req_b1"]);
    assert.equal(copies._request_id, "req_b1");
  });

  it("takes the single machine that count 1 answers with", async () => {
    const { fetch } = scripted(reply(202, running));
    const copies = await client(fetch).machines.createBatch({ count: 1 });
    assert.deepEqual(copies.map((s) => s.id), [ID]);
  });

  it("throws MachineFailedError naming the copies that did start, when one failed", async () => {
    const batch = {
      object: "list",
      data: [
        { index: 0, machine: copy(0, "running"), error: null },
        { index: 1, machine: { ...failed(), id: copyId(1) }, error: null },
        { index: 2, machine: copy(2), error: null },
      ],
    };
    const { fetch } = scripted(reply(202, batch, rid("req_b2")));
    const err = await client(fetch).machines.createBatch({ count: 3, wait: true }).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.equal(err.machineId, copyId(1));
    assert.equal(err.code, "image_pull_failed");
    assert.equal(err.requestID, "req_b2");
    assert.deepEqual(err.startedMachineIds, [copyId(0), copyId(2)]);
    assert.equal(err.items?.length, 3);
  });

  it("throws MachineFailedError for a copy that has an error and no machine", async () => {
    const batch = {
      object: "list",
      data: [
        { index: 0, machine: copy(0), error: null },
        { index: 1, machine: null, error: { type: "provider_error", code: "no_capacity", message: "no capacity at daytona" } },
      ],
    };
    const { fetch } = scripted(reply(202, batch, rid("req_b3")));
    const err = await client(fetch).machines.createBatch({ count: 2 }).catch((e: unknown) => e);
    assert.ok(err instanceof MachineFailedError);
    assert.equal(err.machineId, undefined);
    assert.equal(err.code, "no_capacity");
    assert.equal(err.message, "machine copy 1 failed: no_capacity (request id req_b3): no capacity at daytona");
    assert.deepEqual(err.startedMachineIds, [copyId(0)]);
  });
});

describe("pause and resume", () => {
  it("pause answers with the machine paused, and resume with it running", async () => {
    const { fetch, seen } = scripted(reply(200, paused), reply(200, resumed));
    const c = client(fetch);
    const p = await c.machines.pause(ID);
    assert.equal(p.status, "paused");
    assert.equal(typeof p.paused_at, "string");
    const r = await c.machines.resume(ID);
    assert.equal(r.status, "running");
    assert.equal(r.paused_at, null);
    assert.deepEqual(seen.map(line), [`POST /v1/machines/${ID}/pause`, `POST /v1/machines/${ID}/resume`]);
    assert.equal(seen[0]!.body, "");
  });

  it("are retried on a 5xx, since a repeat changes nothing", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, paused));
    await client(fetch).machines.pause(ID);
    assert.equal(seen.length, 2);
  });

  it("update the fields of a Machine handle", async () => {
    const { fetch } = scripted(reply(202, running), reply(200, paused, rid("req_p1")), reply(200, resumed));
    const machine = await client(fetch).machines.create({});
    assert.equal(await machine.pause(), machine);
    assert.equal(machine.status, "paused");
    assert.equal(machine._request_id, "req_p1");
    await machine.resume();
    assert.equal(machine.status, "running");
  });

  it("a command on a paused machine is a ConflictError", async () => {
    const { fetch } = scripted(reply(409, recorded["exec_while_paused"]!));
    const err = await client(fetch).machines.exec(ID, "true").catch((e: unknown) => e);
    assert.ok(err instanceof ConflictError);
    assert.equal(err.message, "machine is paused; resume it first");
  });
});

describe("snapshots", () => {
  it("machines.snapshot sends the body and the wait, with an Idempotency-Key, and is sent once on a 5xx", async () => {
    const { fetch, seen } = scripted(reply(202, recorded["snapshot_creating"]!), server500());
    const c = client(fetch);
    const snap = await c.machines.snapshot(ID, { name: "after-setup", ttl_seconds: 3600, memory: false, end_machine: false, wait: false });
    assert.equal(snap.status, "creating");
    assert.equal(line(seen[0]!), `POST /v1/machines/${ID}/snapshot`);
    assert.deepEqual(JSON.parse(seen[0]!.body), { name: "after-setup", ttl_seconds: 3600, memory: false, end_machine: false });
    assert.equal(seen[0]!.url.searchParams.get("wait"), "false");
    assert.ok(seen[0]!.headers.get("idempotency-key"));
    await assert.rejects(c.machines.snapshot(ID));
    assert.equal(seen.length, 2);
  });

  it("a Machine handle takes a snapshot of itself", async () => {
    const { fetch, seen } = scripted(reply(202, running), reply(201, recorded["snapshot_ready"]!));
    const machine = await client(fetch).machines.create({});
    const snap = await machine.snapshot({ name: "after-setup" });
    assert.equal(snap.status, "ready");
    assert.equal(line(seen[1]!), `POST /v1/machines/${ID}/snapshot`);
  });

  it("list, get and delete", async () => {
    const list = { object: "list", data: [recorded["snapshot_ready"]], has_more: false, next_cursor: null };
    const deleting = { ...recorded["snapshot_ready"], status: "deleting" };
    const { fetch, seen } = scripted(reply(200, list), reply(200, recorded["snapshot_ready"]!, rid("req_s1")), reply(204), reply(202, deleting));
    const c = client(fetch);
    const page = await c.snapshots.list({ machine_id: ID });
    assert.equal(page.data[0]!.id, SNAP);
    assert.equal(seen[0]!.url.searchParams.get("machine_id"), ID);
    const got = await c.snapshots.get(SNAP);
    assert.equal(got._request_id, "req_s1");
    assert.equal(await c.snapshots.delete(SNAP), null);
    assert.equal((await c.snapshots.delete(SNAP))?.status, "deleting");
    assert.deepEqual(seen.map(line).slice(1), [`GET /v1/snapshots/${SNAP}`, `DELETE /v1/snapshots/${SNAP}`, `DELETE /v1/snapshots/${SNAP}`]);
  });

  it("waitReady polls until ready", async () => {
    const { fetch, seen } = scripted(reply(200, recorded["snapshot_creating"]!), reply(200, recorded["snapshot_ready"]!));
    const snap = await client(fetch).snapshots.waitReady(SNAP, { interval: 1 });
    assert.equal(snap.status, "ready");
    assert.equal(seen.length, 2);
  });

  it("waitReady throws on failed, naming the error, and on deleting", async () => {
    for (const [status, text] of [
      ["failed", "The snapshot is failed: provider refused."],
      ["deleting", "The snapshot is deleting."],
    ] as const) {
      const body = { ...recorded["snapshot_creating"], status, error: status === "failed" ? "provider refused" : null };
      const { fetch } = scripted(reply(200, body));
      const err = await client(fetch).snapshots.waitReady(SNAP, { interval: 1 }).catch((e: unknown) => e);
      assert.ok(err instanceof MeadowError);
      assert.equal(err.message, text);
    }
  });

  it("waitReady checks its timeout and interval before a poll", async () => {
    const { fetch, seen } = scripted();
    await assert.rejects(client(fetch).snapshots.waitReady(SNAP, { timeout: 0 }), /The timeout of waitReady must be/);
    await assert.rejects(client(fetch).snapshots.waitReady(SNAP, { interval: -1 }), /The interval of waitReady must be/);
    assert.equal(seen.length, 0);
  });
});

describe("desktop", () => {
  it("getDesktopScreen returns the PNG bytes", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const { fetch, seen } = scripted(new Response(png, { status: 200, headers: { "content-type": "image/png" } }));
    const bytes = await client(fetch).machines.getDesktopScreen(ID);
    assert.deepEqual([...bytes], [...png]);
    assert.equal(line(seen[0]!), `GET /v1/machines/${ID}/desktop/screen`);
    assert.match(seen[0]!.headers.get("accept") ?? "", /image\/png/);
  });

  it("a desktop the image lacks is a BadRequestError with details.missing", async () => {
    const body = { error: { type: "invalid_request", code: "unsupported", message: "missing desktop packages", details: { missing: ["xvfb"] } } };
    const { fetch } = scripted(reply(400, body));
    const err = await client(fetch).machines.getDesktopScreen(ID).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.deepEqual(err.details, { missing: ["xvfb"] });
  });

  it("sendDesktopInput sends the input and is sent once on a 5xx", async () => {
    const { fetch, seen } = scripted(reply(204), server500());
    const c = client(fetch);
    await c.machines.sendDesktopInput(ID, { type: "key", keys: ["ctrl", "c"] });
    assert.equal(line(seen[0]!), `POST /v1/machines/${ID}/desktop/input`);
    assert.deepEqual(JSON.parse(seen[0]!.body), { type: "key", keys: ["ctrl", "c"] });
    await assert.rejects(c.machines.sendDesktopInput(ID, { type: "click", x: 1, y: 2 }));
    assert.equal(seen.length, 2);
  });
});

describe("volumes", () => {
  const volume = { id: "vol_0000000000000000000000v1", name: "pip-cache", status: "unbound", provider: null, created_at: "2026-01-01T00:00:00Z" };

  it("create sends the name with an Idempotency-Key and is retried with the same key", async () => {
    const { fetch, seen } = scripted(server500(), reply(201, volume));
    const got = await client(fetch).volumes.create({ name: "pip-cache" });
    assert.equal(got.status, "unbound");
    assert.equal(seen.length, 2);
    assert.deepEqual(JSON.parse(seen[0]!.body), { name: "pip-cache" });
    assert.ok(seen[0]!.headers.get("idempotency-key"));
    assert.equal(seen[0]!.headers.get("idempotency-key"), seen[1]!.headers.get("idempotency-key"));
  });

  it("list, get and delete, where 204 is null and 202 is the volume deleting", async () => {
    const list = { object: "list", data: [volume], has_more: false, next_cursor: null };
    const { fetch, seen } = scripted(reply(200, list), reply(200, volume), reply(204), reply(202, { ...volume, status: "deleting" }));
    const c = client(fetch);
    assert.equal((await c.volumes.list({ limit: 10 })).data[0]!.name, "pip-cache");
    assert.equal(seen[0]!.url.searchParams.get("limit"), "10");
    assert.equal((await c.volumes.get(volume.id)).id, volume.id);
    assert.equal(await c.volumes.delete(volume.id), null);
    assert.equal((await c.volumes.delete(volume.id))?.status, "deleting");
    assert.deepEqual(seen.map(line).slice(1), [`GET /v1/volumes/${volume.id}`, `DELETE /v1/volumes/${volume.id}`, `DELETE /v1/volumes/${volume.id}`]);
  });

  it("a volume a live machine mounts cannot be deleted: ConflictError", async () => {
    const { fetch } = scripted(reply(409, { error: { type: "conflict", code: "conflict", message: "volume is mounted by a live machine" } }));
    await assert.rejects(client(fetch).volumes.delete(volume.id), ConflictError);
  });
});

describe("providers, agent sign-ins, registered images and Modal environments", () => {
  it("providers.list and providers.get", async () => {
    const provider = { id: "daytona", access: "direct", configurations: [{ isolation: "container", os: ["linux"], gpus: [], max_timeout_seconds: null, capabilities: ["pause"] }] };
    const { fetch, seen } = scripted(reply(200, { providers: [provider], capabilities: [{ name: "pause", meaning: "can pause" }] }), reply(200, provider));
    const c = client(fetch);
    const all = await c.providers.list();
    assert.equal(all.providers[0]!.id, "daytona");
    assert.equal(all.capabilities[0]!.name, "pause");
    assert.equal((await c.providers.get("daytona")).access, "direct");
    assert.deepEqual(seen.map(line), ["GET /v1/providers", "GET /v1/providers/daytona"]);
  });

  it("agentCredentials.put uses the unnamed route without a name and the named one with it, never sending name in the body", async () => {
    const stored = { agent: "claude-code", name: "experts", project_id: "prj_0000000000000000000000p1", last4: "abcd", last_used_at: null, created_by_user_id: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(200, { ...stored, agent: "codex", name: "default" }), reply(200, stored), reply(204), reply(204), reply(200, { object: "list", has_more: false, data: [stored] }));
    const c = client(fetch);
    await c.agentCredentials.put("codex", { credential: '{"tokens":{}}' });
    await c.agentCredentials.put("claude-code", { credential: "sk-ant-oat01-placeholder-token", name: "experts" });
    await c.agentCredentials.delete("codex");
    await c.agentCredentials.delete("claude-code", { name: "experts" });
    const list = await c.agentCredentials.list();
    assert.equal(list.data[0]!.name, "experts");
    assert.deepEqual(seen.map(line), [
      "PUT /v1/agent-credentials/codex",
      "PUT /v1/agent-credentials/claude-code/experts",
      "DELETE /v1/agent-credentials/codex",
      "DELETE /v1/agent-credentials/claude-code/experts",
      "GET /v1/agent-credentials",
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { credential: '{"tokens":{}}' });
    assert.deepEqual(JSON.parse(seen[1]!.body), { credential: "sk-ant-oat01-placeholder-token" });
  });

  it("a credential the server echoes in an error is redacted", async () => {
    const token = "sk-ant-oat01-echoed-credential-value";
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", code: "parameter_invalid", message: `bad token ${token}` } }));
    const err = await client(fetch).agentCredentials.put("claude-code", { credential: token }).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.ok(!String(err).includes(token), String(err));
  });

  it("images.register sends builds and no Dockerfile or wait", async () => {
    const image = { id: "img_000000000000000000000001", builds: [{ provider: "modal", status: "ready", registered: true }], created_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(200, image));
    const got = await client(fetch).images.register({ name: "base", builds: [{ provider: "modal", provider_image_ref: "im-0000000000000000000000" }] });
    assert.equal(got.builds[0]!.registered, true);
    assert.equal(line(seen[0]!), "POST /v1/images");
    assert.equal(seen[0]!.url.search, "");
    assert.deepEqual(JSON.parse(seen[0]!.body), { name: "base", builds: [{ provider: "modal", provider_image_ref: "im-0000000000000000000000" }] });
    assert.ok(seen[0]!.headers.get("idempotency-key"));
  });

  it("providerKeys.listModalEnvironments sends the token and returns the environments", async () => {
    const { fetch, seen } = scripted(reply(200, { object: "list", has_more: false, data: [{ name: "main", default: true, role: "contributor" }] }));
    const envs = await client(fetch).providerKeys.listModalEnvironments({ token_id: "ak-0000000000000000", token_secret: "as-0000000000000000" });
    assert.equal(envs.data[0]!.name, "main");
    assert.equal(line(seen[0]!), "POST /v1/provider-keys/modal/environments");
    assert.deepEqual(JSON.parse(seen[0]!.body), { token_id: "ak-0000000000000000", token_secret: "as-0000000000000000" });
  });
});

describe("default_output_cap", () => {
  it("is sent on key and project creates and updates, and null clears it", async () => {
    const key = { id: "key_000000000000000000000001", project_id: "prj_0000000000000000000000p1", created_at: "2026-01-01T00:00:00Z" };
    const project = { id: "prj_0000000000000000000000p1", name: "p", restricted: false, created_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(201, { ...key, secret: "mdw_x" }), reply(200, key), reply(201, project), reply(200, project));
    const c = client(fetch);
    await c.keys.create({ project_id: key.project_id, default_output_cap: 16000 });
    await c.keys.update(key.id, { default_output_cap: null });
    await c.projects.create({ name: "p", default_output_cap: 4000 });
    await c.projects.update(project.id, { default_output_cap: null });
    assert.equal(JSON.parse(seen[0]!.body).default_output_cap, 16000);
    assert.deepEqual(JSON.parse(seen[1]!.body), { default_output_cap: null });
    assert.equal(JSON.parse(seen[2]!.body).default_output_cap, 4000);
    assert.deepEqual(JSON.parse(seen[3]!.body), { default_output_cap: null });
  });
});
