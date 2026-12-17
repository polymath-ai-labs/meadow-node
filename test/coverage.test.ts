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
  createMachine: "machines.create",
  listMachines: "machines.list",
  routeMachine: "machines.previewRoute",
  getMachine: "machines.get",
  getMachineStatus: "machines.status",
  updateMachine: "machines.update",
  deleteMachine: "machines.delete",
  execInMachine: "machines.exec",
  getExec: "machines.getExec",
  killExec: "machines.killExec",
  writeExecStdin: "machines.writeStdin",
  getPort: "machines.getPortAccess",
  createSshAccess: "machines.createSSHAccess",
  uploadFile: "machines.uploadFile",
  downloadFile: "machines.downloadFile",
  pauseMachine: "machines.pause",
  resumeMachine: "machines.resume",
  createSnapshot: "machines.snapshot",
  getDesktopScreen: "machines.getDesktopScreen",
  getDesktopStream: "machines.getDesktopStream",
  sendDesktopInput: "machines.sendDesktopInput",
  runDesktopActions: "machines.desktopActions",
  attachMachineAgentSignIn: "machines.attachAgentSignIn",
  forkMachine: "machines.fork",
  recoverMachine: "machines.recover",
  getMachineLogs: "machines.logs",
  getMachineMetrics: "machines.metrics",
  reloadMachineVolumes: "machines.reloadVolumes",
  publishPort: "machines.publishPort",
  unpublishPort: "machines.unpublishPort",
  revokeSshAccess: "machines.revokeSSHAccess",
  listFiles: "machines.listFiles",
  statFile: "machines.statFile",
  deleteFile: "machines.deleteFile",
  moveFile: "machines.moveFile",
  makeDirectory: "machines.makeDirectory",
  runMachineCode: "machines.runCode",
  createMachineNetwork: "networks.create",
  listMachineNetworks: "networks.list",
  getMachineNetwork: "networks.get",
  deleteMachineNetwork: "networks.delete",
  listEgressSecrets: "egressSecrets.list",
  putEgressSecret: "egressSecrets.set",
  deleteEgressSecret: "egressSecrets.delete",
  listMachineSecrets: "machineSecrets.list",
  putMachineSecret: "machineSecrets.set",
  deleteMachineSecret: "machineSecrets.delete",
  attachMachineSecret: "machineSecrets.attach",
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
  getProjectAlertPreferences: "projects.getAlertPreferences",
  putProjectAlertPreferences: "projects.setAlertPreferences",
  getProjectBudget: "budgets.getProject",
  putProjectBudget: "budgets.setProject",
  deleteProjectBudget: "budgets.deleteProject",
  patchProjectBudgetNotificationChannel: "budgets.updateProjectNotificationChannel",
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

/**
 * Operations in openapi.yaml this SDK does not wrap yet. Their types are in
 * `components` and `operations`. A new operation in the spec must go in
 * METHOD_FOR or here, so none is skipped by accident.
 */
const NOT_WRAPPED: ReadonlySet<string> = new Set([
  // Machine inbox and bus channels.
  "ackMachineInboxMessage",
  "createBusChannel",
  "listBusChannelMessages",
  "listBusChannels",
  "listMachineInboxMessages",
  "postBusChannelMessage",
  "sendMachineInboxMessage",
  // Agent sign-ins and project logins.
  "cancelProjectAgentLogin",
  "copyAgentCredentials",
  "detachMachineAgentSignIn",
  "getProjectAgentLogin",
  "rotateMachineAgentSignIn",
  "startProjectAgentLogin",
  "submitProjectAgentLoginCode",
  "verifyAgentCredential",
  // Machine sidecars.
  "downloadMachineSidecarFile",
  "execInMachineSidecar",
  "getMachineSidecar",
  "listMachineSidecars",
  "startMachineSidecar",
  "terminateMachineSidecar",
  "uploadMachineSidecarFile",
  // Desktop recordings, windows, display info and accessibility calls.
  "deleteDesktopRecording",
  "downloadDesktopRecording",
  "getDesktopInfo",
  "listDesktopRecordings",
  "listDesktopWindows",
  "startDesktopRecording",
  "stopDesktopRecording",
  "getDesktopA11yTree",
  "findDesktopA11yNodes",
  "runDesktopA11yAction",
  // Code interpreter contexts.
  "deleteMachineCodeContext",
  "listMachineCodeContexts",
  "restartMachineCodeContext",
  // File search, bulk, link, permission, copy and watch calls.
  "bulkReadFiles",
  "bulkWriteFiles",
  "chmodFile",
  "copyFile",
  "createSymlink",
  "findInFiles",
  "replaceInFiles",
  "revokeFileLinks",
  "searchFileContents",
  "searchFiles",
  "setFilePermissions",
  "signFileLink",
  "watchFiles",
  // Exec attach and exec ports.
  "attachExec",
  "listExecPorts",
  // Snapshot mounts, volume forks and image build logs.
  "forkVolume",
  "getImageBuildLogs",
  "mountMachineSnapshot",
  "unmountMachineSnapshot",
  // MCP tokens and secrets.
  "createMCPToken",
  "deleteMCPSecret",
  "listMCPSecrets",
  "putMCPSecret",
  // Provider templates, account facts and ZDR attestations.
  "assignProviderTemplateTags",
  "cleanupProviderTemplates",
  "deleteProviderKeyZDR",
  "deleteProviderTemplateTags",
  "getProviderAccountFacts",
  "listProviderTemplateTags",
  "listProviderTemplates",
  "putProviderKeyZDR",
  // StarSling provider tools.
  "deleteStarSlingDisk",
  "diagnoseStarSlingFailure",
  "exchangeStarSlingDeviceCode",
  "getStarSlingBill",
  "getStarSlingInfo",
  "getStarSlingJob",
  "getStarSlingLogs",
  "getStarSlingMe",
  "getStarSlingRun",
  "getStarSlingSkillPin",
  "getStarSlingTime",
  "getStarSlingTop",
  "getStarSlingUsage",
  "getStarSlingWhoami",
  "listStarSlingBillHistory",
  "listStarSlingDiskPresets",
  "listStarSlingDisks",
  "listStarSlingJobs",
  "listStarSlingLabels",
  "listStarSlingOrgs",
  "listStarSlingRuns",
  "listStarSlingUnclaimedInstallations",
  "requestStarSlingDeviceCode",
  "resolveStarSlingTarget",
  // Provider webhooks and OAuth redirects, which a provider or a browser calls, not a client.
  "createE2BWebhook",
  "deleteE2BWebhook",
  "finishBoatOAuth",
  "listE2BWebhooks",
  "receiveBoatWebhook",
  "receiveE2BWebhook",
  "startBoatOAuth",
  // Machine connections, environments, agent conversations and private agent logins.
  "addMachineEnvironmentRepo",
  "cancelMachineAgentLogin",
  "createMachineConnection",
  "createMachineEnvironment",
  "deleteMachineConnection",
  "deleteMachineEnvironment",
  "deleteMachineEnvironmentRepo",
  "getMachineAgentLogin",
  "getMachineEnvironment",
  "interruptMachineAgent",
  "listMachineConversations",
  "listMachineEnvironments",
  "promptMachineAgent",
  "startMachineAgentLogin",
  "steerMachineAgent",
  "streamMachineEvents",
  "submitMachineAgentLoginCode",
  "updateMachineEnvironment",
  // CI installations, jobs, caches, conformance and webhooks.
  "consumeCIOAuthNonce",
  "createCIInstallation",
  "deleteCIInstallation",
  "listCIInstallations",
  "listCIJobs",
  "purgeCICaches",
  "receiveGitHubCIWebhook",
  "runCIConformance",
  "updateCIInstallation",
  // BYOC pairings, nodes and node agent protocol.
  "approveBYOCPairing",
  "byocAgentComplete",
  "byocAgentHeartbeat",
  "byocAgentPoll",
  "byocAgentPrepareAck",
  "byocAgentStartAck",
  "cancelBYOCPairing",
  "createBYOCPairing",
  "listBYOCNodes",
  "pollBYOCPairing",
  "revokeBYOCNode",
  // Dashboard calls: self-serve workspaces, playground keys, sign-out and dashboard machine actions.
  "createMyWorkspace",
  "createPlaygroundKey",
  "dashboardExtendMachine",
  "dashboardPauseMachine",
  "dashboardResumeMachine",
  "dashboardRouteMachine",
  "dashboardRunMachine",
  "signOut",
  // Health checks and the spec itself.
  "getHealth",
  "getOpenAPISpec",
  "getReady",
]);

function specOperations(): string[] {
  const spec = readFileSync(new URL("../../openapi.yaml", import.meta.url), "utf8");
  return [...spec.matchAll(/^\s+operationId:\s*([A-Za-z0-9]+)\s*$/gm)].map((m) => m[1]!);
}

describe("coverage", () => {
  it("wraps every operation in openapi.yaml", () => {
    const ops = specOperations();
    assert.ok(ops.length > 50, `only ${ops.length} operations found`);
    const unwrapped = ops.filter((op) => !(op in METHOD_FOR) && !NOT_WRAPPED.has(op));
    assert.deepEqual(unwrapped, []);
  });

  it("lists no operation as not wrapped that it wraps or the spec does not have", () => {
    const ops = new Set(specOperations());
    assert.deepEqual([...NOT_WRAPPED].filter((op) => op in METHOD_FOR || !ops.has(op)), []);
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
