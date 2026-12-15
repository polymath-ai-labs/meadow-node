import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InternalServerError, Meadow, NotFoundError } from "../src/index.js";
import { client, json, reply, scripted } from "./helpers.js";

const budget = json("budget.json") as Record<string, unknown>;

describe("budgets", () => {
  it("acts on the account budget by default", async () => {
    const { fetch, seen } = scripted(reply(200, budget), reply(200, budget), reply(204));
    const c = client(fetch);
    const got = await c.budgets.get();
    assert.equal(got.id, "bud_0000000000000000000000b1");
    await c.budgets.set({ limit_usd: "100.00", reset_interval: "monthly" } as never);
    await c.budgets.delete();
    assert.deepEqual(
      seen.map((s) => `${s.method} ${s.url.pathname}`),
      ["GET /v1/budget", "PUT /v1/budget", "DELETE /v1/budget"],
    );
    assert.deepEqual(JSON.parse(seen[1]!.body), { limit_usd: "100.00", reset_interval: "monthly" });
  });

  it("acts on a project budget with getProject, setProject and deleteProject", async () => {
    const { fetch, seen } = scripted(reply(200, { ...budget, scope: "project" }), reply(200, budget), reply(204));
    const c = client(fetch);
    await c.budgets.getProject("prj_0000000000000000000000p1");
    await c.budgets.setProject("prj_0000000000000000000000p1", { limit_usd: "5.00", reset_interval: "daily" } as never);
    await c.budgets.deleteProject("prj_0000000000000000000000p1");
    assert.deepEqual(
      seen.map((s) => `${s.method} ${s.url.pathname}`),
      [
        "GET /v1/projects/prj_0000000000000000000000p1/budget",
        "PUT /v1/projects/prj_0000000000000000000000p1/budget",
        "DELETE /v1/projects/prj_0000000000000000000000p1/budget",
      ],
    );
    assert.deepEqual(JSON.parse(seen[1]!.body), { limit_usd: "5.00", reset_interval: "daily" });
  });

  it("the account methods take no project, so an unset project id cannot reach the account budget", async () => {
    const { fetch, seen } = scripted(reply(204));
    const c = client(fetch);
    // A stray option is not read as a project: the account budget is the only target.
    await c.budgets.delete({ projectId: "prj_0000000000000000000000p1" } as never);
    assert.equal(seen[0]!.url.pathname, "/v1/budget");
    const projectId: string | undefined = undefined;
    await assert.rejects(c.budgets.deleteProject(projectId as unknown as string));
    assert.equal(seen.length, 1);
  });

  it("retries a set on a 5xx, as a PUT is safe to repeat", async () => {
    const { fetch, seen } = scripted(reply(500, { error: { type: "internal", message: "x" } }, { "retry-after": "0" }), reply(200, budget));
    await client(fetch).budgets.set({ limit_usd: "1.00", reset_interval: "monthly" } as never);
    assert.equal(seen.length, 2);
  });

  it("a missing budget is a NotFoundError", async () => {
    const { fetch } = scripted(reply(404, { error: { type: "not_found", code: "budget_not_found", message: "no budget" } }));
    const err = await client(fetch).budgets.get().catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, "budget_not_found");
  });

  it("updates and clears a project budget notification channel", async () => {
    const updatedBudget = {
      ...budget,
      scope: "project",
      notification_channel: { type: "email", recipients: ["ops@example.com"] },
    };
    const clearedBudget = { ...budget, scope: "project", notification_channel: null };
    const { fetch, seen } = scripted(reply(200, updatedBudget), reply(200, clearedBudget));
    const c = client(fetch);

    const updated = await c.budgets.updateProjectNotificationChannel("prj_0000000000000000000000p1", {
      expected_updated_at: "2026-01-01T00:00:00Z",
      notification_channel: { type: "email", recipients: ["ops@example.com"] },
    });
    assert.equal(updated.id, "bud_0000000000000000000000b1");

    const cleared = await c.budgets.updateProjectNotificationChannel("prj_0000000000000000000000p1", {
      expected_updated_at: "2026-01-01T00:00:00Z",
      notification_channel: null,
    });
    assert.equal(cleared.notification_channel, null);

    assert.deepEqual(
      seen.map((s) => `${s.method} ${s.url.pathname}`),
      [
        "PATCH /v1/projects/prj_0000000000000000000000p1/budget/notification-channel",
        "PATCH /v1/projects/prj_0000000000000000000000p1/budget/notification-channel",
      ],
    );
    assert.deepEqual(JSON.parse(seen[0]!.body), {
      expected_updated_at: "2026-01-01T00:00:00Z",
      notification_channel: { type: "email", recipients: ["ops@example.com"] },
    });
    assert.deepEqual(JSON.parse(seen[1]!.body), {
      expected_updated_at: "2026-01-01T00:00:00Z",
      notification_channel: null,
    });
  });

  it("is not retried by a stray 5xx on a rotate", async () => {
    const { fetch, seen } = scripted(reply(500, { error: { type: "internal", message: "x" } }, { "retry-after": "0" }));
    await assert.rejects(client(fetch).keys.rotate("key_0000000000000000000000k1", { grace_period_seconds: 3600 }), InternalServerError);
    assert.equal(seen.length, 1);
  });
});

describe("key rotation", () => {
  it("posts the grace period and returns the new secret", async () => {
    const { fetch, seen } = scripted(reply(200, { id: "key_0000000000000000000000k1", secret: "mdw_test_0000000000000000", previous_secret_expires_at: "2026-01-01T01:00:00Z" }));
    const key = await client(fetch).keys.rotate("key_0000000000000000000000k1", { grace_period_seconds: 3600 });
    assert.equal(key.secret, "mdw_test_0000000000000000");
    assert.equal(seen[0]!.method, "POST");
    assert.equal(seen[0]!.url.pathname, "/v1/keys/key_0000000000000000000000k1/rotate");
    assert.deepEqual(JSON.parse(seen[0]!.body), { grace_period_seconds: 3600 });
    assert.match(seen[0]!.headers.get("idempotency-key") ?? "", /^[0-9a-f-]{36}$/);
  });

  it("sends no Idempotency-Key with a session token", async () => {
    const { fetch, seen } = scripted(reply(200, { id: "key_0000000000000000000000k1", secret: "mdw_test_0000000000000000" }));
    await new Meadow({ sessionToken: "session-token-0000000000", baseURL: "https://meadow.test", fetch }).keys.rotate("key_0000000000000000000000k1");
    assert.equal(seen[0]!.headers.get("idempotency-key"), null);
  });
});

describe("audit logs", () => {
  it("pages through entries with the filters", async () => {
    const entry = (id: string) => ({
      id,
      object: "audit_log",
      type: "key.created",
      effective_at: "2026-01-01T00:00:00Z",
      actor: { type: "api_key", id: "key_0000000000000000000000k1" },
      project_id: "prj_0000000000000000000000p1",
      resource_id: "key_0000000000000000000000k2",
      request_id: "req_000000000000000000000004",
      details: {},
    });
    const { fetch, seen } = scripted(
      reply(200, { object: "list", data: [entry("aud_0000000000000000000000d1")], has_more: true, next_cursor: "cursor_0000000000000001" }),
      reply(200, { object: "list", data: [entry("aud_0000000000000000000000d2")], has_more: false, next_cursor: null }),
    );
    const ids: string[] = [];
    for await (const e of client(fetch).auditLogs.list({ type: "key.created", project_id: "prj_0000000000000000000000p1" })) ids.push(e.id);
    assert.deepEqual(ids, ["aud_0000000000000000000000d1", "aud_0000000000000000000000d2"]);
    assert.equal(seen[0]!.url.pathname, "/v1/audit-logs");
    assert.equal(seen[0]!.url.searchParams.get("type"), "key.created");
    assert.equal(seen[1]!.url.searchParams.get("cursor"), "cursor_0000000000000001");
    assert.equal(seen[1]!.url.searchParams.get("project_id"), "prj_0000000000000000000000p1");
  });
});
