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
  getPort: "sandboxes.ports.get",
  publishPort: "sandboxes.ports.publish",
  unpublishPort: "sandboxes.ports.unpublish",
  listExecPorts: "sandboxes.ports.listForExec",
  createSshAccess: "sandboxes.createSSHAccess",
  uploadFile: "sandboxes.files.write",
  downloadFile: "sandboxes.files.read",
  deleteFile: "sandboxes.files.delete",
  listFiles: "sandboxes.files.list",
  statFile: "sandboxes.files.stat",
  moveFile: "sandboxes.files.move",
  makeDirectory: "sandboxes.files.mkdir",
  chmodFile: "sandboxes.files.chmod",
  setFilePermissions: "sandboxes.files.setPermissions",
  createSymlink: "sandboxes.files.symlink",
  copyFile: "sandboxes.files.copy",
  searchFileContents: "sandboxes.files.searchContents",
  searchFiles: "sandboxes.files.search",
  findInFiles: "sandboxes.files.find",
  replaceInFiles: "sandboxes.files.replace",
  bulkWriteFiles: "sandboxes.files.writeMany",
  bulkReadFiles: "sandboxes.files.readMany",
  signFileLink: "sandboxes.files.signLink",
  revokeFileLinks: "sandboxes.files.revokeLinks",
  watchFiles: "sandboxes.files.watch",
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
  listModels: "models.list",
  getModel: "models.get",
  listGeminiModels: "models.listGemini",
  getGeminiModel: "models.getGemini",
  attachExec: "sandboxes.attachExec",
  revokeSshAccess: "sandboxes.revokeSSHAccess",
  recoverSandbox: "sandboxes.recover",
  forkSandbox: "sandboxes.fork",
  getSandboxMetrics: "sandboxes.getMetrics",
  getSandboxLogs: "sandboxes.getLogs",
  reloadSandboxVolumes: "sandboxes.reloadVolumes",
  mountSandboxSnapshot: "sandboxes.mountSnapshot",
  unmountSandboxSnapshot: "sandboxes.unmountSnapshot",
  createMCPToken: "sandboxes.createMCPToken",
  runSandboxCode: "sandboxes.runCode",
  listSandboxCodeContexts: "sandboxes.listCodeContexts",
  deleteSandboxCodeContext: "sandboxes.deleteCodeContext",
  restartSandboxCodeContext: "sandboxes.restartCodeContext",
  getDesktopInfo: "sandboxes.getDesktopInfo",
  listDesktopWindows: "sandboxes.listDesktopWindows",
  getDesktopA11yTree: "sandboxes.getDesktopA11yTree",
  findDesktopA11yNodes: "sandboxes.findDesktopA11yNodes",
  runDesktopA11yAction: "sandboxes.runDesktopA11yAction",
  listDesktopRecordings: "sandboxes.listDesktopRecordings",
  startDesktopRecording: "sandboxes.startDesktopRecording",
  stopDesktopRecording: "sandboxes.stopDesktopRecording",
  deleteDesktopRecording: "sandboxes.deleteDesktopRecording",
  downloadDesktopRecording: "sandboxes.downloadDesktopRecording",
  listSandboxSidecars: "sandboxes.sidecars.list",
  startSandboxSidecar: "sandboxes.sidecars.start",
  getSandboxSidecar: "sandboxes.sidecars.get",
  terminateSandboxSidecar: "sandboxes.sidecars.terminate",
  execInSandboxSidecar: "sandboxes.sidecars.exec",
  downloadSandboxSidecarFile: "sandboxes.sidecars.readFile",
  uploadSandboxSidecarFile: "sandboxes.sidecars.writeFile",
  forkVolume: "volumes.fork",
  getProviderAccountFacts: "providers.getAccount",
  listProviderTemplates: "providers.listTemplates",
  cleanupProviderTemplates: "providers.cleanupTemplates",
  listProviderTemplateTags: "providers.listTemplateTags",
  assignProviderTemplateTags: "providers.assignTemplateTags",
  deleteProviderTemplateTags: "providers.deleteTemplateTags",
  getImageBuildLogs: "images.getBuildLogs",
  createSandboxNetwork: "networks.create",
  listSandboxNetworks: "networks.list",
  getSandboxNetwork: "networks.get",
  deleteSandboxNetwork: "networks.delete",
  listEgressSecrets: "egressSecrets.list",
  putEgressSecret: "egressSecrets.set",
  deleteEgressSecret: "egressSecrets.delete",
  listMCPSecrets: "mcpSecrets.list",
  putMCPSecret: "mcpSecrets.set",
  deleteMCPSecret: "mcpSecrets.delete",
  listE2BWebhooks: "providerWebhooks.listE2B",
  createE2BWebhook: "providerWebhooks.createE2B",
  deleteE2BWebhook: "providerWebhooks.deleteE2B",
  putProviderKeyZDR: "providerKeys.setZDR",
  deleteProviderKeyZDR: "providerKeys.deleteZDR",
};

/**
 * Every operation in openapi.yaml that no SDK method sends yet. The test
 * fails when this list and the gaps differ, both ways: wrapping an
 * operation means taking it off this list, and a new spec operation must
 * be wrapped or named here.
 */
const NOT_WRAPPED: readonly string[] = [
  // The provider calls this address with its own events; a client never does.
  "receiveE2BWebhook",
  // A browser sign-in flow: a person opens the start link, and the provider redirects to the callback.
  "startBoatOAuth",
  "finishBoatOAuth",
  // Dashboard session only, for the hosted playground's ephemeral one-call keys; an API key gets 403.
  "createPlaygroundKey",
  // Service probes and the spec itself, for load balancers and tooling.
  "getHealth",
  "getReady",
  "getOpenAPISpec",
];

function specOperations(): string[] {
  const spec = readFileSync(new URL("../../openapi.yaml", import.meta.url), "utf8");
  return [...spec.matchAll(/^\s+operationId:\s*([A-Za-z0-9]+)\s*$/gm)].map((m) => m[1]!);
}

describe("coverage", () => {
  it("names every operation in openapi.yaml that has no SDK method", () => {
    const ops = specOperations();
    assert.ok(ops.length > 50, `only ${ops.length} operations found`);
    const unwrapped = ops.filter((op) => !(op in METHOD_FOR)).sort();
    assert.deepEqual(unwrapped, [...NOT_WRAPPED].sort(), "an operation has no SDK method: wrap it, or add it to NOT_WRAPPED");
  });

  it("names no operation the spec does not have, and none twice", () => {
    const ops = new Set(specOperations());
    assert.deepEqual(Object.keys(METHOD_FOR).filter((op) => !ops.has(op)), []);
    assert.deepEqual(NOT_WRAPPED.filter((op) => !ops.has(op)), []);
    assert.deepEqual(NOT_WRAPPED.filter((op) => op in METHOD_FOR), []);
  });

  it("each named method exists on the client", () => {
    const c = client(async () => reply(200, {})) as unknown as Record<string, unknown>;
    for (const [op, path] of Object.entries(METHOD_FOR)) {
      let target: unknown = c;
      for (const part of path.split(".")) target = (target as Record<string, unknown> | undefined)?.[part];
      assert.equal(typeof target, "function", `${op}: ${path} is not a method`);
    }
  });
});
