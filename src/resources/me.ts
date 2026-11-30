import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import type { CurrentUser, UserPreferences, UserPreferencesWrite } from "../types.js";

/**
 * `/v1/me`: the signed-in person. Reach it as `client.me`.
 *
 * Every call needs a session token (`sessionToken`): an API key gets 403
 * `scope_missing`.
 */
export class Me {
  readonly #core: Core;

  /** The client builds this group. Use `client.me`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /** Reads the signed-in person, their memberships and the invites they can accept. */
  async get(options: RequestOptions = {}): Promise<WithRequestID<CurrentUser>> {
    const { data } = await this.#core.api.GET("/v1/me", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Reads the person's saved dashboard layout. */
  async getPreferences(options: RequestOptions = {}): Promise<WithRequestID<UserPreferences>> {
    const { data } = await this.#core.api.GET("/v1/me/preferences", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /**
   * Replaces the person's whole preferences document. Safe to repeat.
   *
   * @param body - The new document. Fields left out are cleared.
   * @returns The preferences as stored.
   */
  async setPreferences(body: UserPreferencesWrite, options: RequestOptions = {}): Promise<WithRequestID<UserPreferences>> {
    const { data } = await this.#core.api.PUT("/v1/me/preferences", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
