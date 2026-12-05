import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import type { AttemptTrailEntry, CallOutcome, KeySpendLimitEvent, ZDRStoredObjects } from "../src/index.js";
import { client, json, reply, scripted, type Seen } from "./helpers.js";

/** Features of the API spec at commit 6cee864: key source filter, spend_headers, tool_hold, limit_available/limit_reserved, pause_sandboxes, paused_delete_at, outcome/attempts_detail, ZDR stored objects, and key.spend_limit_exceeded webhook type. */
const recorded = json("recorded-flow.json") as Record<string, Record<string, unknown>>;
const running = recorded["sandbox_running"]!;
const PROJECT = "prj_0000000000000000000000p1";
const KEY = "key_0000000000000000000000k1";
const SANDBOX = "sbx_0000000000000000000000a1";
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;

const storedObjects: ZDRStoredObjects = {
  files: 2,
  batches: 1,
  message_batches: 0,
  cached_contents: 1,
  responses: 4,
  interactions: 0,
  unreachable: 0,
};

describe("keys fields and source filter", () => {
  const keyBody = {
    id: KEY,
    project_id: PROJECT,
    name: "ci",
    scopes: ["models", "sandboxes"],
    limit: 25,
    limit_action: "pause_sandboxes",
    spend_headers: true,
    tool_hold: "estimated",
    tool_hold_effect: "Hard for model tokens and advisory for server tools.",
    usage: 3,
    limit_remaining: 22,
    limit_reserved: 0.5,
    limit_available: 21.5,
    source: "api",
    created_at: "2026-01-01T00:00:00Z",
  };

  it("sends spend_headers, tool_hold and limit_action pause_sandboxes on create and update", async () => {
    const { fetch, seen } = scripted(
      reply(201, { ...keyBody, secret: "mdw_secret_value_00000000" }),
      reply(200, { ...keyBody, zdr: true, zdr_stored_objects: storedObjects }),
      reply(200, { ...keyBody, limit_action: null, spend_headers: false, tool_hold: "strict" }),
    );
    const c = client(fetch);

    const created = await c.keys.create({
      project_id: PROJECT,
      name: "ci",
      limit: 25,
      limit_action: "pause_sandboxes",
      spend_headers: true,
      tool_hold: "estimated",
    });
    assert.equal(created.source, "api");
    assert.equal(created.spend_headers, true);
    assert.equal(created.tool_hold, "estimated");
    assert.equal(created.tool_hold_effect, keyBody.tool_hold_effect);
    assert.equal(created.limit_action, "pause_sandboxes");
    assert.equal(created.limit_reserved, 0.5);
    assert.equal(created.limit_available, 21.5);
    assert.equal(created.secret, "mdw_secret_value_00000000");
    assert.ok(!inspect(created).includes("mdw_secret_value_00000000"));

    const updated = await c.keys.update(KEY, { limit_action: "pause_sandboxes", spend_headers: true, tool_hold: "estimated", zdr: true });
    assert.deepEqual(updated.zdr_stored_objects, storedObjects);

    const cleared = await c.keys.update(KEY, { limit_action: null, spend_headers: false, tool_hold: "strict" });
    assert.equal(cleared.limit_action, null);
    assert.equal(cleared.spend_headers, false);
    assert.equal(cleared.tool_hold, "strict");

    assert.deepEqual(seen.map(line), ["POST /v1/keys", `PATCH /v1/keys/${KEY}`, `PATCH /v1/keys/${KEY}`]);
    assert.deepEqual(JSON.parse(seen[0]!.body), {
      project_id: PROJECT,
      name: "ci",
      limit: 25,
      limit_action: "pause_sandboxes",
      spend_headers: true,
      tool_hold: "estimated",
    });
    assert.deepEqual(JSON.parse(seen[1]!.body), {
      limit_action: "pause_sandboxes",
      spend_headers: true,
      tool_hold: "estimated",
      zdr: true,
    });
    assert.deepEqual(JSON.parse(seen[2]!.body), {
      limit_action: null,
      spend_headers: false,
      tool_hold: "strict",
    });
  });

  it("sends the source filter on keys.list across pages", async () => {
    const page1 = { object: "list", data: [keyBody], has_more: true, next_cursor: "c2" };
    const page2 = { object: "list", data: [{ ...keyBody, id: "key_0000000000000000000000k2", source: "api" }], has_more: false, next_cursor: null };
    const playgroundPage = { object: "list", data: [{ ...keyBody, id: "key_0000000000000000000000p1", source: "playground" }], has_more: false, next_cursor: null };
    const { fetch, seen } = scripted(reply(200, page1), reply(200, page2), reply(200, playgroundPage));
    const c = client(fetch);

    const ids: string[] = [];
    for await (const k of c.keys.list({ source: "api", limit: 1 })) ids.push(k.id);
    assert.deepEqual(ids, [KEY, "key_0000000000000000000000k2"]);

    const pg = await c.keys.list({ source: "playground" });
    assert.equal(pg.data[0]!.source, "playground");

    assert.deepEqual(Object.fromEntries(seen[0]!.url.searchParams), { source: "api", limit: "1" });
    assert.deepEqual(Object.fromEntries(seen[1]!.url.searchParams), { source: "api", limit: "1", cursor: "c2" });
    assert.deepEqual(Object.fromEntries(seen[2]!.url.searchParams), { source: "playground" });
  });

  it("reads limit_available, limit_reserved and source from keys.get and keys.getCurrent", async () => {
    const { fetch } = scripted(reply(200, keyBody), reply(200, keyBody));
    const c = client(fetch);
    const byId = await c.keys.get(KEY);
    const current = await c.keys.getCurrent();
    for (const k of [byId, current]) {
      assert.equal(k.limit_reserved, 0.5);
      assert.equal(k.limit_available, 21.5);
      assert.equal(k.source, "api");
      assert.equal(k.spend_headers, true);
    }
  });
});

describe("sandbox paused_delete_at and spend_limit status_reason", () => {
  it("copies paused_delete_at onto Sandbox and drops it after resume/refresh", async () => {
    const paused = {
      ...running,
      status: "paused",
      status_reason: "spend_limit",
      paused_at: "2026-01-01T00:10:00Z",
      paused_delete_at: "2026-01-04T00:10:00Z",
    };
    const { fetch } = scripted(reply(200, paused), reply(200, running));
    const sandbox = await client(fetch).sandboxes.get(SANDBOX);
    assert.equal(sandbox.status, "paused");
    assert.equal(sandbox.status_reason, "spend_limit");
    assert.equal(sandbox.paused_delete_at, "2026-01-04T00:10:00Z");
    assert.equal((sandbox.toJSON() as { paused_delete_at?: string }).paused_delete_at, "2026-01-04T00:10:00Z");

    await sandbox.refresh();
    assert.equal(sandbox.status, "running");
    assert.equal(sandbox.paused_delete_at, undefined);
    assert.equal("paused_delete_at" in sandbox, false);
  });
});

describe("usage outcomes, attempts_detail, project ZDR counts and specialized model routes", () => {
  const trail: AttemptTrailEntry[] = [
    {
      attempt: 1,
      provider: "openrouter",
      provider_key_id: "pk_000000000000000000000001",
      provider_key_name: "default",
      model: "anthropic/claude-haiku-4.5",
      outcome: "refused",
      reason: "provider_key_limited",
      http_status: 402,
      duration_ms: 120,
      provider_request_id: "gen-0000000000000001",
    },
  ];

  it("sends outcome filter on usage.listRequests and parses attempts_detail and outcome fields", async () => {
    const outcome: CallOutcome = "cut_by_limit";
    const reqRecord = {
      id: "req_000000000000000000000001",
      occurred_at: "2026-01-01T00:00:00Z",
      project_id: PROJECT,
      key_id: KEY,
      kind: "call",
      provider: "openrouter",
      provider_key_name: "default",
      model: "claude-haiku-4-5",
      format: "messages",
      attempts: 1,
      attempts_detail: trail,
      usage_status: "none",
      outcome,
      last_provider_status: 402,
      committed_early: false,
      excess_usd: 0.01,
    };
    const { fetch, seen } = scripted(reply(200, { object: "list", data: [reqRecord], has_more: false, next_cursor: null }));
    const page = await client(fetch).usage.listRequests({ outcome });
    assert.equal(seen[0]!.url.searchParams.get("outcome"), "cut_by_limit");
    assert.equal(page.data[0]!.outcome, "cut_by_limit");
    assert.equal(page.data[0]!.provider_key_name, "default");
    assert.equal(page.data[0]!.last_provider_status, 402);
    assert.equal(page.data[0]!.committed_early, false);
    assert.equal(page.data[0]!.excess_usd, 0.01);
    assert.deepEqual(page.data[0]!.attempts_detail, trail);
  });

  it("parses new outcome fields on usage.getGeneration and usage.get", async () => {
    const gen = {
      id: "req_000000000000000000000002",
      provider_name: "anthropic",
      provider_key_name: "default",
      attempts_detail: trail,
      outcome: "succeeded",
      last_provider_status: 200,
      committed_early: true,
    };
    const report = {
      totals: {
        requests: 5,
        requests_served: 2,
        requests_failed: 1,
        requests_cut_by_limit: 1,
        requests_cut_by_meadow: 0,
        requests_cancelled_by_client: 1,
      },
      by_model: [{ provider: "anthropic", model: "claude-haiku-4-5", tries: 6, tries_failed: 1 }],
    };
    const { fetch } = scripted(reply(200, { data: gen }), reply(200, report));
    const c = client(fetch);
    const gotGen = await c.usage.getGeneration("req_000000000000000000000002");
    assert.equal(gotGen.outcome, "succeeded");
    assert.equal(gotGen.committed_early, true);
    assert.equal(gotGen.provider_key_name, "default");
    assert.deepEqual(gotGen.attempts_detail, trail);

    const gotUsage = await c.usage.get();
    assert.equal(gotUsage.totals.requests_cut_by_limit, 1);
    assert.equal(gotUsage.totals.requests_cut_by_meadow, 0);
    assert.equal(gotUsage.totals.requests_cancelled_by_client, 1);
    assert.equal(gotUsage.by_model[0]!.tries, 6);
    assert.equal(gotUsage.by_model[0]!.tries_failed, 1);
  });

  it("parses zdr_stored_objects on projects.update and route on models.list", async () => {
    const { fetch } = scripted(
      reply(200, { id: PROJECT, name: "app", zdr: true, zdr_stored_objects: storedObjects }),
      reply(200, {
        object: "list",
        data: [
          {
            id: "deepseek-ocr",
            object: "model",
            created: 0,
            owned_by: "deepseek",
            providers: [{ provider: "deepseek", formats: [], route: "POST /v1/tools/ocr" }],
          },
        ],
      }),
    );
    const c = client(fetch);
    const project = await c.projects.update(PROJECT, { zdr: true });
    assert.deepEqual(project.zdr_stored_objects, storedObjects);

    const models = await c.models.list();
    assert.equal(models.data[0]!.providers?.[0]!.route, "POST /v1/tools/ocr");
  });

  it("exports the KeySpendLimitEvent webhook type", () => {
    const event: KeySpendLimitEvent = {
      id: "whevt_000000000000000000000001",
      type: "key.spend_limit_exceeded",
      created_at: "2026-01-01T00:00:00Z",
      key: {
        id: KEY,
        name: "ci",
        project_id: PROJECT,
        limit: 25,
        usage: 25,
        period_start: "2026-01-01T00:00:00Z",
        action: "pause_sandboxes",
      },
    };
    assert.equal(event.type, "key.spend_limit_exceeded");
    assert.equal(event.key.action, "pause_sandboxes");
  });
});
