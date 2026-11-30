import { type ClientOptions, Core } from "./core.js";
import { displayOrigin, installView } from "./display.js";
import { AccessRequests } from "./resources/access-requests.js";
import { AuditLogs } from "./resources/audit-logs.js";
import { Budgets } from "./resources/budgets.js";
import { Images } from "./resources/images.js";
import { Invites } from "./resources/invites.js";
import { Keys } from "./resources/keys.js";
import { Me } from "./resources/me.js";
import { Members } from "./resources/members.js";
import { Projects } from "./resources/projects.js";
import { ProviderKeys } from "./resources/provider-keys.js";
import { Sandboxes } from "./resources/sandboxes.js";
import { Usage } from "./resources/usage.js";

/**
 * The Meadow API client. It reads `MEADOW_API_KEY`, and `MEADOW_BASE_URL`
 * when set (default `https://api.usemeadow.ai`). Pass `sessionToken` in
 * place of a key to call as a signed-in person.
 *
 * Model calls go through the official OpenAI and Anthropic SDKs with
 * Meadow's base URL. This client covers the rest: sandboxes, images,
 * projects, keys, provider keys, usage, budgets, the audit log, and the
 * people, invites and access requests.
 */
export class Meadow {
  readonly sandboxes: Sandboxes;
  readonly images: Images;
  readonly projects: Projects;
  readonly keys: Keys;
  readonly providerKeys: ProviderKeys;
  readonly usage: Usage;
  readonly budgets: Budgets;
  readonly auditLogs: AuditLogs;
  readonly members: Members;
  readonly invites: Invites;
  readonly me: Me;
  readonly accessRequests: AccessRequests;
  readonly #core: Core;

  constructor(options: ClientOptions = {}) {
    this.#core = new Core(options);
    this.sandboxes = new Sandboxes(this.#core);
    this.images = new Images(this.#core);
    this.projects = new Projects(this.#core);
    this.keys = new Keys(this.#core);
    this.providerKeys = new ProviderKeys(this.#core);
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

  get baseURL(): string {
    return this.#core.baseURL;
  }

  get timeout(): number {
    return this.#core.timeout;
  }

  get maxRetries(): number {
    return this.#core.maxRetries;
  }
}
