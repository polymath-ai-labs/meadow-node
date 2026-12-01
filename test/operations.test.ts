import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestError, ConflictError, type ModelRouting, NotFoundError, type ProviderKeyUpdate, type ProviderKeyWrite } from "../src/index.js";
import { client, reply, scripted, type Seen } from "./helpers.js";

const PROJECT = "prj_0000000000000000000000p1";
const USER = "usr_0000000000000000000000u1";
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;
const server500 = () => reply(500, { error: { type: "api_error", message: "boom" } }, { "retry-after": "0" });

describe("sandboxes.previewRoute", () => {
  const route = {
    object: "sandbox_route",
    route_source: "automatic",
    order_configured: false,
    allow_fallbacks: true,
    candidates: [{ provider: "modal", cost_per_hour: "0.05" }],
    excluded: [{ provider: "daytona", reason: "no_provider_key" }],
  };

  it("sends the create body to the route preview and returns the route", async () => {
    const { fetch, seen } = scripted(reply(200, route, { "x-request-id": "req_r1" }));
    const body = { image: "python:3.12-slim", resources: { cpu: 1, memory_mb: 1024 } };
    const got = await client(fetch).sandboxes.previewRoute(body);
    assert.equal(got.object, "sandbox_route");
    assert.equal(got.candidates[0]!.provider, "modal");
    assert.equal(got._request_id, "req_r1");
    assert.equal(line(seen[0]!), "POST /v1/sandboxes/route");
    assert.deepEqual(JSON.parse(seen[0]!.body), body);
    assert.equal(seen[0]!.url.search, "");
    assert.equal(seen[0]!.headers.get("idempotency-key"), null);
  });

  it("is retried on a 5xx, as it creates nothing", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, route));
    await client(fetch).sandboxes.previewRoute({ image: "python:3.12-slim" });
    assert.equal(seen.length, 2);
  });
});

describe("usage.getGeneration", () => {
  const generation = { id: "req_000000000000000000000138", upstream_id: "msg_000000000000000000000139", provider_name: "anthropic", total_cost: 0.002, error_code: "provider_error" };

  it("sends the id as a query parameter and returns the call, unwrapped from data", async () => {
    const { fetch, seen } = scripted(reply(200, { data: generation }, { "x-request-id": "req_g1" }));
    const got = await client(fetch).usage.getGeneration("chatcmpl-abc 1/2");
    assert.equal(got.provider_name, "anthropic");
    assert.equal(got.total_cost, 0.002);
    assert.equal(got.error_code, "provider_error");
    assert.equal("data" in got, false);
    assert.equal(got._request_id, "req_g1");
    assert.equal(line(seen[0]!), "GET /v1/generation");
    assert.equal(seen[0]!.url.searchParams.get("id"), "chatcmpl-abc 1/2");
  });

  it("an unknown id is a NotFoundError with code generation_not_found", async () => {
    const { fetch, seen } = scripted(reply(404, { error: { type: "not_found", code: "generation_not_found", message: "no such generation" } }));
    const err = await client(fetch).usage.getGeneration("req_000000000000000000000000").catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, "generation_not_found");
    assert.equal(seen.length, 1);
  });

  it("is retried on a 5xx, as it reads only", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, { data: generation }));
    await client(fetch).usage.getGeneration("req_000000000000000000000138");
    assert.equal(seen.length, 2);
  });
});

describe("project model routing", () => {
  it("sends format_conversion in routing as given", async () => {
    const { fetch, seen } = scripted(reply(200, { id: PROJECT }));
    await client(fetch).projects.update(PROJECT, { routing: { format_conversion: "off" } });
    assert.deepEqual(JSON.parse(seen[0]!.body), { routing: { format_conversion: "off" } });
  });

  it("sends sort and max_price in routing.models as given", async () => {
    const routing: ModelRouting = { sort: { by: "price", partition: "none" }, max_price: { prompt: 1, completion: "2.50" } };
    const { fetch, seen } = scripted(reply(200, { id: PROJECT }));
    await client(fetch).projects.update(PROJECT, { routing: { models: routing } });
    assert.equal(line(seen[0]!), `PATCH /v1/projects/${PROJECT}`);
    assert.deepEqual(JSON.parse(seen[0]!.body), { routing: { models: routing } });
  });
});

describe("named provider keys", () => {
  const key = {
    provider: "anthropic",
    id: "pk_1",
    name: "batch",
    position: 1,
    disabled: false,
    allowed_models: null,
    last4: "0000",
    project_id: PROJECT,
    project_ids: [PROJECT],
  };

  it("setKey puts the credential and settings at the key's name", async () => {
    const { fetch, seen } = scripted(reply(200, key, { "x-request-id": "req_k1" }));
    const body = { credentials: { api_key: "vendor-credential-placeholder" }, allowed_models: ["claude-haiku-4-5"], position: 1 };
    const got = await client(fetch).providerKeys.setKey("anthropic", "batch", body);
    assert.equal(got.name, "batch");
    assert.equal(got._request_id, "req_k1");
    assert.equal(line(seen[0]!), "PUT /v1/provider-keys/anthropic/keys/batch");
    assert.deepEqual(JSON.parse(seen[0]!.body), body);
  });

  it("updateKey patches the key without a credential", async () => {
    const { fetch, seen } = scripted(reply(200, { ...key, name: "team-a", disabled: true }));
    const got = await client(fetch).providerKeys.updateKey("anthropic", "batch", { name: "team-a", disabled: true });
    assert.equal(got.name, "team-a");
    assert.equal(line(seen[0]!), "PATCH /v1/provider-keys/anthropic/keys/batch");
    assert.deepEqual(JSON.parse(seen[0]!.body), { name: "team-a", disabled: true });
  });

  it("verifyKey posts to the key's verify path with no body", async () => {
    const { fetch, seen } = scripted(reply(200, key));
    await client(fetch).providerKeys.verifyKey("anthropic", "batch");
    assert.equal(line(seen[0]!), "POST /v1/provider-keys/anthropic/keys/batch/verify");
    assert.equal(seen[0]!.body, "");
  });

  it("deleteKey deletes the key by name", async () => {
    const { fetch, seen } = scripted(reply(204));
    await client(fetch).providerKeys.deleteKey("anthropic", "batch");
    assert.equal(line(seen[0]!), "DELETE /v1/provider-keys/anthropic/keys/batch");
  });

  it("reorder sends the names as order and returns the keys in the new order", async () => {
    const keys = [key, { ...key, id: "pk_2", name: "default", position: 2 }];
    const { fetch, seen } = scripted(reply(200, { object: "list", has_more: false, data: keys }));
    const page = await client(fetch).providerKeys.reorder("anthropic", ["batch", "default"]);
    assert.deepEqual(page.data.map((k) => k.name), ["batch", "default"]);
    assert.equal(line(seen[0]!), "PUT /v1/provider-keys/anthropic/order");
    assert.deepEqual(JSON.parse(seen[0]!.body), { order: ["batch", "default"] });
  });

  it("setKey sends project_id as given", async () => {
    const { fetch, seen } = scripted(reply(200, key));
    const got = await client(fetch).providerKeys.setKey("anthropic", "batch", { credentials: { api_key: "x" }, project_id: PROJECT });
    assert.equal(got.project_id, PROJECT);
    assert.deepEqual(JSON.parse(seen[0]!.body), { credentials: { api_key: "x" }, project_id: PROJECT });
  });

  it("a key with sandboxes on it is a ConflictError with provider_key_in_use", async () => {
    const inUse = () => reply(409, { error: { type: "conflict", code: "provider_key_in_use", message: "1 sandbox is still running on it" } });
    const { fetch, seen } = scripted(inUse(), inUse());
    const c = client(fetch);
    for (const call of [() => c.providerKeys.deleteKey("daytona", "default"), () => c.providerKeys.delete("daytona")]) {
      const err = await call().catch((e: unknown) => e);
      assert.ok(err instanceof ConflictError);
      assert.equal(err.code, "provider_key_in_use");
    }
    assert.equal(seen.length, 2);
  });

  it("copy posts the key ids to the project and returns the copies", async () => {
    const copy = { ...key, id: "pk_2", project_id: "prj_0000000000000000000000p2" };
    const { fetch, seen } = scripted(reply(200, { object: "list", has_more: false, data: [copy] }, { "x-request-id": "req_c1" }));
    const page = await client(fetch).providerKeys.copy("prj_0000000000000000000000p2", { key_ids: ["pk_1"] });
    assert.deepEqual(page.data.map((k) => k.id), ["pk_2"]);
    assert.equal(page._request_id, "req_c1");
    assert.equal(line(seen[0]!), "POST /v1/projects/prj_0000000000000000000000p2/provider-keys/copy");
    assert.deepEqual(JSON.parse(seen[0]!.body), { key_ids: ["pk_1"] });
  });

  it("copy is sent once on a 5xx, as a repeat is refused", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, { object: "list", has_more: false, data: [] }));
    await assert.rejects(Promise.resolve(client(fetch).providerKeys.copy(PROJECT, { key_ids: ["pk_1"] })));
    assert.equal(seen.length, 1);
  });

  it("a taken name is a ConflictError with its code", async () => {
    const { fetch } = scripted(reply(409, { error: { type: "conflict", code: "provider_key_name_taken", message: "name taken" } }));
    const err = await client(fetch).providerKeys.updateKey("anthropic", "batch", { name: "default" }).catch((e: unknown) => e);
    assert.ok(err instanceof ConflictError);
    assert.equal(err.code, "provider_key_name_taken");
  });

  it("each is retried on a 5xx, as each is safe to repeat", async () => {
    for (const call of [
      (c: ReturnType<typeof client>) => c.providerKeys.setKey("anthropic", "batch", { credentials: {} }),
      (c: ReturnType<typeof client>) => c.providerKeys.updateKey("anthropic", "batch", {}),
      (c: ReturnType<typeof client>) => c.providerKeys.verifyKey("anthropic", "batch"),
      (c: ReturnType<typeof client>) => c.providerKeys.deleteKey("anthropic", "batch"),
      (c: ReturnType<typeof client>) => Promise.resolve(c.providerKeys.reorder("anthropic", ["batch"])),
    ]) {
      const { fetch, seen } = scripted(server500(), reply(200, { ...key, object: "list", has_more: false, data: [key] }));
      await call(client(fetch));
      assert.equal(seen.length, 2);
    }
  });
});

describe("provider key writes", () => {
  it("take project_ids as a list, and not null, which the API refuses", () => {
    const ok: ProviderKeyWrite = { credentials: { api_key: "x" }, project_ids: [PROJECT] };
    // @ts-expect-error null project_ids is a 400
    const nullIds: ProviderKeyWrite = { credentials: { api_key: "x" }, project_ids: null };
    // @ts-expect-error null project_ids is a 400
    const nullUpdate: ProviderKeyUpdate = { project_ids: null };
    assert.ok(ok && nullIds && nullUpdate);
  });
});

describe("providerKeys.verify", () => {
  it("posts to the verify path and returns the provider key", async () => {
    const key = { provider: "daytona", verified_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(200, key, { "x-request-id": "req_v1" }));
    const got = await client(fetch).providerKeys.verify("daytona");
    assert.equal(got.verified_at, "2026-01-01T00:00:00Z");
    assert.equal(got._request_id, "req_v1");
    assert.equal(line(seen[0]!), "POST /v1/provider-keys/daytona/verify");
    assert.equal(seen[0]!.body, "");
  });

  it("a refused credential is a BadRequestError and is not retried", async () => {
    const { fetch, seen } = scripted(reply(400, { error: { type: "invalid_request", code: "provider_credentials_rejected", message: "refused" } }));
    const err = await client(fetch).providerKeys.verify("modal").catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.equal(err.code, "provider_credentials_rejected");
    assert.equal(seen.length, 1);
  });
});

describe("usage.getPricing and usage.getRetention", () => {
  it("read the price table and the retention settings", async () => {
    const pricing = { object: "pricing", version: "2026-01-01", models: [], sandboxes: [], prices_as_of: {}, stale_after_days: 30, stale_vendors: [] };
    const retention = { object: "retention", usage_records_days: 90, audit_log_days: null };
    const { fetch, seen } = scripted(reply(200, pricing, { "x-request-id": "req_p1" }), reply(200, retention, { "x-request-id": "req_p2" }));
    const c = client(fetch);
    const p = await c.usage.getPricing();
    assert.equal(p._request_id, "req_p1");
    const r = await c.usage.getRetention();
    assert.equal(r.usage_records_days, 90);
    assert.equal(r.audit_log_days, null);
    assert.equal(r._request_id, "req_p2");
    assert.deepEqual(seen.map(line), ["GET /v1/pricing", "GET /v1/retention"]);
  });
});

describe("project members", () => {
  const row = { user_id: USER, email: "ada@example.com", added_at: "2026-01-01T00:00:00Z" };

  it("lists, adds and removes the people of a project", async () => {
    const { fetch, seen } = scripted(reply(200, { object: "list", data: [row] }, { "x-request-id": "req_pm1" }), reply(200, row, { "x-request-id": "req_pm2" }), reply(204));
    const c = client(fetch);
    const page = await c.projects.listMembers(PROJECT);
    assert.equal(page.data[0]!.user_id, USER);
    assert.equal(page._request_id, "req_pm1");
    const added = await c.projects.addMember(PROJECT, USER);
    assert.equal(added.email, "ada@example.com");
    assert.equal(added._request_id, "req_pm2");
    assert.equal(await c.projects.removeMember(PROJECT, USER), undefined);
    assert.deepEqual(seen.map(line), [
      `GET /v1/projects/${PROJECT}/members`,
      `PUT /v1/projects/${PROJECT}/members/${USER}`,
      `DELETE /v1/projects/${PROJECT}/members/${USER}`,
    ]);
    assert.equal(seen[1]!.body, "");
  });

  it("an unknown person is a NotFoundError member_not_found", async () => {
    const { fetch } = scripted(reply(404, { error: { type: "not_found", code: "member_not_found", message: "no such person" } }));
    const err = await client(fetch).projects.addMember(PROJECT, USER).catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, "member_not_found");
  });

  it("an add and a remove are retried on a 5xx, as they are safe to repeat", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, row), server500(), reply(204));
    const c = client(fetch);
    await c.projects.addMember(PROJECT, USER);
    await c.projects.removeMember(PROJECT, USER);
    assert.equal(seen.length, 4);
  });
});
