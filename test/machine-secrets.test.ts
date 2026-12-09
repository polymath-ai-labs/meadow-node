import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import {
  BadRequestError,
  ConflictError,
  InternalServerError,
  Machine,
  Meadow,
  MeadowError,
  PermissionDeniedError,
  type KeyScope,
  type MachineSecret,
  type MachineSecretKind,
  type MachineSecretPut,
  type MachineUpdate,
} from "../src/index.js";
import { json, reply, scripted, type Seen } from "./helpers.js";

const FAKE_KEY = "mdw_test_00000000000000000000000000000000";
const running = json("machine-running.json") as Record<string, unknown>;
const ID = running["id"] as string;
const PROJECT = "prj_0000000000000000000000p1";
const line = (s: Seen) => `${s.method} ${s.url.pathname}`;
const server500 = () => reply(500, { error: { type: "api_error", message: "boom" } }, { "retry-after": "0" });

function testClient(fetch: (req: Request) => Promise<Response>, options: { maxRetries?: number } = {}): Meadow {
  return new Meadow({ apiKey: FAKE_KEY, baseURL: "https://meadow.test", fetch, ...options });
}

function shows(value: unknown): string[] {
  return [
    inspect(value),
    inspect(value, { depth: 10 }),
    inspect(value, { depth: 10, showHidden: true }),
    JSON.stringify(value),
    JSON.stringify({ value }),
  ];
}

describe("machines.update idle_timeout_seconds", () => {
  it("sets and clears idle_timeout_seconds via machines.update and retries on 5xx", async () => {
    const withTimeout = { ...running, idle_timeout_seconds: 900 };
    const cleared = { ...running, idle_timeout_seconds: null };
    const { fetch, seen } = scripted(
      server500(),
      reply(200, withTimeout, { "x-request-id": "req_u1" }),
      reply(200, cleared, { "x-request-id": "req_u2" }),
    );
    const c = testClient(fetch, { maxRetries: 1 });
    const setBody: MachineUpdate = { idle_timeout_seconds: 900 };
    const clearBody: MachineUpdate = { idle_timeout_seconds: null };

    const updated = await c.machines.update(ID, setBody);
    assert.ok(updated instanceof Machine);
    assert.equal(updated.idle_timeout_seconds, 900);
    assert.equal(updated._request_id, "req_u1");

    const disabled = await c.machines.update(ID, clearBody);
    assert.equal(disabled.idle_timeout_seconds, null);
    assert.equal(disabled._request_id, "req_u2");

    assert.deepEqual(seen.map(line), [`PATCH /v1/machines/${ID}`, `PATCH /v1/machines/${ID}`, `PATCH /v1/machines/${ID}`]);
    assert.deepEqual(JSON.parse(seen[1]!.body), { idle_timeout_seconds: 900 });
    assert.deepEqual(JSON.parse(seen[2]!.body), { idle_timeout_seconds: null });
  });

  it("updates a Machine handle in place via machine.update", async () => {
    const { fetch, seen } = scripted(
      reply(200, { ...running, idle_timeout_seconds: 300 }, { "x-request-id": "req_g1" }),
      reply(200, { ...running, idle_timeout_seconds: 1200 }, { "x-request-id": "req_u3" }),
    );
    const machine = await testClient(fetch).machines.get(ID);
    assert.equal(machine.idle_timeout_seconds, 300);
    const returned = await machine.update({ idle_timeout_seconds: 1200 });
    assert.equal(returned, machine);
    assert.equal(machine.idle_timeout_seconds, 1200);
    assert.equal(machine._request_id, "req_u3");
    assert.deepEqual(seen.map(line), [`GET /v1/machines/${ID}`, `PATCH /v1/machines/${ID}`]);
  });

  it("maps 400, 403 and 409 responses on idle_timeout_seconds updates", async () => {
    const { fetch } = scripted(
      reply(400, { error: { type: "invalid_request", code: "parameter_invalid", message: "idle_timeout_seconds must be >= 1" } }),
      reply(403, { error: { type: "forbidden", code: "scope_missing", message: "machine-minted key cannot update idle timeout" } }),
      reply(409, { error: { type: "conflict", code: "machine_not_running", message: "machine is terminated" } }),
    );
    const c = testClient(fetch);
    await assert.rejects(c.machines.update(ID, { idle_timeout_seconds: 0 }), BadRequestError);
    await assert.rejects(c.machines.update(ID, { idle_timeout_seconds: 600 }), PermissionDeniedError);
    await assert.rejects(c.machines.update(ID, { idle_timeout_seconds: null }), ConflictError);
  });
});

describe("machineSecrets CRUD and attach", () => {
  const envSecret: MachineSecret = {
    object: "machine_secret",
    name: "github",
    project_id: PROJECT,
    kind: "env",
    target: "GH_TOKEN",
    keys_may_use: true,
    version: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const fileSecret: MachineSecret = {
    object: "machine_secret",
    name: "buildkite-config",
    project_id: PROJECT,
    kind: "file",
    target: ".config/bk.yaml",
    keys_may_use: false,
    version: 2,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:01:00Z",
  };

  it("lists, sets (env and file), and deletes secrets, retrying safe calls on 5xx", async () => {
    const { fetch, seen } = scripted(
      server500(),
      reply(200, envSecret, { "x-request-id": "req_ms1" }),
      reply(200, fileSecret, { "x-request-id": "req_ms2" }),
      reply(200, { object: "list", has_more: false, data: [fileSecret, envSecret] }, { "x-request-id": "req_ms3" }),
      server500(),
      reply(204),
    );
    const c = testClient(fetch, { maxRetries: 1 });
    const envKind: MachineSecretKind = "env";
    const envPut: MachineSecretPut = { value: FAKE_KEY, kind: envKind, target: "GH_TOKEN", keys_may_use: true };
    const filePut: MachineSecretPut = { value: "selected_org: acme", kind: "file", target: ".config/bk.yaml" };

    const storedEnv = await c.machineSecrets.set("github", envPut);
    assert.equal(storedEnv.name, "github");
    assert.equal(storedEnv.kind, "env");
    assert.equal(storedEnv.version, 1);
    assert.equal(storedEnv._request_id, "req_ms1");

    const storedFile = await c.machineSecrets.set("buildkite-config", filePut);
    assert.equal(storedFile.kind, "file");
    assert.equal(storedFile.target, ".config/bk.yaml");
    assert.equal(storedFile._request_id, "req_ms2");

    const items: MachineSecret[] = [];
    for await (const item of c.machineSecrets.list()) items.push(item);
    assert.deepEqual(items.map((s) => s.name), ["buildkite-config", "github"]);

    await c.machineSecrets.delete("github");

    assert.deepEqual(seen.map(line), [
      "PUT /v1/machine-secrets/github",
      "PUT /v1/machine-secrets/github",
      "PUT /v1/machine-secrets/buildkite-config",
      "GET /v1/machine-secrets",
      "DELETE /v1/machine-secrets/github",
      "DELETE /v1/machine-secrets/github",
    ]);
    assert.deepEqual(JSON.parse(seen[1]!.body), envPut);
    assert.deepEqual(JSON.parse(seen[2]!.body), filePut);
  });

  it("attaches a machine secret to a running machine and does not retry attach on 5xx", async () => {
    const withSecret = { ...running, machine_secrets: ["github", "buildkite-config"] };
    const { fetch, seen } = scripted(
      reply(429, { error: { type: "rate_limited", message: "slow down" } }, { "retry-after": "0" }),
      reply(200, withSecret, { "x-request-id": "req_att1" }),
      server500(),
    );
    const c = testClient(fetch, { maxRetries: 1 });

    const attached = await c.machineSecrets.attach(ID, { name: "buildkite-config" });
    assert.ok(attached instanceof Machine);
    assert.deepEqual(attached.machine_secrets, ["github", "buildkite-config"]);
    assert.deepEqual(attached.toJSON().machine_secrets, ["github", "buildkite-config"]);
    assert.equal(attached._request_id, "req_att1");

    await assert.rejects(c.machineSecrets.attach(ID, { name: "github" }), InternalServerError);

    assert.deepEqual(seen.map(line), [
      `POST /v1/machines/${ID}/machine-secrets`,
      `POST /v1/machines/${ID}/machine-secrets`,
      `POST /v1/machines/${ID}/machine-secrets`,
    ]);
    assert.deepEqual(JSON.parse(seen[1]!.body), { name: "buildkite-config" });
  });

  it("sends machine_secrets on machines.create and copies them onto Machine", async () => {
    const created = { ...running, machine_secrets: ["github"] };
    const { fetch, seen } = scripted(reply(201, created));
    const machine = await testClient(fetch).machines.create({ image: "python:3.12-slim", machine_secrets: ["github"] });
    assert.deepEqual(JSON.parse(seen[0]!.body), { image: "python:3.12-slim", machine_secrets: ["github"] });
    assert.deepEqual(machine.machine_secrets, ["github"]);
    assert.deepEqual(machine.toJSON().machine_secrets, ["github"]);
  });

  it("validates path parameters before sending and redacts echoed secret values in errors", async () => {
    const { fetch, seen } = scripted(
      reply(400, { error: { type: "invalid_request", message: `bad value ${FAKE_KEY}` } }),
    );
    const c = testClient(fetch);
    await assert.rejects(c.machineSecrets.set("../escape", { value: FAKE_KEY, kind: "env", target: "GH_TOKEN" }), MeadowError);
    await assert.rejects(c.machineSecrets.delete("a/b"), MeadowError);
    await assert.rejects(c.machineSecrets.attach("../mch", { name: "github" }), MeadowError);
    assert.equal(seen.length, 0);

    const err = await c.machineSecrets.set("github", { value: FAKE_KEY, kind: "env", target: "GH_TOKEN" }).catch((e: unknown) => e);
    assert.ok(err instanceof BadRequestError);
    for (const text of [err.message, String(err), inspect(err), err.stack ?? ""]) {
      assert.ok(!text.includes(FAKE_KEY), text);
    }
  });
});

describe("KeyScope includes machine_secrets", () => {
  it("types machine_secrets as a valid KeyScope and sends it on keys.create", async () => {
    const allScopes: readonly KeyScope[] = ["models", "machines", "admin", "egress_secrets", "machine_secrets", "workload_identity"];
    const secretScope: KeyScope = "machine_secrets";
    // @ts-expect-error unknown key scope must not type check
    const badScope: KeyScope = "not_a_scope";
    assert.ok(allScopes.includes(secretScope) && Boolean(badScope));

    const key = {
      id: "key_000000000000000000000001",
      project_id: PROJECT,
      scopes: ["machines", "machine_secrets"],
      secret: FAKE_KEY,
      created_at: "2026-01-01T00:00:00Z",
    };
    const { fetch, seen } = scripted(reply(201, key));
    const created = await testClient(fetch).keys.create({
      project_id: PROJECT,
      name: "secret-runner",
      scopes: ["machines", secretScope],
    });
    assert.deepEqual(JSON.parse(seen[0]!.body), {
      project_id: PROJECT,
      name: "secret-runner",
      scopes: ["machines", "machine_secrets"],
    });
    assert.deepEqual(created.scopes, ["machines", "machine_secrets"]);
    assert.equal(created.secret, FAKE_KEY);
    for (const text of shows(created)) assert.ok(!text.includes(FAKE_KEY), text);
  });
});

describe("DesktopStream.ticket and error details redaction", () => {
  it("keeps ticket readable on DesktopStream while hiding it from inspect and JSON", async () => {
    const opaqueTicket = "opaque-desktop-ticket-000000000000";
    const proxyStream = {
      object: "desktop_stream",
      machine_id: ID,
      provider: "daytona",
      kind: "meadow_proxy",
      bearer: true,
      url: `https://desktop.meadow.test/view#${FAKE_KEY}`,
      websocket_url: "wss://desktop.meadow.test/ws",
      ticket: opaqueTicket,
      expires_at: "2026-01-01T00:15:00Z",
      view_only: false,
    };
    const nullTicketStream = { ...proxyStream, kind: "novnc_page", ticket: null };
    const { fetch } = scripted(reply(200, proxyStream), reply(200, nullTicketStream));
    const c = testClient(fetch);

    const stream = await c.machines.getDesktopStream(ID);
    assert.equal(stream.kind, "meadow_proxy");
    assert.equal(stream.ticket, opaqueTicket);
    assert.equal(stream.url, proxyStream.url);
    assert.equal(stream.websocket_url, proxyStream.websocket_url);
    for (const text of shows(stream)) {
      assert.ok(!text.includes(opaqueTicket), text);
      assert.ok(!text.includes(FAKE_KEY), text);
      assert.ok(!text.includes("wss://desktop.meadow.test/ws"), text);
    }
    assert.match(inspect(stream), /ticket: '\[redacted\]'/);

    const legacy = await c.machines.getDesktopStream(ID);
    assert.equal(legacy.ticket, null);
    for (const text of shows(legacy)) assert.ok(!text.includes(FAKE_KEY), text);
  });

  it("redacts ticket and credential fields inside error messages and formatted details", async () => {
    const opaqueTicket = "opaque-desktop-ticket-000000000000";
    const { fetch } = scripted(
      reply(502, {
        error: {
          type: "provider_error",
          code: "stream_failed",
          message: `desktop ticket rejected: ${FAKE_KEY}`,
          details: { ticket: opaqueTicket, provider: "daytona", token_hint: FAKE_KEY },
        },
        request_id: "req_err_ticket",
      }),
    );
    const err = await testClient(fetch, { maxRetries: 0 }).machines.getDesktopStream(ID).catch((e: unknown) => e);
    assert.ok(err instanceof InternalServerError);
    for (const text of [err.message, String(err), inspect(err), inspect(err, { depth: 10 }), err.stack ?? "", JSON.stringify(err)]) {
      assert.ok(!text.includes(opaqueTicket), text);
      assert.ok(!text.includes(FAKE_KEY), text);
    }
    assert.match(String(err), /"ticket":"\[redacted\]"/);
    assert.match(String(err), /"provider":"daytona"/);
  });
});

describe("me.get setup_needed", () => {
  it("returns typed setup_needed boolean", async () => {
    const me = {
      object: "me",
      account_id: "acc_0000000000000000000000a1",
      user: { id: "usr_1", email: "ada@example.com", email_verified: true },
      memberships: [],
      open_invites: [],
      setup_needed: true,
      features: {},
    };
    const { fetch } = scripted(reply(200, me));
    const got = await testClient(fetch).me.get();
    assert.equal(got.setup_needed, true);
  });
});

describe("local HTTP server integration for idle_timeout_seconds and machineSecrets", () => {
  it("sends real HTTP requests with bearer auth across update and machineSecrets CRUD + attach", async () => {
    const calls: { method: string; url: string; auth: string | undefined; body: unknown }[] = [];
    const server: Server = createServer((req: IncomingMessage, res) => {
      let raw = "";
      req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : undefined;
        calls.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization, body });
        if (req.method === "PATCH" && req.url === `/v1/machines/${ID}`) {
          res.writeHead(200, { "content-type": "application/json", "x-request-id": "req_http_1" });
          res.end(JSON.stringify({ ...running, idle_timeout_seconds: (body as { idle_timeout_seconds: number | null }).idle_timeout_seconds }));
          return;
        }
        if (req.method === "PUT" && req.url === "/v1/machine-secrets/github") {
          res.writeHead(200, { "content-type": "application/json", "x-request-id": "req_http_2" });
          res.end(
            JSON.stringify({
              object: "machine_secret",
              name: "github",
              project_id: PROJECT,
              kind: "env",
              target: "GH_TOKEN",
              keys_may_use: true,
              version: 1,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            }),
          );
          return;
        }
        if (req.method === "GET" && req.url === "/v1/machine-secrets") {
          res.writeHead(200, { "content-type": "application/json", "x-request-id": "req_http_3" });
          res.end(
            JSON.stringify({
              object: "list",
              has_more: false,
              data: [
                {
                  object: "machine_secret",
                  name: "github",
                  project_id: PROJECT,
                  kind: "env",
                  target: "GH_TOKEN",
                  keys_may_use: true,
                  version: 1,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
              ],
            }),
          );
          return;
        }
        if (req.method === "POST" && req.url === `/v1/machines/${ID}/machine-secrets`) {
          res.writeHead(200, { "content-type": "application/json", "x-request-id": "req_http_4" });
          res.end(JSON.stringify({ ...running, machine_secrets: ["github"] }));
          return;
        }
        if (req.method === "DELETE" && req.url === "/v1/machine-secrets/github") {
          res.writeHead(204, { "x-request-id": "req_http_5" });
          res.end();
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { type: "not_found", message: "unexpected route" } }));
      });
    });

    const baseURL = await new Promise<string>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
    );
    try {
      const c = new Meadow({ apiKey: FAKE_KEY, baseURL });
      const updated = await c.machines.update(ID, { idle_timeout_seconds: 1800 });
      assert.equal(updated.idle_timeout_seconds, 1800);
      assert.equal(updated._request_id, "req_http_1");

      const secret = await c.machineSecrets.set("github", {
        value: FAKE_KEY,
        kind: "env",
        target: "GH_TOKEN",
        keys_may_use: true,
      });
      assert.equal(secret.name, "github");
      assert.equal(secret._request_id, "req_http_2");

      const page = await c.machineSecrets.list();
      assert.equal(page.data.length, 1);
      assert.equal(page._request_id, "req_http_3");

      const attached = await c.machineSecrets.attach(ID, { name: "github" });
      assert.deepEqual(attached.machine_secrets, ["github"]);
      assert.equal(attached._request_id, "req_http_4");

      await c.machineSecrets.delete("github");

      assert.equal(calls.length, 5);
      for (const call of calls) assert.equal(call.auth, `Bearer ${FAKE_KEY}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
