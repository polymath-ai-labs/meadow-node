import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { client, reply } from "./helpers.js";

/**
 * Every operation in openapi.yaml and the method that sends it, in each
 * language's casing the same as in the Python and Go SDKs. An operation
 * missing here is an operation the SDK does not wrap.
 */
const METHOD_FOR: Record<string, string> = {
  createSandbox: "sandboxes.create",
  listSandboxes: "sandboxes.list",
  routeSandbox: "sandboxes.previewRoute",
  getSandbox: "sandboxes.get",
  updateSandbox: "sandboxes.update",
  deleteSandbox: "sandboxes.delete",
  execInSandbox: "sandboxes.exec",
  getExec: "sandboxes.getExec",
  killExec: "sandboxes.killExec",
  writeExecStdin: "sandboxes.writeStdin",
  getPort: "sandboxes.getPortAccess",
  createSshAccess: "sandboxes.createSSHAccess",
  uploadFile: "sandboxes.uploadFile",
  downloadFile: "sandboxes.downloadFile",
  pauseSandbox: "sandboxes.pause",
  resumeSandbox: "sandboxes.resume",
  createSnapshot: "sandboxes.snapshot",
  getDesktopScreen: "sandboxes.getDesktopScreen",
  getDesktopStream: "sandboxes.getDesktopStream",
  sendDesktopInput: "sandboxes.sendDesktopInput",
  listSnapshots: "snapshots.list",
  getSnapshot: "snapshots.get",
  deleteSnapshot: "snapshots.delete",
  createVolume: "volumes.create",
  listVolumes: "volumes.list",
  getVolume: "volumes.get",
  deleteVolume: "volumes.delete",
  listProviders: "providers.list",
  getProvider: "providers.get",
  listAgentCredentials: "agentCredentials.list",
  putAgentCredential: "agentCredentials.put",
  deleteAgentCredential: "agentCredentials.delete",
  putNamedAgentCredential: "agentCredentials.put",
  deleteNamedAgentCredential: "agentCredentials.delete",
  listModalEnvironments: "providerKeys.listModalEnvironments",
  createImage: "images.create",
  listImages: "images.list",
  getImage: "images.get",
  deleteImage: "images.delete",
  createBuildContext: "images.createBuildContext",
  createProject: "projects.create",
  listProjects: "projects.list",
  getProject: "projects.get",
  updateProject: "projects.update",
  deleteProject: "projects.delete",
  listProjectMembers: "projects.listMembers",
  addProjectMember: "projects.addMember",
  removeProjectMember: "projects.removeMember",
  getProjectBudget: "budgets.getProject",
  putProjectBudget: "budgets.setProject",
  deleteProjectBudget: "budgets.deleteProject",
  getAccountBudget: "budgets.get",
  putAccountBudget: "budgets.set",
  deleteAccountBudget: "budgets.delete",
  createKey: "keys.create",
  listKeys: "keys.list",
  getCurrentKey: "keys.getCurrent",
  getKey: "keys.get",
  updateKey: "keys.update",
  revokeKey: "keys.revoke",
  rotateKey: "keys.rotate",
  listProviderKeys: "providerKeys.list",
  putProviderKey: "providerKeys.set",
  deleteProviderKey: "providerKeys.delete",
  verifyProviderKey: "providerKeys.verify",
  putNamedProviderKey: "providerKeys.setKey",
  updateNamedProviderKey: "providerKeys.updateKey",
  deleteNamedProviderKey: "providerKeys.deleteKey",
  verifyNamedProviderKey: "providerKeys.verifyKey",
  reorderProviderKeys: "providerKeys.reorder",
  listAuditLogs: "auditLogs.list",
  getUsage: "usage.get",
  listUsageRequests: "usage.listRequests",
  getGeneration: "usage.getGeneration",
  getPricing: "usage.getPricing",
  getRetention: "usage.getRetention",
  listMembers: "members.list",
  updateMember: "members.update",
  removeMember: "members.remove",
  listInvites: "invites.list",
  createInvite: "invites.create",
  revokeInvite: "invites.revoke",
  acceptInvite: "invites.accept",
  getInviteLink: "invites.getLink",
  resendInvite: "invites.resend",
  getMe: "me.get",
  getMyPreferences: "me.getPreferences",
  putMyPreferences: "me.setPreferences",
  createAccessRequest: "accessRequests.create",
};

function specOperations(): string[] {
  const spec = readFileSync(new URL("../../openapi.yaml", import.meta.url), "utf8");
  return [...spec.matchAll(/^\s+operationId:\s*([A-Za-z]+)\s*$/gm)].map((m) => m[1]!);
}

describe("coverage", () => {
  it("wraps every operation in openapi.yaml", () => {
    const ops = specOperations();
    assert.ok(ops.length > 50, `only ${ops.length} operations found`);
    const unwrapped = ops.filter((op) => !(op in METHOD_FOR));
    assert.deepEqual(unwrapped, []);
  });

  it("names no operation the spec does not have", () => {
    const ops = new Set(specOperations());
    assert.deepEqual(Object.keys(METHOD_FOR).filter((op) => !ops.has(op)), []);
  });

  it("each named method exists on the client", () => {
    const c = client(async () => reply(200, {})) as unknown as Record<string, Record<string, unknown>>;
    for (const [op, path] of Object.entries(METHOD_FOR)) {
      const [group, method] = path.split(".") as [string, string];
      assert.equal(typeof c[group]?.[method], "function", `${op}: ${path} is not a method`);
    }
  });
});
