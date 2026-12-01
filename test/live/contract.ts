import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { APIStatusError, Meadow, NotFoundError, PermissionDeniedError, type ExecEvent, type ProviderSlug, type Sandbox } from "../../src/index.js";
import { quickstart } from "./quickstart.js";

/**
 * Runs the README quickstart against a live Meadow. Run it with
 * `scripts/contract` or `npm run contract`, never with `npm test`. It needs
 * MEADOW_CONTRACT_TEST=1 and MEADOW_API_KEY (and MEADOW_BASE_URL for a host
 * other than the hosted API), and a sandbox vendor key stored on that
 * account. It makes one sandbox named meadow-test-sdk-node. The quickstart
 * deletes it with `await using`; this test then deletes every sandbox of that
 * name that is still alive, so a failure between create and exec leaves none.
 *
 * The second group calls each operation once against the live API,
 * with one sandbox of the smallest size, one project and one key, all named
 * meadow-test-sdk-node and deleted at the end. It uploads one build context
 * to the key's default project: there is no call to delete it, and it expires
 * 24 hours after its last use. Set MEADOW_CONTRACT_LEDGER to a file path to
 * append each id it creates to that file.
 *
 * The second group also calls the operations a key may call without side
 * effects: a route preview (it creates nothing),
 * pricing, retention, an invite link with a made-up token, a verify on a
 * vendor with no stored key (never on a stored key), and the members of the
 * test project. A person is added to and removed from that project only
 * when MEADOW_CONTRACT_USER_ID names one. A People call with the key checks
 * the wiring only: the server answers it 403 `scope_missing`. It never calls
 * accessRequests.create or a People write.
 */
const NAME = "meadow-test-sdk-node";


async function deleteLeftovers(): Promise<string[]> {
  const client = new Meadow();
  const deleted: string[] = [];
  for (const status of ["creating", "running"] as const) {
    for await (const sandbox of client.sandboxes.list({ status, limit: 50 })) {
      if (sandbox.name === NAME) {
        await sandbox.delete();
        deleted.push(sandbox.id);
      }
    }
  }
  return deleted;
}

const enabled = process.env["MEADOW_CONTRACT_TEST"] === "1" && Boolean(process.env["MEADOW_API_KEY"]);

(enabled ? describe : describe.skip)("contract: the README quickstart against a live Meadow", () => {
  it("runs to the end and deletes its sandbox", { timeout: 600_000 }, async () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const code = quickstart(readFileSync(join(root, "README.md"), "utf8"))
      .replace('"my-first-sandbox"', JSON.stringify(NAME))
      .replace('from "meadow-node"', `from ${JSON.stringify(pathToFileURL(join(root, "dist-test/src/index.js")).href)}`);
    assert.ok(code.includes(NAME));
    const js = ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ["esnext"] },
    }).outputText;
    const dir = mkdtempSync(join(tmpdir(), "meadow-node-contract-"));
    try {
      const file = join(dir, "quickstart.mjs");
      writeFileSync(file, js);
      const run = spawnSync(process.execPath, [file], { encoding: "utf8", env: process.env, timeout: 590_000 });
      process.stdout.write(run.stdout);
      process.stderr.write(run.stderr);
      assert.equal(run.status, 0);
      assert.match(run.stdout, /hello from the sandbox/);
      assert.match(run.stdout, /hello from my machine/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      const left = await deleteLeftovers();
      if (left.length > 0) console.error(`deleted leftover sandboxes: ${left.join(", ")}`);
    }
  });
});

/** Appends `kind id state` to MEADOW_CONTRACT_LEDGER, when it is set. */
function ledger(kind: string, id: string, state: string): void {
  const file = process.env["MEADOW_CONTRACT_LEDGER"];
  if (file) appendFileSync(file, `${new Date().toISOString()} ${kind} ${id} ${state}\n`);
  console.log(`ledger: ${kind} ${id} ${state}`);
}

/** Logs the request id of a call the way the ledger logs ids. */
function requestID(operation: string, id: string | null | undefined): void {
  console.log(`request: ${operation} ${id ?? "(none)"}`);
}

/** A gzipped tar holding one file, `Dockerfile`, built by hand so the test needs no tar program. */
export function tinyBuildContext(): Uint8Array {
  const content = new TextEncoder().encode("FROM python:3.12-slim\n");
  const header = new Uint8Array(512);
  const put = (text: string, at: number) => header.set(new TextEncoder().encode(text), at);
  put("Dockerfile", 0);
  put("0000644\0", 100);
  put("0000000\0", 108);
  put("0000000\0", 116);
  put(content.length.toString(8).padStart(11, "0") + "\0", 124);
  put("00000000000\0", 136);
  put("        ", 148);
  put("0", 156);
  put("ustar\0", 257);
  put("00", 263);
  let sum = 0;
  for (const b of header) sum += b;
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  const body = new Uint8Array(Math.ceil(content.length / 512) * 512);
  body.set(content);
  const tar = new Uint8Array(512 + body.length + 1024);
  tar.set(header, 0);
  tar.set(body, 512);
  return new Uint8Array(gzipSync(tar));
}

(enabled ? describe : describe.skip)("contract: each operation against a live Meadow", () => {
  const client = new Meadow();
  const state: { sandbox?: Sandbox; projectId?: string; keyId?: string } = {};

  after(async () => {
    if (state.sandbox) {
      await state.sandbox.delete().catch(() => undefined);
      ledger("sandbox", state.sandbox.id, "deleted");
    }
    const left = await deleteLeftovers();
    for (const id of left) ledger("sandbox", id, "deleted (leftover)");
    if (state.keyId) {
      await client.keys.revoke(state.keyId).catch(() => undefined);
      ledger("key", state.keyId, "revoked");
    }
    if (state.projectId) {
      await client.budgets.deleteProject(state.projectId).catch(() => undefined);
      await client.projects.delete(state.projectId).catch((err: unknown) => console.error("project delete:", String(err)));
      ledger("project", state.projectId, "delete sent");
    }
  });

  it("keys.getCurrent reads the key, with a request id", async () => {
    const key = await client.keys.getCurrent();
    assert.match(key.id, /^key_/);
    assert.ok(key._request_id);
  });

  it("a real 404 has the shared error text and a request id", async () => {
    const err = await client.sandboxes.get(`sbx_${"0".repeat(24)}`).catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError, String(err));
    assert.ok(err.requestID, "the 404 has no request id");
    const head = err.code ? `404 ${err.code}: ` : "404: ";
    const text = String(err);
    assert.ok(text.startsWith(`NotFoundError: ${head}${err.message}`), text);
    assert.ok(text.endsWith(` (request_id: ${err.requestID})`), text);
    console.log(`404 text: ${text}`);
  });

  it("projects create and update, and a project budget setProject, getProject, deleteProject", async () => {
    const project = await client.projects.create({ name: NAME });
    state.projectId = project.id;
    ledger("project", project.id, "created");
    const renamed = await client.projects.update(project.id, { name: `${NAME}-renamed` });
    assert.equal(renamed.name, `${NAME}-renamed`);
    const put = await client.budgets.setProject(project.id, { limit_usd: 1000, reset_interval: "monthly", alert_thresholds: [] });
    assert.equal(put.limit_usd, 1000);
    const got = await client.budgets.getProject(project.id);
    assert.equal(got.id, put.id);
    await client.budgets.deleteProject(project.id);
    await assert.rejects(client.budgets.getProject(project.id), NotFoundError);
  });

  it("keys create, get, update, rotate and revoke a key of the test project", async () => {
    assert.ok(state.projectId, "no project");
    const created = await client.keys.create({ name: NAME, scopes: ["sandboxes"], project_id: state.projectId });
    state.keyId = created.id;
    ledger("key", created.id, "created");
    assert.ok(typeof created.secret === "string" && created.secret.length > 0);
    assert.equal((await client.keys.get(created.id)).id, created.id);
    assert.equal((await client.keys.update(created.id, { name: `${NAME}-renamed` })).name, `${NAME}-renamed`);
    const rotated = await client.keys.rotate(created.id, {});
    assert.ok(typeof rotated.secret === "string" && rotated.secret !== created.secret);
    await client.keys.revoke(created.id);
    ledger("key", created.id, "revoked");
  });

  it("reads usage, requests, the audit log, provider keys and images", async () => {
    const usage = await client.usage.get();
    assert.ok(usage._request_id);
    const requests = await client.usage.listRequests({ limit: 1 });
    assert.ok(Array.isArray(requests.data));
    const audit = await client.auditLogs.list({ limit: 1 });
    assert.ok(Array.isArray(audit.data));
    const providers = await client.providerKeys.list();
    assert.ok(Array.isArray(providers.data));
    const images = await client.images.list({ limit: 1 });
    assert.ok(Array.isArray(images.data));
  });

  it("sandboxes.previewRoute previews a create and creates nothing", async () => {
    const route = await client.sandboxes.previewRoute({ name: NAME, image: "python:3.12-slim", resources: { cpu: 1, memory_mb: 1024 } });
    requestID("routeSandbox", route._request_id);
    assert.equal(route.object, "sandbox_route");
    assert.ok(Array.isArray(route.candidates));
    assert.ok(Array.isArray(route.excluded));
    for await (const sandbox of client.sandboxes.list({ status: "creating", limit: 50 })) assert.notEqual(sandbox.name, NAME);
  });

  it("usage.getPricing and usage.getRetention", async () => {
    const pricing = await client.usage.getPricing();
    requestID("getPricing", pricing._request_id);
    assert.equal(typeof pricing.version, "string");
    const retention = await client.usage.getRetention();
    requestID("getRetention", retention._request_id);
    assert.equal(retention.object, "retention");
  });

  it("invites.getLink with a made-up token is a 404 invite_not_found", async () => {
    const err = await client.invites.getLink(`inv_${"0".repeat(26)}`).catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError, String(err));
    assert.equal(err.code, "invite_not_found");
    requestID("getInviteLink (404)", err.requestID);
  });

  it("providerKeys.verify on a vendor with no stored key is a 404", async () => {
    const stored = new Set((await client.providerKeys.list()).data.map((k) => k.provider));
    const all: ProviderSlug[] = ["deepseek", "fireworks", "xai", "azure", "bedrock", "vertex", "openrouter", "google", "openai", "anthropic", "modal", "daytona"];
    const missing = all.find((p) => !stored.has(p));
    assert.ok(missing, "every vendor has a stored key: nothing safe to verify");
    const err = await client.providerKeys.verify(missing).catch((e: unknown) => e);
    assert.ok(err instanceof NotFoundError, String(err));
    requestID(`verifyProviderKey ${missing} (404 ${err.code ?? ""})`, err.requestID);
  });

  it("providerKeys.list names each key, and verifyKey and deleteKey on a vendor with no stored key are 404s", async () => {
    const keys = (await client.providerKeys.list()).data;
    for (const key of keys) {
      assert.equal(typeof key.name, "string", `${key.provider} has no name`);
      assert.equal(typeof key.position, "number", `${key.provider} has no position`);
      // null is a key stored before per-project keys, until a migration gives it a list.
      assert.ok(key.project_ids === null || Array.isArray(key.project_ids), `${key.provider}:${key.name} has no project list`);
    }
    const stored = new Set(keys.map((k) => k.provider));
    const all: ProviderSlug[] = ["deepseek", "fireworks", "xai", "azure", "bedrock", "vertex", "openrouter", "google", "openai", "anthropic", "modal", "daytona"];
    const missing = all.find((p) => !stored.has(p));
    assert.ok(missing, "every vendor has a stored key: nothing safe to call");
    const verifyErr = await client.providerKeys.verifyKey(missing, NAME).catch((e: unknown) => e);
    assert.ok(verifyErr instanceof NotFoundError, String(verifyErr));
    requestID(`verifyNamedProviderKey ${missing} (404 ${verifyErr.code ?? ""})`, verifyErr.requestID);
    const deleteErr = await client.providerKeys.deleteKey(missing, NAME).catch((e: unknown) => e);
    assert.ok(deleteErr instanceof NotFoundError, String(deleteErr));
    requestID(`deleteNamedProviderKey ${missing} (404 ${deleteErr.code ?? ""})`, deleteErr.requestID);
  });

  it("projects.listMembers, addMember and removeMember on the test project", async () => {
    assert.ok(state.projectId, "no project");
    const members = await client.projects.listMembers(state.projectId);
    requestID("listProjectMembers", members._request_id);
    assert.deepEqual(members.data, []);
    const userID = process.env["MEADOW_CONTRACT_USER_ID"];
    if (userID) {
      const added = await client.projects.addMember(state.projectId, userID);
      requestID("addProjectMember", added._request_id);
      assert.equal(added.user_id, userID);
      await client.projects.removeMember(state.projectId, userID);
      console.log("request: removeProjectMember (204, no body)");
      assert.deepEqual((await client.projects.listMembers(state.projectId)).data, []);
    } else {
      const err = await client.projects.addMember(state.projectId, `usr_${"0".repeat(26)}`).catch((e: unknown) => e);
      assert.ok(err instanceof NotFoundError, String(err));
      assert.equal(err.code, "member_not_found");
      requestID("addProjectMember (404)", err.requestID);
    }
  });

  it("members.list with an API key is refused 403 scope_missing (wiring check)", async () => {
    const err = await Promise.resolve(client.members.list()).catch((e: unknown) => e);
    assert.ok(err instanceof PermissionDeniedError, String(err));
    assert.equal(err.code, "scope_missing");
    requestID("listMembers (403)", err.requestID);
  });

  it("images.createBuildContext uploads a tar.gz to the default project", async () => {
    const ctx = await client.images.createBuildContext(tinyBuildContext());
    assert.ok(typeof ctx.id === "string" && ctx.id.length > 0);
    ledger("build_context", ctx.id, `created, expires ${ctx.expires_at} (no delete call)`);
  });

  it("a sandbox: create, waitRunning, update, createSSHAccess, getPortAccess, exec, execStream, execBackground, getExec, delete", { timeout: 600_000 }, async () => {
    const sandbox = await client.sandboxes.create({
      name: NAME,
      image: "python:3.12-slim",
      resources: { cpu: 1, memory_mb: 1024 },
      timeout_seconds: 600,
      ssh: true,
      ports: [8080],
      network: { allow_domains: ["example.com"] },
    });
    state.sandbox = sandbox;
    ledger("sandbox", sandbox.id, `created on ${sandbox.provider ?? "?"}`);
    const running = await client.sandboxes.waitRunning(sandbox.id, { timeout: 300_000 });
    assert.equal(running.status, "running");
    assert.ok(running._request_id);

    const updated = await client.sandboxes.update(sandbox.id, { network: { allow_domains: ["example.org"] } });
    assert.deepEqual(updated.network?.allow_domains, ["example.org"]);
    assert.deepEqual((await client.sandboxes.get(sandbox.id)).network?.allow_domains, ["example.org"]);

    const ssh = await client.sandboxes.createSSHAccess(sandbox.id);
    assert.ok(typeof ssh.username === "string" && ssh.username.length > 0);
    assert.ok(ssh.host);

    const port = await client.sandboxes.getPortAccess(sandbox.id, 8080);
    assert.ok(port.url);

    const result = await running.exec("echo hello");
    assert.equal(result.exit_code, 0);
    assert.equal(result.stdout, "hello\n");

    const events: ExecEvent[] = [];
    for await (const event of await running.execStream("echo one; echo two >&2")) events.push(event);
    for (const e of events.slice(0, -1)) assert.ok(e.event === "stdout" || e.event === "stderr", e.event);
    const out = events.filter((e) => e.event === "stdout").map((e) => (e.event === "stdout" ? e.data : "")).join("");
    const err = events.filter((e) => e.event === "stderr").map((e) => (e.event === "stderr" ? e.data : "")).join("");
    assert.equal(out, "one\n");
    assert.equal(err, "two\n");
    const last = events.at(-1)!;
    assert.ok(last.event === "exit" && last.exit_code === 0 && last.timed_out === false);
    assert.equal("type" in last, false);

    const started = await running.execBackground("sleep 1; echo done");
    let exec = await client.sandboxes.getExec(sandbox.id, started.id, { wait_seconds: 30 });
    for (let i = 0; i < 5 && exec.status === "running"; i += 1) {
      exec = await client.sandboxes.getExec(sandbox.id, started.id, { wait_seconds: 30 });
    }
    assert.equal(exec.status, "exited");
    assert.equal(exec.exit_code, 0);
    assert.equal(exec.stdout, "done\n");

    await running.delete();
    ledger("sandbox", sandbox.id, "deleted");
    state.sandbox = undefined;
  });

  it("errors from the live API are APIStatusError with the shared text", async () => {
    const err = await client.sandboxes.update(`sbx_${"0".repeat(24)}`, { network: {} }).catch((e: unknown) => e);
    assert.ok(err instanceof APIStatusError, String(err));
    assert.match(String(err), /^[A-Za-z]+Error: \d{3}( [a-z_]+)?: .+ \(request_id: .+\)$/);
  });
});
