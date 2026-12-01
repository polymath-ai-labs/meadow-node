import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Meadow, PermissionDeniedError } from "../src/index.js";
import { reply, scripted, type Seen } from "./helpers.js";

const SESSION = "eyJhbGciOiJFUzI1NiJ9.people-test-token.signature0000";
const USER = "usr_0000000000000000000000u1";
const INVITE = "inv_0000000000000000000000i1";
const member = { user_id: USER, email: "ada@example.com", role: "admin", created_at: "2026-01-01T00:00:00Z", invited_by: null, last_seen_at: "2026-01-01T00:01:00Z" };
const invite = {
  id: INVITE,
  email: "grace@example.com",
  role: "member",
  invited_by: USER,
  created_at: "2026-01-01T00:00:00Z",
  expires_at: "2026-01-08T00:00:00Z",
  email_status: "sent",
  email_sent_at: "2026-01-01T00:00:01Z",
  email_error: null,
};
const server500 = () => reply(500, { error: { type: "api_error", code: "internal_error", message: "boom" } }, { "retry-after": "0" });

function session(fetch: (req: Request) => Promise<Response>, maxRetries = 2): Meadow {
  return new Meadow({ sessionToken: SESSION, baseURL: "https://meadow.test", fetch, maxRetries });
}

const line = (s: Seen) => `${s.method} ${s.url.pathname}`;

describe("members", () => {
  it("lists, updates and removes people", async () => {
    const { fetch, seen } = scripted(
      reply(200, { object: "list", data: [member] }, { "x-request-id": "req_m1" }),
      reply(200, { ...member, role: "member" }, { "x-request-id": "req_m2" }),
      reply(204),
    );
    const c = session(fetch);
    const page = await c.members.list();
    assert.equal(page.data[0]!.email, "ada@example.com");
    assert.equal(page._request_id, "req_m1");
    const updated = await c.members.update(USER, { role: "member" });
    assert.equal(updated.role, "member");
    assert.equal(updated._request_id, "req_m2");
    assert.equal(await c.members.remove(USER), undefined);
    assert.deepEqual(seen.map(line), ["GET /v1/members", `PATCH /v1/members/${USER}`, `DELETE /v1/members/${USER}`]);
    assert.deepEqual(JSON.parse(seen[1]!.body), { role: "member" });
  });

  it("iterates the list with for await", async () => {
    const { fetch } = scripted(reply(200, { object: "list", data: [member, { ...member, user_id: "usr_0000000000000000000000u2" }] }));
    const ids: string[] = [];
    for await (const m of session(fetch).members.list()) ids.push(m.user_id);
    assert.deepEqual(ids, [USER, "usr_0000000000000000000000u2"]);
  });

  it("retries an update and a remove on a 5xx, as they are safe to repeat", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, member), server500(), reply(204));
    const c = session(fetch);
    await c.members.update(USER, { role: "admin" });
    await c.members.remove(USER);
    assert.equal(seen.length, 4);
  });

  it("an API key gets the server's 403 scope_missing; the client does not refuse it", async () => {
    const { fetch, seen } = scripted(reply(403, { error: { type: "forbidden", code: "scope_missing", message: "a key cannot manage people" } }));
    const c = new Meadow({ apiKey: "mdw_test_0000000000000000", baseURL: "https://meadow.test", fetch });
    const err = await Promise.resolve(c.members.list()).catch((e: unknown) => e);
    assert.ok(err instanceof PermissionDeniedError);
    assert.equal(err.code, "scope_missing");
    assert.equal(seen.length, 1);
  });
});

describe("invites", () => {
  it("lists, creates, revokes and accepts invites", async () => {
    const membership = { account_id: "acc_0000000000000000000000a1", account_name: "Engines", role: "member" };
    const { fetch, seen } = scripted(
      reply(200, { object: "list", data: [invite] }),
      reply(201, invite, { "x-request-id": "req_i2" }),
      reply(204),
      reply(200, membership, { "x-request-id": "req_i4" }),
    );
    const c = session(fetch);
    assert.equal((await c.invites.list()).data[0]!.id, INVITE);
    const created = await c.invites.create({ email: "grace@example.com", role: "member" });
    assert.equal(created.id, INVITE);
    assert.equal(created._request_id, "req_i2");
    assert.equal(await c.invites.revoke(INVITE), undefined);
    const joined = await c.invites.accept(INVITE);
    assert.equal(joined.account_name, "Engines");
    assert.equal(joined._request_id, "req_i4");
    assert.deepEqual(seen.map(line), ["GET /v1/invites", "POST /v1/invites", `DELETE /v1/invites/${INVITE}`, `POST /v1/invites/${INVITE}/accept`]);
    assert.deepEqual(JSON.parse(seen[1]!.body), { email: "grace@example.com", role: "member" });
    assert.equal(seen[3]!.body, "");
  });

  it("reads an invite link without a credential", async () => {
    const link = { object: "invite_link", account_name: "Engines", role: "member", email: "g***@example.com", expires_at: "2026-01-08T00:00:00Z" };
    const { fetch, seen } = scripted(reply(200, link, { "x-request-id": "req_l1" }));
    const got = await session(fetch).invites.getLink(INVITE);
    assert.equal(got.email, "g***@example.com");
    assert.equal(got._request_id, "req_l1");
    assert.equal(line(seen[0]!), `GET /v1/invite-links/${INVITE}`);
    assert.equal(seen[0]!.headers.get("authorization"), null);
  });

  it("sends a create and an accept once on a 5xx", async () => {
    const { fetch, seen } = scripted(server500(), server500());
    const c = session(fetch);
    await assert.rejects(c.invites.create({ email: "grace@example.com", role: "member" }));
    await assert.rejects(c.invites.accept(INVITE));
    assert.equal(seen.length, 2);
  });

  it("resends an invite and returns its new email_status", async () => {
    const { fetch, seen } = scripted(reply(200, { ...invite, email_status: "pending", email_sent_at: null }, { "x-request-id": "req_r1" }));
    const got = await session(fetch).invites.resend(INVITE);
    assert.equal(got.email_status, "pending");
    assert.equal(got.email_error, null);
    assert.equal(got._request_id, "req_r1");
    assert.equal(line(seen[0]!), `POST /v1/invites/${INVITE}/resend`);
    assert.equal(seen[0]!.body, "");
    assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${SESSION}`);
  });

  it("sends a resend once on a 5xx, as a repeat emails again", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, invite));
    await assert.rejects(session(fetch).invites.resend(INVITE));
    assert.equal(seen.length, 1);
  });

  it("retries a revoke on a 5xx", async () => {
    const { fetch, seen } = scripted(server500(), reply(204));
    await session(fetch).invites.revoke(INVITE);
    assert.equal(seen.length, 2);
  });
});

describe("me", () => {
  it("reads the person and reads and replaces their preferences", async () => {
    const me = { object: "me", user: { id: USER, email: "ada@example.com", email_verified: true }, memberships: [], open_invites: [] };
    const prefs = { object: "user_preferences", home_layout: { modules: ["usage"] }, updated_at: "2026-01-01T00:00:00Z" };
    const { fetch, seen } = scripted(reply(200, me, { "x-request-id": "req_me" }), reply(200, { ...prefs, home_layout: {}, updated_at: null }), reply(200, prefs));
    const c = session(fetch);
    const got = await c.me.get();
    assert.equal(got.user.email_verified, true);
    assert.equal(got._request_id, "req_me");
    assert.equal((await c.me.getPreferences()).updated_at, null);
    const saved = await c.me.setPreferences({ home_layout: { modules: ["usage"] } });
    assert.deepEqual(saved.home_layout, { modules: ["usage"] });
    assert.deepEqual(seen.map(line), ["GET /v1/me", "GET /v1/me/preferences", "PUT /v1/me/preferences"]);
    assert.deepEqual(JSON.parse(seen[2]!.body), { home_layout: { modules: ["usage"] } });
    for (const s of seen) assert.equal(s.headers.get("authorization"), `Bearer ${SESSION}`);
  });

  it("retries setPreferences on a 5xx, as a PUT is safe to repeat", async () => {
    const { fetch, seen } = scripted(server500(), reply(200, { object: "user_preferences", home_layout: {}, updated_at: null }));
    await session(fetch).me.setPreferences({ home_layout: {} });
    assert.equal(seen.length, 2);
  });
});

describe("access requests", () => {
  it("sends the form with no credential and once on a 5xx", async () => {
    const body = { email: "ada@example.com", name: "Ada", company: "Engines", use_case: "Agents that run tests in sandboxes", needs: "both" } as const;
    const ok = scripted(reply(202, { status: "received" }, { "x-request-id": "req_ar" }));
    const got = await session(ok.fetch).accessRequests.create(body);
    assert.equal(got.status, "received");
    assert.equal(got._request_id, "req_ar");
    assert.equal(line(ok.seen[0]!), "POST /v1/access-requests");
    assert.deepEqual(JSON.parse(ok.seen[0]!.body), body);
    assert.equal(ok.seen[0]!.headers.get("authorization"), null);
    assert.equal(ok.seen[0]!.headers.get("idempotency-key"), null);
    const failing = scripted(server500());
    await assert.rejects(session(failing.fetch).accessRequests.create(body));
    assert.equal(failing.seen.length, 1);
  });
});
