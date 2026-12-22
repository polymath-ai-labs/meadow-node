import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import {
  BadRequestError,
  ConflictError,
  InternalServerError,
  Meadow,
  NotFoundError,
  type AgentProfile,
  type BusChannel,
  type BusMessage,
  type UserAPIKey,
  type UserAgentLogin,
} from "../src/index.js";
import { client, json, reply, scripted, type Seen } from "./helpers.js";

const PROJECT = "prj_0000000000000000000000p1";
const USER = "usr_0000000000000000000000u1";
const SESSION = "eyJhbGciOiJFUzI1NiJ9.agent-login-test-token.signature000";
const running = json("machine-running.json") as Record<string, unknown>;
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;
const server500 = () => reply(500, { error: { type: "api_error", message: "boom" } }, { "retry-after": "0" });

function sessionClient(fetch: (req: Request) => Promise<Response>, maxRetries = 1): Meadow {
  return new Meadow({ sessionToken: SESSION, baseURL: "https://meadow.test", fetch, maxRetries });
}

describe("machines.list active_only, machines.create profile, and keys.list project_id", () => {
  it("sends active_only on machines.list and profile on machines.create", async () => {
    const { fetch, seen } = scripted(
      reply(200, { object: "list", has_more: false, next_cursor: null, data: [running] }, { "x-request-id": "req_ml1" }),
      reply(202, running, { "x-request-id": "req_mc1" }),
    );
    const c = client(fetch);
    const page = await c.machines.list({ active_only: true, limit: 10 });
    assert.equal(page.data.length, 1);
    assert.equal(page._request_id, "req_ml1");
    assert.equal(line(seen[0]!), "GET /v1/machines");
    assert.equal(seen[0]!.url.searchParams.get("active_only"), "true");
    assert.equal(seen[0]!.url.searchParams.get("limit"), "10");

    const machine = await c.machines.create({ image: "python:3.12-slim", profile: "work" });
    assert.equal(machine._request_id, "req_mc1");
    assert.deepEqual(JSON.parse(seen[1]!.body), { image: "python:3.12-slim", profile: "work" });
  });

  it("sends project_id on keys.list", async () => {
    const key = { id: "key_0000000000000000000000k1", project_id: PROJECT, name: "ci", created_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(200, { object: "list", has_more: false, next_cursor: null, data: [key] }, { "x-request-id": "req_kl1" }));
    const page = await client(fetch).keys.list({ project_id: PROJECT, include_revoked: false });
    assert.equal(page.data[0]!.project_id, PROJECT);
    assert.equal(page._request_id, "req_kl1");
    assert.equal(line(seen[0]!), "GET /v1/keys");
    assert.equal(seen[0]!.url.searchParams.get("project_id"), PROJECT);
    assert.equal(seen[0]!.url.searchParams.get("include_revoked"), "false");
  });
});

describe("busChannels", () => {
  const channel: BusChannel = {
    object: "bus_channel",
    id: "bch_000000000000000000000001",
    project_id: PROJECT,
    name: "builds",
    created_at: "2026-01-01T00:00:00Z",
  };
  const message: BusMessage = {
    object: "bus_message",
    id: "bmsg_00000000000000000000001",
    channel: "builds",
    channel_id: channel.id,
    project_id: PROJECT,
    sender: "coordinator",
    mentions: ["worker-1"],
    body: "@worker-1 run checks",
    delivered_machine_ids: ["mch_0000000000000000000000a1"],
    created_at: "2026-01-01T00:01:00Z",
    expires_at: "2026-01-02T00:01:00Z",
  };

  it("creates, lists, posts messages, lists messages and deletes bus channels", async () => {
    const { fetch, seen } = scripted(
      reply(201, channel, { "x-request-id": "req_bc1" }),
      reply(200, { object: "list", data: [channel] }, { "x-request-id": "req_bc2" }),
      reply(201, message, { "x-request-id": "req_bc3" }),
      reply(200, { object: "list", data: [message] }, { "x-request-id": "req_bc4" }),
      reply(204),
    );
    const c = client(fetch);

    const created = await c.busChannels.create({ name: "builds" });
    assert.equal(created.name, "builds");
    assert.equal(created._request_id, "req_bc1");

    const listed = await c.busChannels.list({ limit: 50 });
    assert.equal(listed.data[0]!.id, channel.id);
    assert.equal(listed._request_id, "req_bc2");
    assert.equal(seen[1]!.url.searchParams.get("limit"), "50");

    const posted = await c.busChannels.postMessage("builds", { sender: "coordinator", body: "@worker-1 run checks", ttl_seconds: 3600 });
    assert.deepEqual(posted.delivered_machine_ids, ["mch_0000000000000000000000a1"]);
    assert.equal(posted._request_id, "req_bc3");
    assert.ok(seen[2]!.headers.get("idempotency-key"));

    const messages = await c.busChannels.listMessages("builds", { limit: 25 });
    assert.equal(messages.data[0]!.id, message.id);
    assert.equal(messages._request_id, "req_bc4");
    assert.equal(seen[3]!.url.searchParams.get("limit"), "25");

    assert.equal(await c.busChannels.delete("builds"), undefined);

    assert.deepEqual(seen.map(line), [
      "POST /v1/bus/channels",
      "GET /v1/bus/channels",
      "POST /v1/bus/channels/builds/messages",
      "GET /v1/bus/channels/builds/messages",
      "DELETE /v1/bus/channels/builds",
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { name: "builds" });
    assert.deepEqual(JSON.parse(seen[2]!.body), { sender: "coordinator", body: "@worker-1 run checks", ttl_seconds: 3600 });
  });

  it("retries delete and idempotent postMessage on 5xx, sends create once, and maps 404 bus_channel_not_found", async () => {
    const { fetch, seen } = scripted(
      server500(),
      server500(),
      reply(201, message),
      server500(),
      reply(204),
      reply(404, { error: { type: "not_found", code: "bus_channel_not_found", message: "channel not found" } }),
    );
    const c = client(fetch, { maxRetries: 1 });

    await assert.rejects(c.busChannels.create({ name: "builds" }), InternalServerError);
    assert.equal(seen.length, 1);

    await c.busChannels.postMessage("builds", { body: "ping" });
    assert.equal(seen.length, 3);
    assert.equal(seen[1]!.headers.get("idempotency-key"), seen[2]!.headers.get("idempotency-key"));

    await c.busChannels.delete("builds");
    assert.equal(seen.length, 5);

    const err = await c.busChannels.delete("missing").catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.code, "bus_channel_not_found");
  });
});

describe("agentCredentials.rename and conditional put", () => {
  const cred = {
    id: "ac_000000000000000000000001",
    agent: "claude-code",
    name: "work-claude",
    project_id: null,
    last4: "0000",
    last_used_at: null,
    created_by_user_id: USER,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:02:00Z",
  };

  it("renames a stored sign-in in place and sends once on 5xx", async () => {
    const { fetch, seen } = scripted(
      reply(200, cred, { "x-request-id": "req_acr1" }),
      server500(),
    );
    const c = client(fetch, { maxRetries: 1 });

    const renamed = await c.agentCredentials.rename("claude-code", "experts", {
      name: "work-claude",
      expected_updated_at: "2026-01-01T00:01:00Z",
    });
    assert.equal(renamed.name, "work-claude");
    assert.equal(renamed._request_id, "req_acr1");
    assert.equal(line(seen[0]!), "PATCH /v1/agent-credentials/claude-code/experts");
    assert.deepEqual(JSON.parse(seen[0]!.body), {
      name: "work-claude",
      expected_updated_at: "2026-01-01T00:01:00Z",
    });

    await assert.rejects(c.agentCredentials.rename("claude-code", "experts", { name: "work-claude" }), InternalServerError);
    assert.equal(seen.length, 2);
  });

  it("sends put once on 5xx when create_only or expected_updated_at is set", async () => {
    const { fetch, seen } = scripted(server500(), server500(), server500(), reply(200, cred));
    const c = client(fetch, { maxRetries: 1 });

    await assert.rejects(c.agentCredentials.put("claude-code", { credential: "sk-ant-oat01-placeholder-0001", create_only: true }), InternalServerError);
    assert.equal(seen.length, 1);

    await assert.rejects(
      c.agentCredentials.put("claude-code", { credential: "sk-ant-oat01-placeholder-0002", expected_updated_at: "2026-01-01T00:00:00Z" }),
      InternalServerError,
    );
    assert.equal(seen.length, 2);

    await c.agentCredentials.put("claude-code", { credential: "sk-ant-oat01-placeholder-0003" });
    assert.equal(seen.length, 4);
  });
});

describe("agentProfiles", () => {
  const profile: AgentProfile = {
    id: "apf_00000000000000000000001",
    name: "work",
    is_default: true,
    harnesses: {
      "claude-code": { auth_mode: "subscription", sign_in: "work" },
      codex: { auth_mode: "personal_api_key", personal_key_provider: "openai", personal_key_name: "default" },
    },
    created_by_user_id: USER,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  it("lists, creates, gets, updates and deletes agent profiles", async () => {
    const { fetch, seen } = scripted(
      reply(201, profile, { "x-request-id": "req_ap1" }),
      reply(200, { object: "list", has_more: false, data: [profile] }, { "x-request-id": "req_ap2" }),
      reply(200, profile, { "x-request-id": "req_ap3" }),
      reply(200, { ...profile, is_default: false }, { "x-request-id": "req_ap4" }),
      reply(204),
    );
    const c = client(fetch);

    const created = await c.agentProfiles.create({
      name: "work",
      is_default: true,
      harnesses: profile.harnesses,
    });
    assert.equal(created.id, profile.id);
    assert.equal(created._request_id, "req_ap1");

    const items: AgentProfile[] = [];
    for await (const p of c.agentProfiles.list()) items.push(p);
    assert.deepEqual(items.map((p) => p.name), ["work"]);

    const got = await c.agentProfiles.get("work");
    assert.equal(got.name, "work");
    assert.equal(got._request_id, "req_ap3");

    const updated = await c.agentProfiles.update("work", { is_default: false });
    assert.equal(updated.is_default, false);
    assert.equal(updated._request_id, "req_ap4");

    assert.equal(await c.agentProfiles.delete("work"), undefined);

    assert.deepEqual(seen.map(line), [
      "POST /v1/agent-profiles",
      "GET /v1/agent-profiles",
      "GET /v1/agent-profiles/work",
      "PATCH /v1/agent-profiles/work",
      "DELETE /v1/agent-profiles/work",
    ]);
  });

  it("retries plain updates on 5xx, sends create, rename and conditional update once", async () => {
    const { fetch, seen } = scripted(
      server500(),
      server500(),
      reply(200, profile),
      server500(),
      server500(),
    );
    const c = client(fetch, { maxRetries: 1 });

    await assert.rejects(c.agentProfiles.create({ name: "work", harnesses: {} }), InternalServerError);
    assert.equal(seen.length, 1);

    await c.agentProfiles.update("work", { is_default: true });
    assert.equal(seen.length, 3);

    await assert.rejects(c.agentProfiles.update("work", { name: "personal" }), InternalServerError);
    assert.equal(seen.length, 4);

    await assert.rejects(
      c.agentProfiles.update("work", { is_default: false, expected_updated_at: "2026-01-01T00:00:00Z" }),
      InternalServerError,
    );
    assert.equal(seen.length, 5);
  });
});

describe("userAPIKeys", () => {
  const key: UserAPIKey = {
    id: "uak_00000000000000000000001",
    provider: "anthropic",
    name: "work",
    last4: "0000",
    created_by_user_id: USER,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  it("sets default and named keys without sending name in the body, lists and deletes", async () => {
    const { fetch, seen } = scripted(
      reply(200, { ...key, name: "default" }, { "x-request-id": "req_uak1" }),
      reply(200, key, { "x-request-id": "req_uak2" }),
      reply(200, { object: "list", has_more: false, data: [key] }, { "x-request-id": "req_uak3" }),
      reply(204),
      reply(204),
    );
    const c = client(fetch);

    const def = await c.userAPIKeys.set("anthropic", { credentials: "sk-ant-placeholder-00000001" });
    assert.equal(def.name, "default");
    assert.equal(def._request_id, "req_uak1");

    const named = await c.userAPIKeys.set("bedrock", {
      name: "work",
      credentials: { access_key_id: "AKIA0000000000000000", secret_access_key: "placeholder-secret-00000001", region: "us-east-1" },
    });
    assert.equal(named._request_id, "req_uak2");

    const page = await c.userAPIKeys.list();
    assert.equal(page.data[0]!.name, "work");
    assert.equal(page._request_id, "req_uak3");

    await c.userAPIKeys.delete("anthropic");
    await c.userAPIKeys.delete("bedrock", { name: "work" });

    assert.deepEqual(seen.map(line), [
      "PUT /v1/user-api-keys/anthropic",
      "PUT /v1/user-api-keys/bedrock/work",
      "GET /v1/user-api-keys",
      "DELETE /v1/user-api-keys/anthropic",
      "DELETE /v1/user-api-keys/bedrock/work",
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { credentials: "sk-ant-placeholder-00000001" });
    assert.equal("name" in JSON.parse(seen[1]!.body), false);
  });

  it("redacts echoed personal API keys in errors and sends conditional writes once on 5xx", async () => {
    const secret = "personal-provider-api-key-00000001";
    const { fetch, seen } = scripted(
      reply(400, { error: { type: "invalid_request", code: "parameter_invalid", message: `bad key ${secret}` } }),
      server500(),
      reply(409, { error: { type: "conflict", code: "conflict", message: "key exists" } }),
    );
    const c = client(fetch, { maxRetries: 1 });

    const bad = await c.userAPIKeys.set("openai", { credentials: secret }).catch((e: unknown) => e);
    assert.ok(bad instanceof BadRequestError);
    for (const text of [bad.message, String(bad), inspect(bad), bad.stack ?? ""]) {
      assert.ok(!text.includes(secret), text);
    }

    await assert.rejects(c.userAPIKeys.set("openai", { credentials: secret, create_only: true }), InternalServerError);
    assert.equal(seen.length, 2);

    const conflict = await c.userAPIKeys.set("openai", { credentials: secret, create_only: true }).catch((e: unknown) => e);
    assert.ok(conflict instanceof ConflictError);
  });
});

describe("agentLogins", () => {
  const login: UserAgentLogin = {
    id: "ual_00000000000000000000001",
    agent: "claude-code",
    name: "work",
    status: "pending",
    expires_at: "2026-01-01T00:15:00Z",
    interval_seconds: 5,
    verification_url: "https://example.test/authorize",
  };

  it("starts, polls, submits code and cancels a user-level agent login", async () => {
    const { fetch, seen } = scripted(
      reply(201, login, { "x-request-id": "req_al1" }),
      reply(200, { ...login, status: "saving" }, { "x-request-id": "req_al2" }),
      reply(200, { ...login, status: "connected" }, { "x-request-id": "req_al3" }),
      reply(200, { ...login, status: "cancelled" }, { "x-request-id": "req_al4" }),
    );
    const c = sessionClient(fetch);

    const started = await c.agentLogins.start({ agent: "claude-code", name: "work", replace: true });
    assert.equal(started.id, login.id);
    assert.equal(started._request_id, "req_al1");

    const submitted = await c.agentLogins.submitCode(login.id, { code: "auth-code-placeholder-0001#state" });
    assert.equal(submitted.status, "saving");
    assert.equal(submitted._request_id, "req_al2");

    const polled = await c.agentLogins.get(login.id);
    assert.equal(polled.status, "connected");
    assert.equal(polled._request_id, "req_al3");

    const cancelled = await c.agentLogins.cancel(login.id);
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled._request_id, "req_al4");

    assert.deepEqual(seen.map(line), [
      "POST /v1/agent-logins",
      `POST /v1/agent-logins/${login.id}/code`,
      `GET /v1/agent-logins/${login.id}`,
      `DELETE /v1/agent-logins/${login.id}`,
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { agent: "claude-code", name: "work", replace: true });
    assert.deepEqual(JSON.parse(seen[1]!.body), { code: "auth-code-placeholder-0001#state" });
    for (const s of seen) assert.equal(s.headers.get("authorization"), `Bearer ${SESSION}`);
  });

  it("sends start and submitCode once on 5xx, retries get and cancel, and redacts echoed codes", async () => {
    const code = "single-use-oauth-code-00000001#state";
    const { fetch, seen } = scripted(
      server500(),
      server500(),
      server500(),
      reply(200, login),
      server500(),
      reply(200, { ...login, status: "cancelled" }),
      reply(400, { error: { type: "invalid_request", message: `bad code ${code}` } }),
    );
    const c = sessionClient(fetch, 1);

    await assert.rejects(c.agentLogins.start({ agent: "codex", name: "default" }), InternalServerError);
    assert.equal(seen.length, 1);

    await assert.rejects(c.agentLogins.submitCode(login.id, { code }), InternalServerError);
    assert.equal(seen.length, 2);

    await c.agentLogins.get(login.id);
    assert.equal(seen.length, 4);

    await c.agentLogins.cancel(login.id);
    assert.equal(seen.length, 6);

    const err = await c.agentLogins.submitCode(login.id, { code }).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    assert.ok(!String(err).includes(code), String(err));
  });
});
