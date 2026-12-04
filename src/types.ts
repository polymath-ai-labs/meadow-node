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

/** A sandbox as the API returns it. `Sandbox` is this plus methods. */
export type SandboxData = Schemas["Sandbox"];
/**
 * Where a sandbox is in its life: `creating`, `running`, `paused`,
 * `terminating`, `terminated` or `failed`. The API can add a status, so code
 * that branches on it should handle one it does not know.
 */
export type SandboxStatus = Schemas["SandboxStatus"];
/** The body of `sandboxes.create` and `sandboxes.previewRoute`. `count` belongs to `sandboxes.createBatch`. */
export type SandboxCreate = Omit<Schemas["SandboxCreate"], "count">;
/** The body of `sandboxes.createBatch`: the body of `create` plus `count`, from 1 to 20. */
export type SandboxBatchCreate = SandboxCreate & { count: number };
/** The answer to a create with `count` above 1: one entry per copy, each with its `sandbox` or its `error`. */
export type SandboxBatch = Schemas["SandboxBatch"];
/** One copy of a batch create: its `index`, and its `sandbox` or the `error` that stopped it. */
export type SandboxBatchItem = Schemas["SandboxBatchItem"];
/** The body of `sandboxes.snapshot`: `memory`, `end_sandbox`, `name` and `ttl_seconds`. */
export type SnapshotCreate = Schemas["SnapshotCreate"];
/** A saved copy of a sandbox's files, and on Modal or E2B also its memory. */
export type Snapshot = Schemas["Snapshot"];
/** Named storage that outlives a sandbox. */
export type Volume = Schemas["Volume"];
/** The body of `volumes.create`: its `name`. */
export type VolumeCreate = Schemas["VolumeCreate"];
/** A volume to mount on a sandbox create: its `id`, the `path` and `read_only`. */
export type VolumeMount = Schemas["VolumeMount"];
/** The page size and cursor of `volumes.list`. */
export type VolumeListParams = Query<"listVolumes">;
/** The filters of `snapshots.list`. */
export type SnapshotListParams = Query<"listSnapshots">;
/** A short-lived link to watch, and unless `view_only` use, a sandbox's desktop live. `url` and `websocket_url` are bearer credentials and do not print. */
export type DesktopStream = Schemas["DesktopStream"];
/** The options of `sandboxes.getDesktopStream`: `ttl_seconds` (60 to 14400, default 900) and `view_only`. */
export type DesktopStreamParams = Query<"getDesktopStream">;
/** The data a sandbox sent and received, and its egress cap when one was reached. */
export type SandboxNetworkUsage = Schemas["SandboxNetworkUsage"];
/** The egress cap a sandbox reached: `limit_gb`, `reached_at` and `action`. */
export type SandboxEgressCap = Schemas["SandboxEgressCap"];
/** The current paid window of an always-on sandbox. */
export type SandboxAlwaysOnWindow = Schemas["SandboxAlwaysOnWindow"];
/** A provider's egress list price: `status`, `usd_per_gib`, `free_allowance`, `source` and `checked_on`. */
export type ProviderEgressPrice = Schemas["ProviderEgressPrice"];
/** One input for a sandbox's desktop: a click, a drag, a scroll, text or a key press. */
export type DesktopInput = Schemas["DesktopInput"];
/** A sandbox provider and the ways it can run a sandbox. */
export type Provider = Schemas["Provider"];
/** One way a provider can run a sandbox: its isolation, operating systems, GPU types and capabilities. */
export type ProviderConfiguration = Schemas["ProviderConfiguration"];
/** A capability name and what it means. */
export type CapabilityInfo = Schemas["CapabilityInfo"];
/** `providers.list()`: every sandbox provider, and the meaning of each capability name. */
export type ProviderList = Schemas["ProviderList"];
/** An agent a sandbox can be signed in to: `codex` or `claude-code`. */
export type Agent = Schemas["Agent"];
/** A stored agent sign-in, without the sign-in itself. */
export type AgentCredential = Schemas["AgentCredential"];
/** The body of `agentCredentials.put`: the sign-in, and the name to store it under. */
export type AgentCredentialPut = Schemas["AgentCredentialPut"] & {
  /** The sign-in's name, 1 to 64 of `a-z`, `0-9`, `_` and `-`. Left out, the call stores the sign-in named `default`. */
  name?: string;
};
/** A Modal environment a Modal token can see, from `providerKeys.listModalEnvironments`. */
export type ModalEnvironment = Schemas["ModalEnvironment"];
/** The body of `providerKeys.listModalEnvironments`: a Modal token. */
export type ModalEnvironmentsRequest = Schemas["ModalEnvironmentsRequest"];
/** One image that already exists at a provider, for `images.register`. */
export type ImageRegistration = Schemas["ImageRegistration"];
/** The body of `sandboxes.update`: new network rules. */
export type SandboxUpdate = Schemas["SandboxUpdate"];
/** What a sandbox may reach on the network. */
export type NetworkRules = Schemas["NetworkRules"];
/** A sandbox's CPU, memory, disk and GPU. */
export type Resources = Schemas["Resources"];
/** How a sandbox create picks its provider: `order`, `only`, `ignore`, `options` and more. */
export type SandboxRouting = Schemas["SandboxRouting"];
/** What a sandbox has cost so far. */
export type SandboxCost = Schemas["SandboxCost"];
/** The body of a command run: the command and its options. */
export type ExecRequest = Schemas["ExecRequest"];
/** The result of a blocking command: `exit_code`, `stdout`, `stderr` and `timed_out`. */
export type ExecResult = Schemas["ExecResult"];
/** A background command: its `id`, `status` and the output read so far. */
export type Exec = Schemas["Exec"];
/** The public address of a sandbox port, from `sandboxes.getPortAccess`. */
export type PortAccess = Schemas["PortAccess"];
/** SSH access to a sandbox, from `sandboxes.createSSHAccess`. */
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
/** An API key, without its secret. */
export type Key = Schemas["Key"];
/** The body of `keys.create`. */
export type KeyCreate = Schemas["KeyCreate"];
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
/** A webhook event about a sandbox, such as `sandbox.running` or `sandbox.failed`. */
export type SandboxEvent = Schemas["SandboxEvent"];
/** A spending limit and its spend in the current window. */
export type Budget = Schemas["Budget"];
/** The body of `budgets.set` and `budgets.setProject`. */
export type BudgetWrite = Schemas["BudgetWrite"];
/** The webhook event sent when spend crosses a budget's alert threshold (`budget.threshold_crossed`). */
export type BudgetEvent = Schemas["BudgetEvent"];
/** One audit log entry. */
export type AuditLog = Schemas["AuditLog"];
/** The body of `keys.rotate`. */
export type KeyRotate = Schemas["KeyRotate"];
/** Where a sandbox create would go, from `sandboxes.previewRoute`. */
export type SandboxRoute = Schemas["SandboxRoute"];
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
/** `me.get()`: the signed-in person. Named like `SandboxData`, since `Me` is the resource class. */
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

/** The filters of `sandboxes.list`. */
export type SandboxListParams = Query<"listSandboxes">;
/** The filters of `images.list`. */
export type ImageListParams = Query<"listImages">;
/** The filters of `keys.list`. */
export type KeyListParams = Query<"listKeys">;
/** The time range and filters of `usage.get`. */
export type UsageParams = Query<"getUsage">;
/** The filters of `usage.listRequests`. */
export type UsageRequestListParams = Query<"listUsageRequests">;
/** The offsets and the wait of `sandboxes.getExec`. */
export type ExecGetParams = Query<"getExec">;
/** The filters of `auditLogs.list`. */
export type AuditLogListParams = Query<"listAuditLogs">;

/** `POST /v1/sandboxes`: the body, plus `wait` and `wait_timeout_seconds`. */
export type SandboxCreateParams = SandboxCreate & Query<"createSandbox">;
/** `POST /v1/sandboxes` with `count`: the body, `count`, plus `wait` and `wait_timeout_seconds`. */
export type SandboxBatchCreateParams = SandboxBatchCreate & Query<"createSandbox">;
/** `POST /v1/sandboxes/{sandbox_id}/snapshot`: the body, plus `wait` and `wait_timeout_seconds`. */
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
