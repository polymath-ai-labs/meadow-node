import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type { AgentProfile, AgentProfileCreate, AgentProfilePatch } from "../types.js";

/**
 * `/v1/agent-profiles`: personal multi-harness coding agent profiles owned by
 * the caller across every project they belong to in the account. Reach it as
 * `client.agentProfiles`.
 *
 * Calls need the `admin` scope (for human-created API keys) or a signed-in
 * account member, admin or owner. No `x-meadow-project` header is required.
 */
export class AgentProfiles {
  readonly #core: Core;

  /** The client builds this group. Use `client.agentProfiles`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists your personal agent profiles, default first and then by name, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<AgentProfile> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/agent-profiles", {
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Creates a personal multi-harness agent profile. Setting `is_default: true`
   * clears any previous default profile in the same transaction. Sent once on
   * a 5xx, a timeout or a lost connection.
   *
   * @param body - `name`, `harnesses` and optionally `is_default`.
   * @returns The created profile.
   * @throws {ConflictError} When you already have a profile with this name.
   *
   * @example
   * ```ts
   * const profile = await client.agentProfiles.create({
   *   name: "work",
   *   is_default: true,
   *   harnesses: { "claude-code": { auth_mode: "subscription", sign_in: "work" } },
   * });
   * console.log(profile.id, profile.name);
   * ```
   */
  async create(body: AgentProfileCreate, options: RequestOptions = {}): Promise<WithRequestID<AgentProfile>> {
    const { data } = await this.#core.api.POST("/v1/agent-profiles", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Reads one of your personal agent profiles by name.
   *
   * @param profile - The profile name.
   * @throws {NotFoundError} When no profile with this name belongs to you.
   */
  async get(profile: string, options: RequestOptions = {}): Promise<WithRequestID<AgentProfile>> {
    const { data } = await this.#core.api.GET("/v1/agent-profiles/{profile}", {
      params: { path: { profile: pathId(profile, "profile") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Updates `name`, `is_default` or `harnesses` on one of your personal agent
   * profiles. Safe to repeat unless renaming (`name`) or checking concurrency
   * with `expected_updated_at`, in which case it is sent once on a 5xx, a
   * timeout or a lost connection.
   *
   * @param profile - The profile's current name.
   * @param body - Fields to update, and optionally `expected_updated_at`.
   * @returns The updated profile.
   * @throws {NotFoundError} When no profile with this name belongs to you.
   * @throws {ConflictError} When the target name is taken or `expected_updated_at` does not match.
   */
  async update(profile: string, body: AgentProfilePatch, options: RequestOptions = {}): Promise<WithRequestID<AgentProfile>> {
    const safe = body.name === undefined && body.expected_updated_at === undefined;
    const { data } = await this.#core.api.PATCH("/v1/agent-profiles/{profile}", {
      params: { path: { profile: pathId(profile, "profile") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes one of your personal agent profiles by name. Safe to repeat.
   *
   * @param profile - The profile name.
   * @throws {NotFoundError} When no profile with this name belongs to you.
   */
  async delete(profile: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/agent-profiles/{profile}", {
      params: { path: { profile: pathId(profile, "profile") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
