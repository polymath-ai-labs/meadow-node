import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { FeatureDisabledError, MeadowError, PermissionDeniedError, SandboxFailedError } from "../src/index.js";
import { client, json, reply, scripted, type Seen } from "./helpers.js";

/** Features of the API spec at commit 530b305: feature flags, the live desktop, always-on, egress, macOS. */
const recorded = json("recorded-flow.json") as Record<string, Record<string, unknown>>;
const running = recorded["sandbox_running"]!;
const ID = "sbx_0000000000000000000000a1";
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;

describe("keys.getCurrent and me.get", () => {
  it("return features and account_id", async () => {
    const key = { id: "key_000000000000000000000001", project_id: "prj_0000000000000000000000p1", account_id: "acc_0000000000000000000000a1", features: { "sandboxes-create": true, "provider-blaxel": false }, created_at: "2026-01-01T00:00:00Z" };
    const me = { object: "me", account_id: null, user: { id: "usr_1", email: "a@example.com", email_verified: true }, memberships: [], open_invites: [], features: { "session-replay": false } };
    const { fetch } = scripted(reply(200, key), reply(200, me));
    const c = client(fetch);
    const got = await c.keys.getCurrent();
    assert.equal(got.account_id, "acc_0000000000000000000000a1");
    assert.deepEqual(got.features, { "sandboxes-create": true, "provider-blaxel": false });
    const person = await c.me.get();
    assert.equal(person.account_id, null);
    assert.equal(person.features["session-replay"], false);
  });
});

describe("sandboxes.getDesktopStream", () => {
  const stream = {
    object: "desktop_stream",
    sandbox_id: ID,
    provider: "daytona",
    kind: "novnc_page",
    bearer: true,
    url: "https://6080-example.proxy.example/vnc.html?token=secret-link-token-0001",
    websocket_url: "wss://6080-example.proxy.example/websockify?token=secret-link-token-0001",
    expires_at: "2026-01-01T00:15:00Z",
    view_only: true,
  };

  it("sends ttl_seconds and view_only, and keeps the bearer links readable but out of printed output", async () => {
    const { fetch, seen } = scripted(reply(200, stream, { "x-request-id": "req_ds1" }));
    const got = await client(fetch).sandboxes.getDesktopStream(ID, { ttl_seconds: 600, view_only: true });
    assert.equal(line(seen[0]!), `GET /v1/sandboxes/${ID}/desktop/stream`);
    assert.equal(seen[0]!.url.searchParams.get("ttl_seconds"), "600");
    assert.equal(seen[0]!.url.searchParams.get("view_only"), "true");
    assert.equal(got.kind, "novnc_page");
    assert.equal(got.view_only, true);
    assert.equal(got.url, stream.url);
    assert.equal(got.websocket_url, stream.websocket_url);
    assert.equal(got._request_id, "req_ds1");
    for (const shown of [JSON.stringify(got), inspect(got)]) assert.ok(!shown.includes("secret-link-token-0001"), shown);
  });

  it("parses a vnc_websocket link with a null url, from the Sandbox handle", async () => {
    const ws = { ...stream, kind: "vnc_websocket", url: null };
    const { fetch, seen } = scripted(reply(202, running), reply(200, ws));
    const sandbox = await client(fetch).sandboxes.create({});
    const got = await sandbox.getDesktopStream();
    assert.equal(got.kind, "vnc_websocket");
    assert.equal(got.url, null);
    assert.equal(seen[1]!.url.search, "");
  });
});

describe("feature_disabled", () => {
  const body = {
    error: { type: "forbidden", code: "feature_disabled", message: "the feature provider-blaxel is turned off for this account", details: { feature: "provider-blaxel" }, outcome: "not_started", retry: "never" },
    request_id: "req_000000000000000000000fd1",
  };

  it("is a FeatureDisabledError, a PermissionDeniedError, naming the feature", async () => {
    const { fetch } = scripted(reply(403, body));
    const err = await client(fetch).sandboxes.create({ provider: { only: ["blaxel" as never] } }).catch((e: unknown) => e);
    assert.ok(err instanceof FeatureDisabledError);
    assert.ok(err instanceof PermissionDeniedError);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.status, 403);
    assert.equal(err.code, "feature_disabled");
    assert.equal(err.feature, "provider-blaxel");
    assert.equal(err.requestID, "req_000000000000000000000fd1");
    assert.match(err.message, /provider-blaxel/);
    assert.ok(String(err).startsWith("FeatureDisabledError: 403 feature_disabled: the feature provider-blaxel is turned off"));
  });

  it("leaves feature undefined when the answer has no details, and other 403s stay PermissionDeniedError", async () => {
    const { fetch } = scripted(
      reply(403, { error: { type: "forbidden", code: "feature_disabled", message: "off" } }),
      reply(403, { error: { type: "forbidden", code: "scope_missing", message: "no" } }),
    );
    const c = client(fetch);
    const first = await c.sandboxes.get(ID).catch((e: unknown) => e);
    assert.ok(first instanceof FeatureDisabledError);
    assert.equal(first.feature, undefined);
    const second = await c.sandboxes.get(ID).catch((e: unknown) => e);
    assert.ok(second instanceof PermissionDeniedError && !(second instanceof FeatureDisabledError));
  });
});

describe("always-on, egress and macOS fields", () => {
  it("send capabilities always_on, reservation and mac_model on create as given", async () => {
    const { fetch, seen } = scripted(reply(202, running));
    const body = {
      capabilities: ["always_on"],
      idle_timeout_seconds: 0,
      os: "macos" as const,
      reservation: { accept_minimum_charge: true },
      provider: { only: ["daytona"], options: { daytona: { mac_model: "m4" } } },
    };
    await client(fetch).sandboxes.create(body);
    assert.deepEqual(JSON.parse(seen[0]!.body), body);
  });

  it("parse a sandbox's timeouts, network usage, egress cost and always-on window", async () => {
    const sandbox = {
      ...running,
      timeout_seconds: 3600,
      idle_timeout_seconds: null,
      always_on: true,
      status_reason: "idle",
      always_on_window: { charged_usd: 0.5, held_usd: 1.2, window_ends_at: "2026-01-02T00:00:00Z", next_renewal_at: null, renewals: 1 },
      network_usage: { status: "measured", egress_bytes: 1024, ingress_bytes: 2048, read_at: "2026-01-01T00:00:00Z", egress_cap: { limit_gb: 1, reached_at: "2026-01-01T00:00:00Z", action: "network_blocked" } },
      cost: { cost: null, currency: "USD", cost_status: "price_unknown", egress_cost: 0.01 },
    };
    const { fetch } = scripted(reply(200, sandbox));
    const got = await client(fetch).sandboxes.get(ID);
    assert.equal(got.timeout_seconds, 3600);
    assert.equal(got.idle_timeout_seconds, null);
    assert.equal(got.always_on, true);
    assert.equal(got.status_reason, "idle");
    assert.equal(got.always_on_window?.renewals, 1);
    assert.equal(got.network_usage?.egress_bytes, 1024);
    assert.equal(got.network_usage?.egress_cap?.action, "network_blocked");
    assert.equal(got.cost?.egress_cost, 0.01);
    assert.deepEqual(got.toJSON(), sandbox);
  });

  it("parse the egress price and reserved period of a provider, and network totals in usage", async () => {
    const provider = {
      id: "modal",
      access: "direct",
      egress: { status: "listed", usd_per_gib: 0.04, free_allowance: null, source: "https://modal.example/pricing", checked_on: "2026-12-01" },
      configurations: [{ isolation: "gvisor", os: ["linux"], gpus: [], max_timeout_seconds: 86400, reserved_period_seconds: null, capabilities: [], network_usage: "measured" }],
    };
    const usage = { object: "usage", sandboxes: { by_provider: [{ provider: "modal", sandboxes: 1, sandbox_seconds: 1, cpu_seconds: 1, memory_gib_seconds: 1, disk_gib_seconds: 0, gpu_seconds: 0, cost: 0, unknown_cost_records: 0, egress_bytes: 5, ingress_bytes: 6, egress_cost: 0.0001, unknown_network_records: 0, create_ms: {} }] } };
    const { fetch } = scripted(reply(200, { providers: [provider], capabilities: [] }), reply(200, usage));
    const c = client(fetch);
    const list = await c.providers.list();
    assert.equal(list.providers[0]!.egress?.usd_per_gib, 0.04);
    assert.equal(list.providers[0]!.configurations[0]!.network_usage, "measured");
    const report = await c.usage.get();
    assert.equal(report.sandboxes?.by_provider?.[0]!.egress_cost, 0.0001);
  });

  it("send max_egress_gb and max_always_on_sandboxes on keys and projects, and null clears max_egress_gb", async () => {
    const key = { id: "key_000000000000000000000001", project_id: "prj_0000000000000000000000p1", created_at: "2026-01-01T00:00:00Z" };
    const project = { id: "prj_0000000000000000000000p1", name: "p", restricted: false, created_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(201, { ...key, secret: "mdw_x" }), reply(200, key), reply(201, project), reply(200, project));
    const c = client(fetch);
    await c.keys.create({ project_id: key.project_id, max_egress_gb: 2.5 });
    await c.keys.update(key.id, { max_egress_gb: null });
    await c.projects.create({ name: "p", max_egress_gb: 10, max_always_on_sandboxes: 2 });
    await c.projects.update(project.id, { max_egress_gb: null, max_always_on_sandboxes: 0 });
    assert.equal(JSON.parse(seen[0]!.body).max_egress_gb, 2.5);
    assert.deepEqual(JSON.parse(seen[1]!.body), { max_egress_gb: null });
    assert.equal(JSON.parse(seen[2]!.body).max_always_on_sandboxes, 2);
    assert.deepEqual(JSON.parse(seen[3]!.body), { max_egress_gb: null, max_always_on_sandboxes: 0 });
  });

  it("puts an attempt's spend_code on SandboxFailedError and in its text", async () => {
    const failed = {
      ...running,
      status: "failed",
      failure_reason: "all_providers_failed",
      attempts: [{ provider: "daytona", outcome: "no_capacity", reason: "no_capacity", detail: "the Mac has no free slot", spend_code: "key_spend_limit_exceeded" }],
    };
    const { fetch } = scripted(reply(202, failed, { "x-request-id": "req_000000000000000000000fm1" }));
    const err = await client(fetch).sandboxes.create({ os: "macos", reservation: { accept_minimum_charge: true } }).catch((e: unknown) => e);
    assert.ok(err instanceof SandboxFailedError);
    assert.equal(err.spendCode, "key_spend_limit_exceeded");
    assert.equal(err.message, `sandbox ${ID} failed: all_providers_failed (request id req_000000000000000000000fm1): daytona: the Mac has no free slot (key_spend_limit_exceeded)`);
  });

  it("parse the new provider slugs and still parse one nobody knows", async () => {
    const list = { object: "list", has_more: false, next_cursor: null, data: ["blaxel", "vercel", "instabox", "boat", "primeintellect", "tomorrowcloud"].map((p, i) => ({ ...running, id: `sbx_00000000000000000000000${i}`, provider: p })) };
    const { fetch } = scripted(reply(200, list));
    const page = await client(fetch).sandboxes.list();
    assert.deepEqual(page.data.map((s) => s.provider), ["blaxel", "vercel", "instabox", "boat", "primeintellect", "tomorrowcloud"]);
  });
});
