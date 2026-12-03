import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MeadowError, SandboxFailedError } from "../src/index.js";
import { client, json, reply, scripted } from "./helpers.js";

/**
 * The API can add an enum value at any time (its changelog says so). A value
 * this SDK does not know must parse as it came, through the same path a real
 * response takes, and a wait helper must neither throw on it nor report
 * success.
 */
const recorded = json("recorded-flow.json") as Record<string, Record<string, unknown>>;
const running = recorded["sandbox_running"]!;
const ID = "sbx_0000000000000000000000a1";
const SNAP = "snap_0000000000000000000000s1";

const invented = {
  ...running,
  status: "hibernating",
  provider: "newcloud",
  failure_reason: "new_reason",
  agent: "new-agent",
  attempts: [{ provider: "newcloud", outcome: "teleported", reason: "new_attempt_reason", detail: "x" }],
  skipped_providers: [{ provider: "newcloud", reason: "new_skip", health_state: "new_health", consecutive_failures: 1, skipped_at: "2026-01-01T00:00:00Z" }],
  cost: { cost: null, cost_status: "new_cost_status", cost_reason: "new_cost_reason", currency: "USD" },
  gpu: { type: ["NEWGPU"], count: 1 },
  isolation: "new_isolation",
  os: "plan9",
  capabilities: ["new_capability"],
  billing: "new_billing",
};

describe("enum values this SDK does not know", () => {
  it("parse through create, get and list as they came", async () => {
    const list = { object: "list", data: [invented], has_more: false, next_cursor: null };
    const { fetch } = scripted(reply(202, invented), reply(200, invented), reply(200, list));
    const c = client(fetch);
    for (const sandbox of [await c.sandboxes.create({}), await c.sandboxes.get(ID), (await c.sandboxes.list()).data[0]!]) {
      assert.equal(sandbox.status, "hibernating");
      assert.equal(sandbox.provider, "newcloud");
      assert.equal(sandbox.failure_reason, "new_reason");
      assert.equal(sandbox.attempts?.[0]!.outcome, "teleported");
      assert.equal(sandbox.attempts?.[0]!.reason, "new_attempt_reason");
      assert.equal(sandbox.skipped_providers?.[0]!.provider, "newcloud");
      assert.equal(sandbox.cost?.cost_status, "new_cost_status");
      assert.equal(sandbox.agent, "new-agent");
      assert.deepEqual(sandbox.toJSON(), invented);
    }
  });

  it("in a batch create parse too", async () => {
    const batch = { object: "list", data: [{ index: 0, sandbox: invented, error: null }] };
    const { fetch } = scripted(reply(202, batch));
    const [copy] = await client(fetch).sandboxes.createBatch({ count: 1 });
    assert.equal(copy!.status, "hibernating");
  });

  it("parse in a snapshot, a volume, an image build, a provider, a route and an exec", async () => {
    const snapshot = { ...recorded["snapshot_creating"], status: "thawing", provider: "newcloud" };
    const volume = { id: "vol_0000000000000000000000v1", name: "v", status: "replicating", provider: "newcloud", created_at: "2026-01-01T00:00:00Z" };
    const image = { id: "img_000000000000000000000001", status: "archived", builds: [{ provider: "newcloud", status: "queued_elsewhere" }], created_at: "2026-01-01T00:00:00Z" };
    const provider = { id: "newcloud", access: "new_access", configurations: [{ isolation: "new_isolation", os: ["plan9"], gpus: [], max_timeout_seconds: null, capabilities: ["teleport"] }] };
    const route = { object: "sandbox_route", candidates: [{ provider: "newcloud" }], excluded: [{ provider: "newcloud", reason: "new_reason" }] };
    const exec = { id: "exe_000000000000000000000001", status: "suspended", stdout: "", stderr: "" };
    const { fetch } = scripted(reply(200, snapshot), reply(200, volume), reply(200, image), reply(200, provider), reply(200, route), reply(200, exec));
    const c = client(fetch);
    assert.equal((await c.snapshots.get(SNAP)).status, "thawing");
    assert.equal((await c.volumes.get(volume.id)).status, "replicating");
    const img = await c.images.get(image.id);
    assert.equal(img.status, "archived");
    assert.equal(img.builds[0]!.status, "queued_elsewhere");
    assert.equal((await c.providers.get("newcloud")).configurations[0]!.isolation, "new_isolation");
    assert.equal((await c.sandboxes.previewRoute({})).excluded[0]!.provider, "newcloud");
    assert.equal((await c.sandboxes.getExec(ID, exec.id)).status, "suspended");
  });

  it("parse in an error body: an unknown type, retry and outcome", async () => {
    const body = { error: { type: "brand_new_type", code: "brand_new_code", message: "m", retry: "someday", outcome: "maybe" }, request_id: "req_000000000000000000000001" };
    const { fetch } = scripted(reply(400, body));
    const err = await client(fetch).sandboxes.get(ID).catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError);
    assert.equal((err as { type?: string }).type, "brand_new_type");
    assert.equal((err as { code?: string }).code, "brand_new_code");
  });

  it("a failed sandbox with an unknown failure_reason still throws SandboxFailedError with that code", async () => {
    const { fetch } = scripted(reply(202, { ...invented, status: "failed" }));
    const err = await client(fetch).sandboxes.create({}).catch((e: unknown) => e);
    assert.ok(err instanceof SandboxFailedError);
    assert.equal(err.code, "new_reason");
    assert.match(err.message, /newcloud: x$/);
  });
});

describe("wait helpers on a status this SDK does not know", () => {
  it("waitRunning keeps polling past an unknown status, then returns once running", async () => {
    const { fetch, seen } = scripted(reply(200, invented), reply(200, { ...invented, status: "warming" }), reply(200, running));
    const sandbox = await client(fetch).sandboxes.waitRunning(ID, { interval: 1 });
    assert.equal(sandbox.status, "running");
    assert.equal(seen.length, 3);
  });

  it("waitRunning never reports an unknown status as running: it times out naming it", async () => {
    const fetch = async () => reply(200, invented);
    const err = await client(fetch).sandboxes.waitRunning(ID, { timeout: 60, interval: 5 }).catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, "The sandbox was still hibernating when the wait ended.");
  });

  it("waitRunning stops on paused, which a sandbox does not leave on its own", async () => {
    const { fetch } = scripted(reply(200, recorded["sandbox_paused"]!));
    const err = await client(fetch).sandboxes.waitRunning(ID).catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError && !(err instanceof SandboxFailedError));
    assert.equal(err.message, "The sandbox is paused.");
  });

  it("waitRunning throws SandboxFailedError with the request id of the poll that saw the failure", async () => {
    const failed = { ...running, status: "failed", failure_reason: "image_pull_failed", attempts: [{ provider: "daytona", outcome: "error", detail: "pull denied" }] };
    const { fetch } = scripted(reply(200, { ...running, status: "creating" }), reply(200, failed, { "x-request-id": "req_000000000000000000000f09" }));
    const err = await client(fetch).sandboxes.waitRunning(ID, { interval: 1 }).catch((e: unknown) => e);
    assert.ok(err instanceof SandboxFailedError);
    assert.equal(err.requestID, "req_000000000000000000000f09");
    assert.equal(err.message, `sandbox ${ID} failed: image_pull_failed (request id req_000000000000000000000f09): daytona: pull denied`);
  });

  it("waitReady keeps polling past an unknown snapshot status, then returns once ready", async () => {
    const thawing = { ...recorded["snapshot_creating"], status: "thawing" };
    const { fetch, seen } = scripted(reply(200, thawing), reply(200, recorded["snapshot_ready"]!));
    const snap = await client(fetch).snapshots.waitReady(SNAP, { interval: 1 });
    assert.equal(snap.status, "ready");
    assert.equal(seen.length, 2);
  });

  it("waitReady never reports an unknown status as ready: it times out naming it", async () => {
    const fetch = async () => reply(200, { ...recorded["snapshot_creating"], status: "thawing" });
    const err = await client(fetch).snapshots.waitReady(SNAP, { timeout: 60, interval: 5 }).catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, "The snapshot was still thawing when the wait ended.");
  });
});
