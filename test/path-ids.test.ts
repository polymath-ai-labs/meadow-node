import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MeadowError, type Meadow } from "../src/index.js";
import { client, reply, type Seen } from "./helpers.js";

const GOOD = "mch_0000a1";

const VALID = ["mch_0000a1", "a:b", "a.b", "a-b", "a_b", "...", "x".repeat(256)];

const INVALID: [string, string][] = [
  [".", "a single dot"],
  ["..", "two dots"],
  ["%2e%2e", "percent-encoded dots"],
  ["%2f", "a percent-encoded slash"],
  ["a/b", "a slash"],
  ["a\\b", "a backslash"],
  ["a b", "a space"],
  [" a", "a leading space"],
  ["a?b", "a question mark"],
  ["a#b", "a hash"],
  ["", "empty"],
  ["a\u0001b", "a control character"],
  ["a\n", "a trailing newline"],
  ["․․", "one-dot leaders"],
  ["．．", "fullwidth full stops"],
  ["x".repeat(257), "257 characters"],
];

type Call = (c: Meadow, ids: string[]) => Promise<unknown>;

interface Method {
  name: string;
  params: string[];
  call: Call;
}

const body = { id: "x", status: "running", object: "list", data: [] };

const METHODS: Method[] = [
  { name: "machines.get", params: ["machineId"], call: (c, [a]) => c.machines.get(a!) },
  { name: "machines.update", params: ["machineId"], call: (c, [a]) => c.machines.update(a!, {} as never) },
  { name: "machines.delete", params: ["machineId"], call: (c, [a]) => c.machines.delete(a!) },
  { name: "machines.exec", params: ["machineId"], call: (c, [a]) => c.machines.exec(a!, "true") },
  { name: "machines.execBackground", params: ["machineId"], call: (c, [a]) => c.machines.execBackground(a!, "true") },
  { name: "machines.execStream", params: ["machineId"], call: (c, [a]) => c.machines.execStream(a!, "true") },
  { name: "machines.getExec", params: ["machineId", "execId"], call: (c, [a, b]) => c.machines.getExec(a!, b!) },
  { name: "machines.killExec", params: ["machineId", "execId"], call: (c, [a, b]) => c.machines.killExec(a!, b!) },
  { name: "machines.writeStdin", params: ["machineId", "execId"], call: (c, [a, b]) => c.machines.writeStdin(a!, b!, { data: "x" }) },
  { name: "machines.uploadFile", params: ["machineId"], call: (c, [a]) => c.machines.uploadFile(a!, "/tmp/x", "x") },
  { name: "machines.downloadFile", params: ["machineId"], call: (c, [a]) => c.machines.downloadFile(a!, "/tmp/x") },
  { name: "machines.downloadFileStream", params: ["machineId"], call: (c, [a]) => c.machines.downloadFileStream(a!, "/tmp/x") },
  { name: "machines.getPortAccess", params: ["machineId"], call: (c, [a]) => c.machines.getPortAccess(a!, 8080) },
  { name: "machines.createSSHAccess", params: ["machineId"], call: (c, [a]) => c.machines.createSSHAccess(a!) },
  { name: "machines.waitRunning", params: ["machineId"], call: (c, [a]) => c.machines.waitRunning(a!) },
  { name: "machines.pause", params: ["machineId"], call: (c, [a]) => c.machines.pause(a!) },
  { name: "machines.resume", params: ["machineId"], call: (c, [a]) => c.machines.resume(a!) },
  { name: "machines.snapshot", params: ["machineId"], call: (c, [a]) => c.machines.snapshot(a!) },
  { name: "machines.getDesktopScreen", params: ["machineId"], call: (c, [a]) => c.machines.getDesktopScreen(a!) },
  { name: "machines.getDesktopStream", params: ["machineId"], call: (c, [a]) => c.machines.getDesktopStream(a!) },
  { name: "machines.sendDesktopInput", params: ["machineId"], call: (c, [a]) => c.machines.sendDesktopInput(a!, { type: "text", text: "x" }) },
  { name: "snapshots.get", params: ["snapshotId"], call: (c, [a]) => c.snapshots.get(a!) },
  { name: "snapshots.delete", params: ["snapshotId"], call: (c, [a]) => c.snapshots.delete(a!) },
  { name: "volumes.get", params: ["volumeId"], call: (c, [a]) => c.volumes.get(a!) },
  { name: "volumes.delete", params: ["volumeId"], call: (c, [a]) => c.volumes.delete(a!) },
  { name: "providers.get", params: ["provider"], call: (c, [a]) => c.providers.get(a!) },
  { name: "agentCredentials.put", params: ["agent"], call: (c, [a]) => c.agentCredentials.put(a as never, { credential: "x" }) },
  { name: "agentCredentials.put with a name", params: ["agent", "name"], call: (c, [a, b]) => c.agentCredentials.put(a as never, { credential: "x", name: b! }) },
  { name: "agentCredentials.delete", params: ["agent"], call: (c, [a]) => c.agentCredentials.delete(a as never) },
  { name: "busChannels.delete", params: ["channel"], call: (c, [a]) => c.busChannels.delete(a!) },
  { name: "busChannels.postMessage", params: ["channel"], call: (c, [a]) => c.busChannels.postMessage(a!, { body: "hi" }) },
  { name: "busChannels.listMessages", params: ["channel"], call: (c, [a]) => Promise.resolve(c.busChannels.listMessages(a!)) },
  { name: "agentCredentials.rename", params: ["agent", "name"], call: (c, [a, b]) => c.agentCredentials.rename(a as never, b!, { name: "new-name" }) },
  { name: "agentCredentials.delete with a name", params: ["agent", "name"], call: (c, [a, b]) => c.agentCredentials.delete(a as never, { name: b! }) },
  { name: "agentProfiles.get", params: ["profile"], call: (c, [a]) => c.agentProfiles.get(a!) },
  { name: "agentProfiles.update", params: ["profile"], call: (c, [a]) => c.agentProfiles.update(a!, { is_default: true }) },
  { name: "agentProfiles.delete", params: ["profile"], call: (c, [a]) => c.agentProfiles.delete(a!) },
  { name: "userAPIKeys.set", params: ["provider"], call: (c, [a]) => c.userAPIKeys.set(a as never, { credentials: "x" }) },
  { name: "userAPIKeys.set with a name", params: ["provider", "name"], call: (c, [a, b]) => c.userAPIKeys.set(a as never, { credentials: "x", name: b! }) },
  { name: "userAPIKeys.delete", params: ["provider"], call: (c, [a]) => c.userAPIKeys.delete(a as never) },
  { name: "userAPIKeys.delete with a name", params: ["provider", "name"], call: (c, [a, b]) => c.userAPIKeys.delete(a as never, { name: b! }) },
  { name: "agentLogins.get", params: ["loginId"], call: (c, [a]) => c.agentLogins.get(a!) },
  { name: "agentLogins.cancel", params: ["loginId"], call: (c, [a]) => c.agentLogins.cancel(a!) },
  { name: "agentLogins.submitCode", params: ["loginId"], call: (c, [a]) => c.agentLogins.submitCode(a!, { code: "abc" }) },
  { name: "images.get", params: ["imageId"], call: (c, [a]) => c.images.get(a!) },
  { name: "images.delete", params: ["imageId"], call: (c, [a]) => c.images.delete(a!) },
  { name: "projects.get", params: ["projectId"], call: (c, [a]) => c.projects.get(a!) },
  { name: "projects.update", params: ["projectId"], call: (c, [a]) => c.projects.update(a!, { name: "p" }) },
  { name: "projects.delete", params: ["projectId"], call: (c, [a]) => c.projects.delete(a!) },
  { name: "keys.get", params: ["keyId"], call: (c, [a]) => c.keys.get(a!) },
  { name: "keys.update", params: ["keyId"], call: (c, [a]) => c.keys.update(a!, {} as never) },
  { name: "keys.rotate", params: ["keyId"], call: (c, [a]) => c.keys.rotate(a!) },
  { name: "keys.revoke", params: ["keyId"], call: (c, [a]) => c.keys.revoke(a!) },
  { name: "providerKeys.set", params: ["provider"], call: (c, [a]) => c.providerKeys.set(a as never, { credentials: {} } as never) },
  { name: "providerKeys.delete", params: ["provider"], call: (c, [a]) => c.providerKeys.delete(a as never) },
  { name: "budgets.getProject", params: ["projectId"], call: (c, [a]) => c.budgets.getProject(a!) },
  { name: "budgets.setProject", params: ["projectId"], call: (c, [a]) => c.budgets.setProject(a!, {} as never) },
  { name: "budgets.deleteProject", params: ["projectId"], call: (c, [a]) => c.budgets.deleteProject(a!) },
  {
    name: "budgets.updateProjectNotificationChannel",
    params: ["projectId"],
    call: (c, [a]) =>
      c.budgets.updateProjectNotificationChannel(a!, {
        expected_updated_at: "2026-01-01T00:00:00Z",
        notification_channel: null,
      }),
  },
  { name: "providerKeys.verify", params: ["provider"], call: (c, [a]) => c.providerKeys.verify(a as never) },
  { name: "providerKeys.setKey", params: ["provider", "name"], call: (c, [a, b]) => c.providerKeys.setKey(a as never, b!, { credentials: {} }) },
  { name: "providerKeys.updateKey", params: ["provider", "name"], call: (c, [a, b]) => c.providerKeys.updateKey(a as never, b!, {}) },
  { name: "providerKeys.verifyKey", params: ["provider", "name"], call: (c, [a, b]) => c.providerKeys.verifyKey(a as never, b!) },
  { name: "providerKeys.deleteKey", params: ["provider", "name"], call: (c, [a, b]) => c.providerKeys.deleteKey(a as never, b!) },
  { name: "providerKeys.reorder", params: ["provider"], call: (c, [a]) => Promise.resolve(c.providerKeys.reorder(a as never, ["default"])) },
  { name: "projects.listMembers", params: ["projectId"], call: (c, [a]) => Promise.resolve(c.projects.listMembers(a!)) },
  { name: "projects.addMember", params: ["projectId", "userId"], call: (c, [a, b]) => c.projects.addMember(a!, b!) },
  { name: "projects.removeMember", params: ["projectId", "userId"], call: (c, [a, b]) => c.projects.removeMember(a!, b!) },
  { name: "members.update", params: ["userId"], call: (c, [a]) => c.members.update(a!, { role: "member" }) },
  { name: "members.remove", params: ["userId"], call: (c, [a]) => c.members.remove(a!) },
  { name: "invites.revoke", params: ["inviteId"], call: (c, [a]) => c.invites.revoke(a!) },
  { name: "invites.accept", params: ["inviteId"], call: (c, [a]) => c.invites.accept(a!) },
  { name: "invites.resend", params: ["inviteId"], call: (c, [a]) => c.invites.resend(a!) },
  { name: "invites.getLink", params: ["token"], call: (c, [a]) => c.invites.getLink(a!) },
];

function recording() {
  const seen: Seen[] = [];
  const fetch = async (req: Request): Promise<Response> => {
    seen.push({ method: req.method, url: new URL(req.url), headers: req.headers, body: "" });
    return reply(200, body);
  };
  return { c: client(fetch, { maxRetries: 0 }), seen };
}

function argsWith(method: Method, position: number, value: string): string[] {
  return method.params.map((_, i) => (i === position ? value : GOOD));
}

describe("path ids", () => {
  for (const method of METHODS) {
    for (let position = 0; position < method.params.length; position++) {
      const param = method.params[position]!;
      it(`${method.name} refuses every invalid ${param} before any request`, async () => {
        const { c, seen } = recording();
        for (const [bad, label] of INVALID) {
          await assert.rejects(
            method.call(c, argsWith(method, position, bad)),
            (e: unknown) => e instanceof MeadowError && e.message.startsWith(`${param} must be`) && (bad.length < 3 || !e.message.includes(bad)),
            `${label} was accepted or echoed`,
          );
        }
        assert.equal(seen.length, 0);
      });

      it(`${method.name} sends every valid ${param}, percent-encoded once`, async () => {
        const { c, seen } = recording();
        for (const good of VALID) {
          const before = seen.length;
          await method.call(c, argsWith(method, position, good));
          assert.equal(seen.length, before + 1, `${good} sent no request`);
          const segments = seen.at(-1)!.url.pathname.split("/");
          assert.ok(segments.includes(encodeURIComponent(good)), `${good} is not a path segment of ${seen.at(-1)!.url.pathname}`);
        }
      });
    }
  }

  it("refuses a port outside 1 to 65535 before any request", async () => {
    const { c, seen } = recording();
    for (const port of [0, -1, 65536, 1.5, Number.NaN]) {
      await assert.rejects(c.machines.getPortAccess(GOOD, port), MeadowError);
    }
    assert.equal(seen.length, 0);
  });
});
