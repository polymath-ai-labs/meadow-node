/**
 * Names for the request and response types of the API. Each one is a type
 * from the OpenAPI spec (`components["schemas"]`), so the fields keep the
 * API's names, such as `timeout_seconds` and `exit_code`.
 */
import type { components, operations } from "./generated/schema.js";

type Schemas = components["schemas"];
/** The query parameters of an operation. */
type Query<O extends keyof operations> = NonNullable<operations[O]["parameters"]["query"]>;

export type { components, operations, paths } from "./generated/schema.js";

/** A machine as the API returns it. `Machine` is this plus methods. */
export type MachineData = Schemas["Machine"];
/**
 * Where a machine is in its life: `queued`, `creating`, `running`, `paused`,
 * `terminating`, `terminated` or `failed`. The API can add a status, so code
 * that branches on it should handle one it does not know.
 */
export type MachineStatus = Schemas["MachineStatus"];
/** Minimal stored status snapshot returned by `machines.status` (`GET /v1/machines/{machine_id}/status`). */
export type MachineStatusSnapshot = Schemas["MachineStatusSnapshot"];
/** Advisory memory and disk pressure summary on `MachineMetrics.resource_pressure`. */
export type MachineResourcePressure = Schemas["MachineResourcePressure"];
/** Machine-bound model API key configuration for `MachineCreate.model_access`. */
export type MachineModelAccess = Schemas["MachineModelAccess"];
/** GPU details on a route preview candidate. */
export type MachineRouteGPU = Schemas["MachineRouteGPU"];
/** The body of `machines.create` and `machines.previewRoute`. `count` belongs to `machines.createBatch`. */
export type MachineCreate = Omit<Schemas["MachineCreate"], "count">;
/** The body of `machines.createBatch`: the body of `create` plus `count`, from 1 to 20. */
export type MachineBatchCreate = MachineCreate & { count: number };
/** The answer to a create with `count` above 1: one entry per copy, each with its `machine` or its `error`. */
export type MachineBatch = Schemas["MachineBatch"];
/** One copy of a batch create: its `index`, and its `machine` or the `error` that stopped it. */
export type MachineBatchItem = Schemas["MachineBatchItem"];
/** The body of `machines.snapshot`: `memory`, `end_machine`, `name` and `ttl_seconds`. */
export type SnapshotCreate = Schemas["SnapshotCreate"];
/** A saved copy of a machine's files, and on Modal or E2B also its memory. */
export type Snapshot = Schemas["Snapshot"];
/** Named storage that outlives a machine. */
export type Volume = Schemas["Volume"];
/** The body of `volumes.create`: its `name`. */
export type VolumeCreate = Schemas["VolumeCreate"];
/** A volume to mount on a machine create: its `id`, the `path` and `read_only`. */
export type VolumeMount = Schemas["VolumeMount"];
/** The page size and cursor of `volumes.list`. */
export type VolumeListParams = Query<"listVolumes">;
/** The filters of `snapshots.list`. */
export type SnapshotListParams = Query<"listSnapshots">;
/** A short-lived link to watch, and unless `view_only` use, a machine's desktop live. `url`, `websocket_url` and `ticket` are bearer credentials and do not print. */
export type DesktopStream = Schemas["DesktopStream"];
/** The options of `machines.getDesktopStream`: `ttl_seconds` (60 to 14400, default 900) and `view_only`. */
export type DesktopStreamParams = Query<"getDesktopStream">;
/** The data a machine sent and received, and its egress cap when one was reached. */
export type MachineNetworkUsage = Schemas["MachineNetworkUsage"];
/** The egress cap a machine reached: `limit_gb`, `reached_at` and `action`. */
export type MachineEgressCap = Schemas["MachineEgressCap"];
/** The current paid window of an always-on machine. */
export type MachineAlwaysOnWindow = Schemas["MachineAlwaysOnWindow"];
/** A provider's egress list price: `status`, `usd_per_gib`, `free_allowance`, `source` and `checked_on`. */
export type ProviderEgressPrice = Schemas["ProviderEgressPrice"];
/** One input for a machine's desktop: a click, a drag, a scroll, text or a key press. */
export type DesktopInput = Schemas["DesktopInput"];
/** A machine provider and the ways it can run a machine. */
export type Provider = Schemas["Provider"];
/** One way a provider can run a machine: its isolation, operating systems, GPU types and capabilities. */
export type ProviderConfiguration = Schemas["ProviderConfiguration"];
/** A capability name and what it means. */
export type CapabilityInfo = Schemas["CapabilityInfo"];
/** `providers.list()`: every machine provider, and the meaning of each capability name. */
export type ProviderList = Schemas["ProviderList"];
/** An agent a machine can be signed in to: `codex`, `claude-code` or `antigravity`. */
export type Agent = Schemas["Agent"];
/** A stored agent sign-in, without the sign-in itself. */
export type AgentCredential = Schemas["AgentCredential"];
/** The body of `agentCredentials.put`: the sign-in, and the name to store it under. */
export type AgentCredentialPut = Schemas["AgentCredentialPut"] & {
  /** The sign-in's name, 1 to 64 of `a-z`, `0-9`, `_` and `-`. Left out, the call stores the sign-in named `default`. */
  name?: string;
};
/** The body of `agentCredentials.rename`: the new `name` and optional `expected_updated_at`. */
export type AgentCredentialPatch = Schemas["AgentCredentialPatch"];
/** Authentication mode for one coding agent harness in an agent profile. */
export type AgentAuthMode = Schemas["AgentAuthMode"];
/** Configuration for one coding agent harness inside an agent profile. */
export type AgentHarnessConfig = Schemas["AgentHarnessConfig"];
/** A personal multi-harness coding agent profile. */
export type AgentProfile = Schemas["AgentProfile"];
/** The body of `agentProfiles.create`. */
export type AgentProfileCreate = Schemas["AgentProfileCreate"];
/** The body of `agentProfiles.update`. */
export type AgentProfilePatch = Schemas["AgentProfilePatch"];
/** A model provider that supports personal API keys in `userAPIKeys`. */
export type PersonalAPIKeyProvider = Schemas["PersonalAPIKeyProvider"];
/** A stored personal model provider API key, without the secret. */
export type UserAPIKey = Schemas["UserAPIKey"];
/** The body of `userAPIKeys.set`: the credentials, optional guards, and optional key `name`. */
export type UserAPIKeyPut = Schemas["UserAPIKeyPut"] & {
  /** The key's name, 1 to 64 of `a-z`, `0-9`, `_` and `-`. Left out, the call acts on the key named `default`. */
  name?: string;
};
/** A user-level coding agent sign-in attempt, without stored credentials. */
export type UserAgentLogin = Schemas["ProjectAgentLogin"];
/** The body of `agentLogins.start`. */
export type UserAgentLoginStart = Schemas["StartProjectAgentLoginRequest"];
/** The body of `agentLogins.submitCode`. */
export type UserAgentLoginCodeSubmit = Schemas["SubmitProjectAgentLoginCodeRequest"];
/** One project-scoped bus channel. */
export type BusChannel = Schemas["BusChannel"];
/** The body of `busChannels.create`. */
export type BusChannelCreate = Schemas["CreateBusChannelRequest"];
/** The query parameters of `busChannels.list`. */
export type BusChannelListParams = Query<"listBusChannels">;
/** One message posted to a project-scoped bus channel. */
export type BusMessage = Schemas["BusMessage"];
/** The body of `busChannels.postMessage`. */
export type BusChannelMessageCreate = Schemas["PostBusChannelMessageRequest"];
/** The query parameters of `busChannels.listMessages`. */
export type BusChannelMessageListParams = Query<"listBusChannelMessages">;
/** A Modal environment a Modal token can see, from `providerKeys.listModalEnvironments`. */
export type ModalEnvironment = Schemas["ModalEnvironment"];
/** The body of `providerKeys.listModalEnvironments`: a Modal token. */
export type ModalEnvironmentsRequest = Schemas["ModalEnvironmentsRequest"];
/** One image that already exists at a provider, for `images.register`. */
export type ImageRegistration = Schemas["ImageRegistration"];
/** The body of `machines.update`: send one of `network`, `timeout_seconds`, `idle_timeout_seconds`, `labels`, `env`, `resources` or `provider_secrets`. */
export type MachineUpdate = Schemas["MachineUpdate"];
/** What a machine may reach on the network. */
export type NetworkRules = Schemas["NetworkRules"];
/** A machine's CPU, memory, disk and GPU. */
export type Resources = Schemas["Resources"];
/** How a machine create picks its provider: `order`, `only`, `ignore`, `options` and more. */
export type MachineRouting = Schemas["MachineRouting"];
/** What a machine has cost so far. */
export type MachineCost = Schemas["MachineCost"];
/** The body of a command run: the command and its options. */
export type ExecRequest = Schemas["ExecRequest"];
/** The result of a blocking command: `exit_code`, `stdout`, `stderr` and `timed_out`. */
export type ExecResult = Schemas["ExecResult"];
/** A background command: its `id`, `status` and the output read so far. */
export type Exec = Schemas["Exec"];
/** The public address of a machine port, from `machines.getPortAccess`. */
export type PortAccess = Schemas["PortAccess"];
/** SSH access to a machine, from `machines.createSSHAccess`. */
export type SSHAccess = Schemas["SshAccess"];
/** An image built from a Dockerfile. */
export type Image = Schemas["Image"];
/** The body of `images.create`. */
export type ImageCreate = Schemas["ImageCreate"];
/** An uploaded build directory, from `images.createBuildContext`. */
export type BuildContext = Schemas["BuildContext"];
/** A project. Its `webhook_secret` does not print. */
export type Project = Schemas["Project"];
/** The fields of a project that a create or an update can set. */
export type ProjectWrite = Schemas["ProjectWrite"];
/**
 * The body of `projects.create`: the project fields, `name` required. The
 * generated `ProjectCreate` adds `name` to `required` with no property of
 * its own, and openapi-typescript renders that as a type no object fits.
 */
export type ProjectCreate = ProjectWrite & { name: string };
/** The body of `projects.update`. */
export type ProjectUpdate = Schemas["ProjectUpdate"];
/** A project's resolved alert preferences catalog, channel masters, destinations, and delivery states. */
export type ProjectAlertPreferences = Schemas["ProjectAlertPreferences"];
/** The body of `projects.setAlertPreferences`. */
export type ProjectAlertPreferencesWrite = Schemas["ProjectAlertPreferencesWrite"];
/** Email and webhook channel master switches on a project's alert preferences. */
export type AlertChannels = Schemas["AlertChannels"];
/** Destination readiness summary on a project's alert preferences. */
export type AlertDestinations = Schemas["AlertDestinations"];
/** One resolved alert event row on a project's alert preferences. */
export type AlertEventPreference = Schemas["AlertEventPreference"];
/** One sparse per-event alert override in `ProjectAlertPreferencesWrite.overrides`. */
export type AlertOverride = Schemas["AlertOverride"];
/** Alert event type identifier. */
export type AlertEventType = Schemas["AlertEventType"];
/** Alert event category. */
export type AlertCategory = Schemas["AlertCategory"];
/** Alert event delivery stage. */
export type AlertStage = Schemas["AlertStage"];
/** Effective delivery state of one alert channel for one event. */
export type AlertDeliveryState = Schemas["AlertDeliveryState"];
/** An API key, without its secret. */
export type Key = Schemas["Key"];
/** The body of `keys.create`. */
export type KeyCreate = Schemas["KeyCreate"];
/** A permission scope an API key can hold: `models`, `machines`, `admin`, `egress_secrets`, `machine_secrets` or `workload_identity`. */
export type KeyScope = NonNullable<KeyCreate["scopes"]>[number];
/** The body of `keys.update`. */
export type KeyUpdate = Schemas["KeyUpdate"];
/** A stored provider credential, without the credential itself. */
export type ProviderKey = Schemas["ProviderKey"];
/**
 * `project_ids` of a provider key write: a list of one project id, or left
 * out. The spec's schema still allows `null`, which the API refuses with 400.
 */
type ProjectIDs<T> = Omit<T, "project_ids"> & {
  /**
   * @deprecated Send `project_id` instead. The older form of `project_id`: a
   * list of one project. A list of more than one is a 400.
   */
  project_ids?: string[];
};
/** The body of `providerKeys.set`. */
export type ProviderKeyWrite = ProjectIDs<Schemas["ProviderKeyWrite"]>;
/** The body of `providerKeys.setKey`: the credential and the key's settings. */
export type NamedProviderKeyWrite = ProjectIDs<Schemas["NamedProviderKeyWrite"]>;
/** The body of `providerKeys.updateKey`: a new name, `disabled`, `allowed_models` or `position`. */
export type ProviderKeyUpdate = ProjectIDs<Schemas["ProviderKeyUpdate"]>;
/** A provider's name, such as `"modal"` or `"anthropic"`. */
export type ProviderSlug = Schemas["ProviderSlug"];
/** The totals and time series from `usage.get`. */
export type UsageReport = Schemas["UsageReport"];
/** One model call, from `usage.listRequests`. */
export type UsageRequest = Schemas["UsageRequest"];
/** One model call in OpenRouter's generation shape. */
export type Generation = Schemas["Generation"];
/** How model calls pick a provider: order, fallbacks, `sort` and `max_price`. A project sets it in `routing.models`. */
export type ModelRouting = Schemas["ModelRouting"];
/** A webhook event about a machine, such as `machine.running` or `machine.failed`. */
export type MachineEvent = Schemas["MachineEvent"];
/** A spending limit and its spend in the current window. */
export type Budget = Schemas["Budget"];
/** The body of `budgets.set` and `budgets.setProject`. */
export type BudgetWrite = Schemas["BudgetWrite"];
/** The body of `budgets.updateProjectNotificationChannel`. */
export type BudgetNotificationChannelPatch = Schemas["BudgetNotificationChannelPatch"];
/** The webhook event sent when spend crosses a budget's alert threshold (`budget.threshold_crossed`). */
export type BudgetEvent = Schemas["BudgetEvent"];
/** One audit log entry. */
export type AuditLog = Schemas["AuditLog"];
/** The body of `keys.rotate`. */
export type KeyRotate = Schemas["KeyRotate"];
/** Where a machine create would go, from `machines.previewRoute`. */
export type MachineRoute = Schemas["MachineRoute"];
/** The list prices, from `usage.getPricing`. */
export type PricingTable = Schemas["PricingTable"];
/** How long records are kept, from `usage.getRetention`. */
export type Retention = Schemas["Retention"];
/** A person added to a project. */
export type ProjectMember = Schemas["ProjectMember"];
/** A person's role in the account: `owner`, `admin`, `member` or `viewer`. */
export type Role = Schemas["Role"];
/** A person in the account, with their role. */
export type Member = Schemas["Member"];
/** The body of `members.update`. */
export type MemberUpdate = Schemas["MemberUpdate"];
/** An invite to the account. */
export type Invite = Schemas["Invite"];
/** The body of `invites.create`. */
export type InviteCreate = Schemas["InviteCreate"];
/** An open invite as its link shows it, from `invites.getLink`. */
export type InviteLink = Schemas["InviteLink"];
/** An invite the signed-in person can accept, listed by `me.get`. */
export type OpenInvite = Schemas["OpenInvite"];
/** `me.get()`: the signed-in person. Named like `MachineData`, since `Me` is the resource class. */
export type CurrentUser = Schemas["Me"];
/** A person's membership of an account, with their role. */
export type Membership = Schemas["Membership"];
/** The signed-in person's saved dashboard layout. */
export type UserPreferences = Schemas["UserPreferences"];
/** The body of `me.setPreferences`. */
export type UserPreferencesWrite = Schemas["UserPreferencesWrite"];
/** The body of `accessRequests.create`. */
export type AccessRequestCreate = Schemas["AccessRequestCreate"];
/** The answer to `accessRequests.create`: `{ status: "received" }`. */
export type AccessRequestReceived = Schemas["AccessRequestReceived"];
/** `keys.create`: the key with its `secret`, shown once. */
export type CreatedKey = operations["createKey"]["responses"][201]["content"]["application/json"];
/** `keys.rotate`: the key with its new `secret`, shown once. */
export type RotatedKey = operations["rotateKey"]["responses"][200]["content"]["application/json"];

/** The body of `machines.attachAgentSignIn`: the `agent`, the stored `sign_in` name, and `replace`. */
export type AttachAgentSignIn = Schemas["AttachMachineAgentSignInRequest"];
/** One coding agent a machine create signs in, in `agents`: its `agent` and the stored `sign_in` name. */
export type MachineAgentSpec = Schemas["MachineAgentSpec"];
/** The body of `machines.fork`: `count` (1 to 20), `name`, `labels`, `volumes` and `resources`. */
export type MachineForkCreate = Schemas["MachineForkCreate"];
/** `POST /v1/machines/{machine_id}/fork`: the body, plus `wait` and `wait_timeout_seconds`. */
export type MachineForkParams = MachineForkCreate & Query<"forkMachine">;
/** One page of a machine's provider log. */
export type MachineLogPage = Schemas["MachineLogPage"];
/** One line of a machine's provider log. */
export type MachineLogEntry = Schemas["MachineLogEntry"];
/** The filters of `machines.logs`: `stream`, `level`, `search`, `direction`, `tail`, `limit` and `cursor`. */
export type MachineLogParams = Query<"getMachineLogs">;
/** A machine's CPU, memory and disk use, from `machines.metrics`. */
export type MachineMetrics = Schemas["MachineMetrics"];
/** The time range of `machines.metrics`: `start` and `end`. */
export type MachineMetricsParams = Query<"getMachineMetrics">;
/** The options of `machines.publishPort`: `ttl_seconds` and `cors_origins`. The SDK sends `public: true`. */
export type PortPublish = Omit<Schemas["PortPublishRequest"], "public">;
/** A file, directory or link in a machine, from `machines.statFile` and `machines.listFiles`. */
export type FileEntry = Schemas["FileEntry"];
/** The page size and cursor of `machines.listFiles`. */
export type FileListParams = Omit<Query<"listFiles">, "path">;
/** The options of `machines.deleteFile`: `recursive`. */
export type FileDeleteParams = Omit<Query<"deleteFile">, "path">;
/** The options of `machines.moveFile`: `overwrite`. */
export type FileMoveParams = Omit<Query<"moveFile">, "path" | "to">;
/** The body of `machines.runCode`: `language`, `code`, `context_id` or `new_context`, `cwd` and `timeout_seconds`. */
export type CodeRun = Omit<Schemas["CodeRunRequest"], "stream">;
/** The result of `machines.runCode`. `stdout` and `stderr` print as their length. */
export type CodeRunResult = Schemas["CodeRunResult"];
/** The body of `machines.desktopActions`: up to 20 `actions`, and the screenshot options. */
export type DesktopActions = Schemas["DesktopActionsRequest"];
/** The result of `machines.desktopActions`. `screenshot_base64` prints as its length. */
export type DesktopActionsResult = Schemas["DesktopActionsResult"];
/** A private network for machines on one provider, with its live members. */
export type MachineNetwork = Schemas["MachineNetwork"];
/** The body of `networks.create`. */
export type MachineNetworkCreate = Schemas["MachineNetworkCreate"];
/** A stored egress secret, without its value. */
export type EgressSecret = Schemas["EgressSecret"];
/** The body of `egressSecrets.set`: the `value`, its `header` or `json_field`, and the `hosts` it may go to. */
export type EgressSecretPut = Schemas["EgressSecretPut"];
/** A stored machine secret, without its value. */
export type MachineSecret = Schemas["MachineSecret"];
/** How a machine secret enters a machine: `env` (environment variable) or `file` (mode 0600 file under `$HOME`). */
export type MachineSecretKind = Schemas["MachineSecretKind"];
/** The body of `machineSecrets.set`: `value`, `kind`, `target` and `keys_may_use`. */
export type MachineSecretPut = Schemas["MachineSecretPut"];
/** The body of `machineSecrets.attach`: the `name` of the stored machine secret to write into a running machine. */
export type AttachMachineSecret = Schemas["AttachMachineSecretRequest"];

/** The filters of `machines.list`. */
export type MachineListParams = Query<"listMachines">;
/** The filters of `images.list`. */
export type ImageListParams = Query<"listImages">;
/** The filters of `keys.list`. */
export type KeyListParams = Query<"listKeys">;
/** The time range and filters of `usage.get`. */
export type UsageParams = Query<"getUsage">;
/** The filters of `usage.listRequests`. */
export type UsageRequestListParams = Query<"listUsageRequests">;
/** The offsets and the wait of `machines.getExec`. */
export type ExecGetParams = Query<"getExec">;
/** The filters of `auditLogs.list`. */
export type AuditLogListParams = Query<"listAuditLogs">;

/** `POST /v1/machines`: the body, plus `wait` and `wait_timeout_seconds`. */
export type MachineCreateParams = MachineCreate & Query<"createMachine">;
/** `POST /v1/machines` with `count`: the body, `count`, plus `wait` and `wait_timeout_seconds`. */
export type MachineBatchCreateParams = MachineBatchCreate & Query<"createMachine">;
/** `POST /v1/machines/{machine_id}/snapshot`: the body, plus `wait` and `wait_timeout_seconds`. */
export type SnapshotCreateParams = SnapshotCreate & Query<"createSnapshot">;
/** `POST /v1/images` with a Dockerfile: the body, plus `wait` and `wait_timeout_seconds`. */
export type ImageCreateParams = Omit<ImageCreate, "builds"> & Query<"createImage">;
/** `POST /v1/images` with `builds`: images that already exist at providers, and an optional `name`. */
export type ImageRegisterParams = Pick<ImageCreate, "name"> & { builds: ImageRegistration[] };

/** A command: a string runs through `sh -c`, an array runs as given. */
export type Command = ExecRequest["command"];
/** Everything of an exec request but the command and the mode. */
export type ExecOptions = Omit<ExecRequest, "command" | "stream" | "background">;

/**
 * What a streamed command yields: output chunks, then one `exit` event.
 * `data` is readable and prints as its length.
 */
export type ExecEvent =
  | { event: "stdout"; data: string }
  | { event: "stderr"; data: string }
  | { event: "exit"; exit_code: number; timed_out: boolean };
