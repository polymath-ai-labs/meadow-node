import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { ExecStreamError, MeadowError, NotFoundError, Machine, type ExecEvent, type ProviderSlug } from "../src/index.js";
import { protect } from "../src/protect.js";
import { client, fixture, json, reply, scripted } from "./helpers.js";

const running = json("machine-running.json") as Record<string, unknown>;

function sse(text: string): Response {
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function collect(stream: AsyncIterable<ExecEvent>): Promise<ExecEvent[]> {
  const out: ExecEvent[] = [];
  for await (const ev of stream) out.push(ev.event === "exit" ? ev : { event: ev.event, data: ev.data });
  return out;
}

describe("machine object", () => {
  it("has the API fields and acts on its own id", async () => {
    const { fetch, seen } = scripted(reply(202, running), reply(200, json("exec-result.json")), reply(204));
    const c = client(fetch);
    const machine = await c.machines.create({ image: "python:3.12-slim", timeout_seconds: 600, wait: true });
    assert.ok(machine instanceof Machine);
    assert.equal(machine.id, "mch_0000000000000000000000a1");
    assert.equal(machine.status, "running");
    const out = await machine.exec("python --version");
    assert.match(out.stdout, /hello from the machine/);
    assert.equal(await machine.delete(), null);
    assert.equal(seen[1]!.url.pathname, "/v1/machines/mch_0000000000000000000000a1/exec");
    assert.equal(seen[2]!.method, "DELETE");
    assert.deepEqual(machine.toJSON(), running);
  });

  it("deletes itself at the end of an await using block", async () => {
    const { fetch, seen } = scripted(reply(202, running), reply(404, { error: { type: "not_found", message: "gone" } }));
    const c = client(fetch);
    {
      await using machine = await c.machines.create({ image: "python:3.12-slim" });
      assert.equal(machine.id, "mch_0000000000000000000000a1");
    }
    assert.equal(seen[1]!.method, "DELETE");
  });

  it("returns the machine when the provider is slow to delete", async () => {
    const { fetch } = scripted(reply(202, { ...running, status: "terminating" }));
    const left = await client(fetch).machines.delete("mch_0000000000000000000000a1");
    assert.equal(left?.status, "terminating");
  });

  it("uploads and downloads bytes", async () => {
    const { fetch, seen } = scripted(reply(204), new Response("hello\n", { status: 200, headers: { "content-type": "application/octet-stream" } }));
    const c = client(fetch);
    await c.machines.uploadFile("mch_0000000000000000000000a1", "/tmp/a b.txt", "hello\n");
    const bytes = await c.machines.downloadFile("mch_0000000000000000000000a1", "/tmp/a b.txt");
    assert.equal(new TextDecoder().decode(bytes), "hello\n");
    assert.equal(seen[0]!.method, "PUT");
    assert.equal(seen[0]!.url.searchParams.get("path"), "/tmp/a b.txt");
    assert.equal(seen[0]!.headers.get("content-type"), "application/octet-stream");
    assert.equal(seen[0]!.body, "hello\n");
  });

  it("refreshes and waits until running", async () => {
    const { fetch } = scripted(reply(200, { ...running, status: "creating" }), reply(200, running));
    const s = await client(fetch).machines.waitRunning("mch_0000000000000000000000a1", { interval: 1 });
    assert.equal(s.status, "running");
  });

  it("ends the wait at its timeout when a poll stalls", async () => {
    const stalled = (req: Request) =>
      new Promise<Response>((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true }));
    const started = Date.now();
    const err = await client(stalled).machines.waitRunning("mch_0000000000000000000000a1", { timeout: 200 }).catch((e: unknown) => e);
    const took = Date.now() - started;
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, "The machine was still creating when the wait ended.");
    assert.ok(took < 2_000, `the wait took ${took} ms`);
  });

  it("does not poll again after the timeout, so a machine that runs later is not reported running", async () => {
    const { fetch, seen } = scripted(reply(200, { ...running, status: "creating" }), reply(200, running));
    const started = Date.now();
    const err = await client(fetch)
      .machines.waitRunning("mch_0000000000000000000000a1", { timeout: 150, interval: 60_000 })
      .catch((e: unknown) => e);
    assert.ok(err instanceof MeadowError);
    assert.equal(err.message, "The machine was still creating when the wait ended.");
    assert.equal(seen.length, 1);
    assert.ok(Date.now() - started < 2_000);
  });

  it("fails the wait when the machine failed", async () => {
    const { fetch } = scripted(reply(200, { ...running, status: "failed", failure_reason: "image not found" }));
    await assert.rejects(client(fetch).machines.waitRunning("mch_0000000000000000000000a1"), /failed: image not found/);
  });

  it("a NotFoundError from the server is typed", async () => {
    const { fetch } = scripted(reply(404, { error: { type: "not_found", code: "machine_not_found", message: "no such machine" } }));
    await assert.rejects(client(fetch).machines.get("mch_0000000000000000000000a1"), NotFoundError);
  });
});

describe("streamed exec", () => {
  it("yields output chunks and the exit", async () => {
    const { fetch, seen } = scripted(sse(fixture("exec-stream.txt")));
    const stream = await client(fetch).machines.execStream("mch_0000000000000000000000a1", "make test");
    assert.deepEqual(await collect(stream), [
      { event: "stdout", data: "line 1\n" },
      { event: "stdout", data: "line 2\n" },
      { event: "stderr", data: "warn\n" },
      { event: "exit", exit_code: 2, timed_out: false },
    ]);
    assert.deepEqual(JSON.parse(seen[0]!.body), { command: "make test", stream: true });
    assert.equal(seen[0]!.headers.get("accept"), "text/event-stream");
  });

  it("reads events split across chunks and CRLF line ends", async () => {
    const parts = ['event: stdout\r\ndata: "a', 'b\\n"\r\n\r\nevent: ex', 'it\r\ndata: {"exit_code":0,"timed_out":true}\r\n\r\n'];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const p of parts) controller.enqueue(new TextEncoder().encode(p));
        controller.close();
      },
    });
    const { fetch } = scripted(new Response(body, { status: 200 }));
    const events = await collect(await client(fetch).machines.execStream("mch_0000000000000000000000a1", "x"));
    assert.deepEqual(events, [
      { event: "stdout", data: "ab\n" },
      { event: "exit", exit_code: 0, timed_out: true },
    ]);
  });

  it("throws on an error event", async () => {
    const text = 'event: stdout\ndata: "x"\n\nevent: error\ndata: {"error":{"type":"unavailable","code":"server_restarting","message":"restarting"},"request_id":"req_000000000000000000000003"}\n\n';
    const { fetch } = scripted(sse(text));
    const err = await collect(await client(fetch).machines.execStream("mch_0000000000000000000000a1", "x")).catch((e: unknown) => e);
    assert.ok(err instanceof ExecStreamError);
    assert.equal(err.code, "server_restarting");
    assert.equal(err.requestID, "req_000000000000000000000003");
  });

  it("throws when the stream ends without exit", async () => {
    const { fetch } = scripted(sse('event: stdout\ndata: "x"\n\n'));
    await assert.rejects(collect(await client(fetch).machines.execStream("mch_0000000000000000000000a1", "x")), ExecStreamError);
  });

  it("is never sent again once it has started", async () => {
    const { fetch, seen } = scripted(reply(502, { error: { type: "provider_error", message: "x" } }, { "retry-after": "0" }));
    await assert.rejects(client(fetch).machines.execStream("mch_0000000000000000000000a1", "x"));
    assert.equal(seen.length, 1);
  });
});

describe("v0.4.0 fields, providers and redaction", () => {
  it("sends new MachineCreate fields, exposes new Machine fields and polls past queued", async () => {
    const queued = {
      ...running,
      status: "queued",
      model_access_key_id: "key_0000000000000000000000m1",
      environment_id: "env_0000000000000000000000e1",
      no_env: false,
      auto_extend_on_prompt: true,
      private_owner_only: true,
      owner_user_id: "usr_0000000000000000000000u1",
      queue_expires_at: "2026-01-01T01:00:00Z",
      queue_reason: "capacity",
      poll_after_seconds: 5,
    };
    const { fetch, seen } = scripted(reply(202, queued), reply(200, running));
    const providers: ProviderSlug[] = ["boxd", "byoc", "digitalocean", "aws", "gcp", "runpod"];
    assert.equal(providers.length, 6);
    const machine = await client(fetch).machines.create({
      resources: { size: "s" },
      provider: { only: ["digitalocean"], all_enabled: true },
      model_access: {},
      ttl_seconds: 1800,
      environment: "default",
      no_env: false,
      auto_extend_on_prompt: true,
      queue_timeout_seconds: 120,
      private_owner_only: true,
      allow_reserved_lease: false,
    });
    assert.deepEqual(JSON.parse(seen[0]!.body), {
      resources: { size: "s" },
      provider: { only: ["digitalocean"], all_enabled: true },
      model_access: {},
      ttl_seconds: 1800,
      environment: "default",
      no_env: false,
      auto_extend_on_prompt: true,
      queue_timeout_seconds: 120,
      private_owner_only: true,
      allow_reserved_lease: false,
    });
    assert.equal(machine.status, "queued");
    assert.equal(machine.model_access_key_id, "key_0000000000000000000000m1");
    assert.equal(machine.environment_id, "env_0000000000000000000000e1");
    assert.equal(machine.no_env, false);
    assert.equal(machine.auto_extend_on_prompt, true);
    assert.equal(machine.private_owner_only, true);
    assert.equal(machine.owner_user_id, "usr_0000000000000000000000u1");
    assert.equal(machine.queue_reason, "capacity");
    assert.equal(machine.poll_after_seconds, 5);
    const ready = await machine.waitRunning({ timeout: 5_000, interval: 10 });
    assert.equal(ready.status, "running");
  });

  it("hides new credential fields in inspect and JSON output", () => {
    const token = "mdw_test_00000000000000000000000000000000";
    const obj = protect({
      channel_ticket: token,
      client_grant: token,
      guest_grant: token,
      device_code: token,
      start_auth_nonce: token,
      proof_signature: token,
    });
    assert.equal(obj.channel_ticket, token);
    assert.equal(obj.client_grant, token);
    assert.ok(!inspect(obj).includes(token));
    assert.ok(!JSON.stringify(obj).includes(token));
  });
});

describe("v0.4.1 passive status, resource pressure and providers", () => {
  it("reads passive machine status on the resource and handle", async () => {
    const snapshot = {
      object: "machine_status",
      id: "mch_0000000000000000000000a1",
      status: "running",
      provider: "runpod",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      expires_at: "2026-01-01T01:00:00Z",
      stale_reconcile_notice: "stored control-plane state without live provider reconciliation",
    };
    const { fetch, seen } = scripted(reply(200, snapshot), reply(200, running), reply(200, snapshot));
    const c = client(fetch);
    const got = await c.machines.status("mch_0000000000000000000000a1");
    assert.equal(got.status, "running");
    assert.equal(got.provider, "runpod");
    assert.match(got.stale_reconcile_notice, /stored control-plane state/);
    assert.equal(seen[0]!.method, "GET");
    assert.equal(seen[0]!.url.pathname, "/v1/machines/mch_0000000000000000000000a1/status");

    const m = await c.machines.get("mch_0000000000000000000000a1");
    const viaHandle = await m.getStatus();
    assert.equal(viaHandle.provider, "runpod");
    assert.equal(seen[2]!.url.pathname, "/v1/machines/mch_0000000000000000000000a1/status");
  });

  it("exposes resource_pressure on machine metrics and key management fields", async () => {
    const metricsBody = {
      object: "machine_metrics",
      machine_id: "mch_0000000000000000000000a1",
      provider: "aws",
      source: "guest",
      sampled_at: "2026-01-01T00:00:00Z",
      cpu: { count: 2, used_percent: 42 },
      memory: { limit_bytes: 2147483648, used_bytes: 1825361100, used_percent: 85 },
      disk: { total_bytes: 10737418240, used_bytes: 6442450944, used_percent: 60 },
      resource_pressure: {
        level: "warning",
        memory_pressure_pct: 85,
        disk_pressure_pct: 60,
        reasons: ["memory_high"],
        advisory_only: true,
      },
    };
    const keyBody = {
      id: "key_0000000000000000000000k1",
      project_id: "prj_0000000000000000000000p1",
      created_at: "2026-01-01T00:00:00Z",
      secret: "mdw_test_00000000000000000000000000000000",
    };
    const { fetch, seen } = scripted(reply(200, metricsBody), reply(201, keyBody));
    const c = client(fetch);
    const metrics = await c.machines.metrics("mch_0000000000000000000000a1");
    assert.equal(metrics.resource_pressure?.level, "warning");
    assert.equal(metrics.resource_pressure?.advisory_only, true);

    await c.keys.create({
      project_id: "prj_0000000000000000000000p1",
      model_limit: 10,
      machine_limit: 20,
      limit_action: "pause_machines",
      tool_hold: "estimated",
      spend_headers: true,
      allowed_machine_providers: ["aws", "gcp", "runpod"],
    });
    assert.deepEqual(JSON.parse(seen[1]!.body).allowed_machine_providers, ["aws", "gcp", "runpod"]);
    assert.equal(JSON.parse(seen[1]!.body).tool_hold, "estimated");
    assert.equal(JSON.parse(seen[1]!.body).spend_headers, true);
  });
});

describe("v0.4.2 alert preferences, cached_only metrics and providers", () => {
  it("reads and replaces project alert preferences and sends cached_only on metrics", async () => {
    const prefsBody = {
      object: "project_alert_preferences",
      project_id: "prj_0000000000000000000000p1",
      revision: "r1.c1",
      updated_at: "2026-01-01T00:00:00Z",
      can_edit: true,
      channels: { email: true, webhook: true },
      destinations: { email_ready: true, webhook_configured: true, budget_email_configured: false },
      events: [
        {
          event_type: "budget.threshold_crossed",
          category: "budgets",
          stage: "live",
          label: "Budget threshold reached",
          description: "Triggers when project spend crosses a configured alert threshold.",
          defaults: { email: true, webhook: true },
          email: true,
          webhook: false,
          email_state: "active",
          webhook_state: "off",
        },
      ],
    };
    const metricsBody = {
      object: "machine_metrics",
      machine_id: "mch_0000000000000000000000a1",
      provider: "e2b",
      source: "control_plane",
      sampled_at: "2026-01-01T00:00:00Z",
    };
    const keyBody = {
      id: "key_0000000000000000000000k1",
      project_id: "prj_0000000000000000000000p1",
      created_at: "2026-01-01T00:00:00Z",
      secret: "mdw_test_00000000000000000000000000000000",
    };
    const { fetch, seen } = scripted(
      reply(200, prefsBody),
      reply(200, prefsBody),
      reply(200, metricsBody),
      reply(201, keyBody),
    );
    const c = client(fetch);

    const got = await c.projects.getAlertPreferences("prj_0000000000000000000000p1");
    assert.equal(got.revision, "r1.c1");
    assert.equal(got.events[0]!.webhook_state, "off");
    assert.equal(seen[0]!.method, "GET");
    assert.equal(seen[0]!.url.pathname, "/v1/projects/prj_0000000000000000000000p1/alert-preferences");

    const saved = await c.projects.setAlertPreferences("prj_0000000000000000000000p1", {
      revision: "r1.c1",
      channels: { email: true, webhook: true },
      overrides: [{ event_type: "budget.threshold_crossed", email: true, webhook: false }],
    });
    assert.equal(saved.project_id, "prj_0000000000000000000000p1");
    assert.equal(seen[1]!.method, "PUT");
    assert.deepEqual(JSON.parse(seen[1]!.body), {
      revision: "r1.c1",
      channels: { email: true, webhook: true },
      overrides: [{ event_type: "budget.threshold_crossed", email: true, webhook: false }],
    });

    await c.machines.metrics("mch_0000000000000000000000a1", { cached_only: true });
    assert.equal(seen[2]!.url.searchParams.get("cached_only"), "true");

    await c.keys.create({
      project_id: "prj_0000000000000000000000p1",
      allowed_providers: ["modalmodelapis"],
      allowed_machine_providers: ["lambda", "beam"],
    });
    assert.deepEqual(JSON.parse(seen[3]!.body).allowed_providers, ["modalmodelapis"]);
    assert.deepEqual(JSON.parse(seen[3]!.body).allowed_machine_providers, ["lambda", "beam"]);
  });
});
