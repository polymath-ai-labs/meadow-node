import type { components, operations } from "./generated/schema.js";

type Schemas = components["schemas"];
type Query<O extends keyof operations> = NonNullable<operations[O]["parameters"]["query"]>;

export type { components, operations, paths } from "./generated/schema.js";

export type SandboxData = Schemas["Sandbox"];
export type SandboxStatus = Schemas["SandboxStatus"];
export type SandboxCreate = Schemas["SandboxCreate"];
export type SandboxUpdate = Schemas["SandboxUpdate"];
export type NetworkRules = Schemas["NetworkRules"];
export type Resources = Schemas["Resources"];
export type SandboxRouting = Schemas["SandboxRouting"];
export type SandboxCost = Schemas["SandboxCost"];
export type ExecRequest = Schemas["ExecRequest"];
export type ExecResult = Schemas["ExecResult"];
export type Exec = Schemas["Exec"];
export type PortAccess = Schemas["PortAccess"];
export type SshAccess = Schemas["SshAccess"];
export type Image = Schemas["Image"];
export type ImageCreate = Schemas["ImageCreate"];
export type BuildContext = Schemas["BuildContext"];
export type Project = Schemas["Project"];
export type ProjectWrite = Schemas["ProjectWrite"];
/**
 * `projects.create`: the project fields, `name` required. The generated
 * `ProjectCreate` adds `name` to `required` with no property of its own, and
 * openapi-typescript renders that as a type no object fits.
 */
export type ProjectCreate = ProjectWrite & { name: string };
export type ProjectUpdate = Schemas["ProjectUpdate"];
export type Key = Schemas["Key"];
export type KeyCreate = Schemas["KeyCreate"];
export type KeyUpdate = Schemas["KeyUpdate"];
export type ProviderKey = Schemas["ProviderKey"];
export type ProviderKeyWrite = Schemas["ProviderKeyWrite"];
export type ProviderSlug = Schemas["ProviderSlug"];
export type UsageReport = Schemas["UsageReport"];
export type UsageRequest = Schemas["UsageRequest"];
export type SandboxEvent = Schemas["SandboxEvent"];
export type Budget = Schemas["Budget"];
export type BudgetWrite = Schemas["BudgetWrite"];
export type BudgetEvent = Schemas["BudgetEvent"];
export type AuditLog = Schemas["AuditLog"];
export type KeyRotate = Schemas["KeyRotate"];
export type SandboxRoute = Schemas["SandboxRoute"];
export type PricingTable = Schemas["PricingTable"];
export type Retention = Schemas["Retention"];
export type ProjectMember = Schemas["ProjectMember"];
export type Role = Schemas["Role"];
export type Member = Schemas["Member"];
export type MemberUpdate = Schemas["MemberUpdate"];
export type Invite = Schemas["Invite"];
export type InviteCreate = Schemas["InviteCreate"];
export type InviteLink = Schemas["InviteLink"];
export type OpenInvite = Schemas["OpenInvite"];
/** `me.get()`: the signed-in person. Named like `SandboxData`, since `Me` is the resource class. */
export type MeData = Schemas["Me"];
export type Membership = Schemas["Membership"];
export type UserPreferences = Schemas["UserPreferences"];
export type UserPreferencesWrite = Schemas["UserPreferencesWrite"];
export type AccessRequestCreate = Schemas["AccessRequestCreate"];
export type AccessRequestReceived = Schemas["AccessRequestReceived"];
/** `keys.create`: the key with its `secret`, shown once. */
export type CreatedKey = operations["createKey"]["responses"][201]["content"]["application/json"];
/** `keys.rotate`: the key with its new `secret`, shown once. */
export type RotatedKey = operations["rotateKey"]["responses"][200]["content"]["application/json"];

export type SandboxListParams = Query<"listSandboxes">;
export type ImageListParams = Query<"listImages">;
export type KeyListParams = Query<"listKeys">;
export type UsageParams = Query<"getUsage">;
export type UsageRequestListParams = Query<"listUsageRequests">;
export type ExecGetParams = Query<"getExec">;
export type AuditLogListParams = Query<"listAuditLogs">;

/** `POST /v1/sandboxes`: the body, plus `wait` and `wait_timeout_seconds`. */
export type SandboxCreateParams = SandboxCreate & Query<"createSandbox">;
/** `POST /v1/images`: the body, plus `wait` and `wait_timeout_seconds`. */
export type ImageCreateParams = ImageCreate & Query<"createImage">;

/** A command: a string runs through `sh -c`, an array runs as given. */
export type Command = ExecRequest["command"];
/** Everything of an exec request but the command and the mode. */
export type ExecOptions = Omit<ExecRequest, "command" | "stream" | "background">;

/** What a streamed command yields. */
export type ExecEvent =
  | { event: "stdout"; data: string }
  | { event: "stderr"; data: string }
  | { event: "exit"; exit_code: number; timed_out: boolean };
