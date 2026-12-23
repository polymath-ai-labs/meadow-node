import { type ClientOptions, Core } from "./core.js";
import { displayOrigin, installView } from "./display.js";
import { AccessRequests } from "./resources/access-requests.js";
import { AgentCredentials } from "./resources/agent-credentials.js";
import { AgentLogins } from "./resources/agent-logins.js";
import { AgentProfiles } from "./resources/agent-profiles.js";
import { AuditLogs } from "./resources/audit-logs.js";
import { Budgets } from "./resources/budgets.js";
import { BusChannels } from "./resources/bus-channels.js";
import { Images } from "./resources/images.js";
import { Invites } from "./resources/invites.js";
import { Keys } from "./resources/keys.js";
import { Me } from "./resources/me.js";
import { Members } from "./resources/members.js";
import { Projects } from "./resources/projects.js";
import { ProviderKeys } from "./resources/provider-keys.js";
import { Providers } from "./resources/providers.js";
import { EgressSecrets } from "./resources/egress-secrets.js";
import { MachineSecrets } from "./resources/machine-secrets.js";
import { Machines } from "./resources/machines.js";
import { Networks } from "./resources/networks.js";
import { Snapshots } from "./resources/snapshots.js";
import { UserAPIKeys } from "./resources/user-api-keys.js";
import { Volumes } from "./resources/volumes.js";
import { Usage } from "./resources/usage.js";

/**
 * The Meadow API client. Each property is one group of operations, such as
 * `client.machines` or `client.keys`.
 *
 * With no options it reads `MEADOW_API_KEY`, and `MEADOW_BASE_URL` when set
 * (default `https://api.usemeadow.ai`). Pass `sessionToken` in place of a key
 * to call as a signed-in person, which the `members`, `invites` and `me`
 * calls need.
 *
 * Model calls go through the official OpenAI and Anthropic SDKs with
 * Meadow's base URL. This client covers the rest: machines, snapshots,
 * volumes, networks, egress secrets, machine secrets, providers, images,
 * projects, keys, provider keys, agent sign-ins, usage, budgets, the audit
 * log, and the people, invites and access requests.
 *
 * `console.log(client)` and `JSON.stringify(client)` show the credential as
 * `[redacted]` and only the origin of the base URL.
 *
 * @example
 * ```ts
 * import Meadow from "meadow-node";
 *
 * const client = new Meadow(); // reads MEADOW_API_KEY
 * for await (const machine of client.machines.list({ status: "running" })) {
 *   console.log(machine.id);
 * }
 * ```
 */
export class Meadow {
  /** Machines: create, fork, pause, resume, snapshot and delete them, run commands and code, manage files and ports, read logs and metrics, and use the desktop. */
  readonly machines: Machines;
  /** Snapshots of machines: list, read, wait for and delete them. */
  readonly snapshots: Snapshots;
  /** Volumes: named storage that outlives a machine. */
  readonly volumes: Volumes;
  /** Private networks that machines of one project join at create. */
  readonly networks: Networks;
  /** Header values (or JSON body fields on Blaxel) a provider adds to a machine's outbound requests, so the machine never holds them. */
  readonly egressSecrets: EgressSecrets;
  /** Values a project stores once and Meadow writes into machines as environment variables or mode 0600 files under `$HOME`. */
  readonly machineSecrets: MachineSecrets;
  /** The machine providers, the ways each can run a machine, and the capability names. */
  readonly providers: Providers;
  /** Images built from a Dockerfile or registered from a provider, and their build contexts. */
  readonly images: Images;
  /** Projects and the people added to them. */
  readonly projects: Projects;
  /** API keys: mint, list, read, update, rotate and revoke them. */
  readonly keys: Keys;
  /** The provider credentials Meadow stores for each project. */
  readonly providerKeys: ProviderKeys;
  /** Project-scoped bus channels for sending messages across machines. */
  readonly busChannels: BusChannels;
  /** The Codex, Claude Code and Antigravity sign-ins stored for machines created with `agent`, `agents` or `profile`. */
  readonly agentCredentials: AgentCredentials;
  /** Personal multi-harness coding agent profiles owned by the caller. */
  readonly agentProfiles: AgentProfiles;
  /** Personal model provider API keys owned by the caller. */
  readonly userAPIKeys: UserAPIKeys;
  /** User-level coding agent sign-in flows without a running machine. Needs a session token. */
  readonly agentLogins: AgentLogins;
  /** Usage totals, per-call records, list prices and retention. */
  readonly usage: Usage;
  /** The spending limits of the account and of each project. */
  readonly budgets: Budgets;
  /** The audit log of changes made through the API. */
  readonly auditLogs: AuditLogs;
  /** The people in the account. Needs a session token. */
  readonly members: Members;
  /** Invites to the account. Needs a session token, except `getLink`. */
  readonly invites: Invites;
  /** The signed-in person and their preferences. Needs a session token. */
  readonly me: Me;
  /** The public form to ask for access. Needs no credential. */
  readonly accessRequests: AccessRequests;
  readonly #core: Core;

  /**
   * @param options - The credential, base URL, timeout, retries, size limits,
   *   `fetch` and default headers. All are optional.
   * @throws {MeadowError} When no credential is found, both `apiKey` and
   *   `sessionToken` are passed, the base URL breaks a rule (see
   *   `ClientOptions.baseURL`), or `defaultHeaders` sets `Authorization`.
   */
  constructor(options: ClientOptions = {}) {
    this.#core = new Core(options);
    this.machines = new Machines(this.#core);
    this.snapshots = new Snapshots(this.#core);
    this.volumes = new Volumes(this.#core);
    this.networks = new Networks(this.#core);
    this.egressSecrets = new EgressSecrets(this.#core);
    this.machineSecrets = new MachineSecrets(this.#core, this.machines);
    this.providers = new Providers(this.#core);
    this.images = new Images(this.#core);
    this.projects = new Projects(this.#core);
    this.keys = new Keys(this.#core);
    this.providerKeys = new ProviderKeys(this.#core);
    this.busChannels = new BusChannels(this.#core);
    this.agentCredentials = new AgentCredentials(this.#core);
    this.agentProfiles = new AgentProfiles(this.#core);
    this.userAPIKeys = new UserAPIKeys(this.#core);
    this.agentLogins = new AgentLogins(this.#core);
    this.usage = new Usage(this.#core);
    this.budgets = new Budgets(this.#core);
    this.auditLogs = new AuditLogs(this.#core);
    this.members = new Members(this.#core);
    this.invites = new Invites(this.#core);
    this.me = new Me(this.#core);
    this.accessRequests = new AccessRequests(this.#core);
    // What `console.log`, `util.inspect` and `JSON.stringify` show: never the
    // key or session token, and only the origin of the base URL, whose path
    // may hold a token.
    const credential = this.#core.session ? "sessionToken" : "apiKey";
    installView(
      this,
      () => ({ [credential]: "[redacted]", baseURL: displayOrigin(this.baseURL), timeout: this.timeout, maxRetries: this.maxRetries }),
      { json: true },
    );
  }

  /** The base URL every call goes to, without a trailing `/`. */
  get baseURL(): string {
    return this.#core.baseURL;
  }

  /** Milliseconds a call may take in total, unless the call sets its own `timeout`. */
  get timeout(): number {
    return this.#core.timeout;
  }

  /** Retries after the first send, unless the call sets its own `maxRetries`. */
  get maxRetries(): number {
    return this.#core.maxRetries;
  }
}
