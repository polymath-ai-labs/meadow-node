import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { inspect } from "node:util";
import { BadRequestError, Meadow, MeadowError } from "../src/index.js";
import { client, reply, scripted } from "./helpers.js";

const SESSION = "eyJhbGciOiJFUzI1NiJ9.session-token-placeholder.signature000";

function sessionClient(fetch: (req: Request) => Promise<Response>, options: Record<string, unknown> = {}): Meadow {
  return new Meadow({ sessionToken: SESSION, baseURL: "https://meadow.test", fetch, ...options });
}

describe("session token", () => {
  const saved = process.env["MEADOW_API_KEY"];
  beforeEach(() => {
    delete process.env["MEADOW_API_KEY"];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env["MEADOW_API_KEY"];
    else process.env["MEADOW_API_KEY"] = saved;
  });

  it("is sent as the bearer credential", async () => {
    const { fetch, seen } = scripted(reply(200, { object: "list", data: [] }));
    await sessionClient(fetch).members.list();
    assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${SESSION}`);
  });

  it("is used instead of MEADOW_API_KEY", async () => {
    process.env["MEADOW_API_KEY"] = "mdw_env_0000000000000000";
    const { fetch, seen } = scripted(reply(200, { object: "list", data: [] }));
    await sessionClient(fetch).invites.list();
    assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${SESSION}`);
  });

  it("cannot be passed with an API key", () => {
    assert.throws(
      () => new Meadow({ apiKey: "mdw_test_0000000000000000", sessionToken: SESSION }),
      (e: unknown) => e instanceof MeadowError && e.message === "Pass apiKey or sessionToken to the client, not both.",
    );
  });

  it("an empty sessionToken does not fall back to an API key", () => {
    process.env["MEADOW_API_KEY"] = "mdw_env_0000000000000000";
    assert.throws(() => new Meadow({ sessionToken: "" }), (e: unknown) => e instanceof MeadowError && /apiKey or sessionToken/.test(e.message));
  });

  it("an empty sessionToken is named in the error", () => {
    assert.throws(() => new Meadow({ sessionToken: "" }), (e: unknown) => e instanceof MeadowError && /^The sessionToken option is empty\./.test(e.message));
  });

  it("an empty apiKey is named in the error, even with MEADOW_API_KEY set", () => {
    process.env["MEADOW_API_KEY"] = "mdw_env_0000000000000000";
    assert.throws(
      () => new Meadow({ apiKey: "" }),
      (e: unknown) => e instanceof MeadowError && /^The apiKey option is empty\..*apiKey or sessionToken/.test(e.message),
    );
  });

  it("names both options when neither is set", () => {
    assert.throws(() => new Meadow(), (e: unknown) => e instanceof MeadowError && /apiKey or sessionToken/.test(e.message));
  });

  it("never prints", () => {
    const c = sessionClient(async () => reply(200, {}));
    for (const text of [inspect(c), JSON.stringify(c), String(c)]) {
      assert.ok(!text.includes(SESSION), text);
    }
    assert.match(inspect(c), /sessionToken: '\[redacted\]'/);
    assert.ok(!inspect(c).includes("apiKey"));
  });

  it("is redacted from an error the server echoes it in", async () => {
    const { fetch } = scripted(reply(400, { error: { type: "invalid_request", message: `bad token ${SESSION}`, param: SESSION } }));
    const err = await sessionClient(fetch).me.get().catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    for (const text of [err.message, String(err), err.param ?? "", inspect(err), err.stack ?? ""]) {
      assert.ok(!text.includes(SESSION), text);
    }
  });

  it("sends no Idempotency-Key of its own, which the API refuses on a session", async () => {
    const { fetch, seen } = scripted(reply(201, { id: "key_0000000000000000000000k1", secret: "mdw_new_0000000000000000" }), reply(201, { id: "prj_0000000000000000000000p1" }));
    const c = sessionClient(fetch);
    await c.keys.create({ name: "k" } as never);
    await c.projects.create({ name: "p" });
    assert.equal(seen[0]!.headers.get("idempotency-key"), null);
    assert.equal(seen[1]!.headers.get("idempotency-key"), null);
  });

  it("an API key still sends an Idempotency-Key of its own on a create", async () => {
    const { fetch, seen } = scripted(reply(201, { id: "prj_0000000000000000000000p1" }));
    await client(fetch).projects.create({ name: "p" });
    assert.match(seen[0]!.headers.get("idempotency-key") ?? "", /^[0-9a-f-]{36}$/);
  });
});

describe("calls that need no credential", () => {
  const calls: [string, (c: Meadow) => Promise<unknown>, unknown][] = [
    ["usage.getPricing", (c) => c.usage.getPricing(), { object: "pricing" }],
    ["invites.getLink", (c) => c.invites.getLink("inv_0000000000000000000000i1"), { object: "invite_link" }],
    [
      "accessRequests.create",
      (c) => c.accessRequests.create({ email: "ada@example.com", name: "Ada", company: "Engines", use_case: "Agents that run tests", needs: "both" }),
      { status: "received" },
    ],
  ];
  for (const [name, call, body] of calls) {
    it(`${name} sends no Authorization header`, async () => {
      const { fetch, seen } = scripted(reply(200, body));
      await call(client(fetch));
      assert.equal(seen.length, 1);
      assert.equal(seen[0]!.headers.get("authorization"), null);
      assert.ok(seen[0]!.headers.get("user-agent")?.startsWith("meadow-node/"));
    });
  }

  it("every other call sends the credential", async () => {
    const { fetch, seen } = scripted(reply(200, { object: "retention", usage_records_days: 90, audit_log_days: null }));
    await client(fetch).usage.getRetention();
    assert.equal(seen[0]!.headers.get("authorization"), "Bearer mdw_test_0000000000000000");
  });
});

describe("header rule", () => {
  it("defaultHeaders cannot set Authorization", () => {
    for (const name of ["Authorization", "authorization", " AUTHORIZATION "]) {
      assert.throws(
        () => client(async () => reply(200, {}), { defaultHeaders: { [name]: "Bearer other" } }),
        (e: unknown) => e instanceof MeadowError && /defaultHeaders option cannot set Authorization/.test(e.message),
        name,
      );
    }
  });

  it("a call's headers cannot set Authorization, and nothing is sent", async () => {
    const { fetch, seen } = scripted(reply(200, {}));
    await assert.rejects(
      client(fetch).images.get("img_0000000000000000000000i1", { headers: { authorization: "Bearer other" } }),
      (e: unknown) => e instanceof MeadowError && /headers option cannot set Authorization/.test(e.message),
    );
    assert.equal(seen.length, 0);
  });

  it("a call's headers beat defaultHeaders, which beat the SDK's own", async () => {
    const { fetch, seen } = scripted(reply(200, {}), reply(200, {}));
    const c = client(fetch, { defaultHeaders: { "User-Agent": "my-app/1", "X-Team": "default" } });
    await c.images.get("img_0000000000000000000000i1");
    await c.images.get("img_0000000000000000000000i1", { headers: { "X-Team": "call", "User-Agent": "call/2" } });
    assert.equal(seen[0]!.headers.get("user-agent"), "my-app/1");
    assert.equal(seen[0]!.headers.get("x-team"), "default");
    assert.equal(seen[1]!.headers.get("user-agent"), "call/2");
    assert.equal(seen[1]!.headers.get("x-team"), "call");
    assert.equal(seen[1]!.headers.get("authorization"), "Bearer mdw_test_0000000000000000");
  });

  it("an Idempotency-Key header is the caller's key: no UUID replaces it", async () => {
    const { fetch, seen } = scripted(reply(201, { id: "prj_0000000000000000000000p1" }), reply(201, { id: "prj_0000000000000000000000p1" }));
    const c = client(fetch);
    await c.projects.create({ name: "p" }, { headers: { "idempotency-key": "raw-key" } });
    assert.equal(seen[0]!.headers.get("idempotency-key"), "raw-key");
    const session = new Meadow({ sessionToken: "session-token-placeholder-000", baseURL: "https://meadow.test", fetch });
    await session.projects.create({ name: "p" }, { headers: { "Idempotency-Key": "raw-key-2" } });
    assert.equal(seen[1]!.headers.get("idempotency-key"), "raw-key-2");
  });

  it("an Idempotency-Key header makes a session's sandbox create safe to retry", async () => {
    const { fetch, seen } = scripted(reply(500, { error: { type: "api_error", message: "boom" } }, { "retry-after": "0" }), reply(201, { id: "sbx_0000000000000000000000a1", status: "creating" }));
    const session = new Meadow({ sessionToken: "session-token-placeholder-000", baseURL: "https://meadow.test", fetch });
    await session.sandboxes.create({ image: "python:3.12-slim" }, { headers: { "Idempotency-Key": "raw-key" } });
    assert.equal(seen.length, 2);
    assert.equal(seen[1]!.headers.get("idempotency-key"), "raw-key");
  });

  it("idempotencyKey beats an Idempotency-Key header", async () => {
    const { fetch, seen } = scripted(reply(201, { id: "prj_0000000000000000000000p1" }));
    await client(fetch).projects.create({ name: "p" }, { idempotencyKey: "typed", headers: { "Idempotency-Key": "raw" } });
    assert.equal(seen[0]!.headers.get("idempotency-key"), "typed");
  });
});
