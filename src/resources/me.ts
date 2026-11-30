import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import type { MeData, UserPreferences, UserPreferencesWrite } from "../types.js";

/**
 * `/v1/me`: the signed-in person. Every call needs a session token
 * (`sessionToken`): an API key gets 403 `scope_missing`.
 */
export class Me {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** The signed-in person, their memberships and the invites they can accept. Needs a session token. */
  async get(options: RequestOptions = {}): Promise<WithRequestID<MeData>> {
    const { data } = await this.#core.api.GET("/v1/me", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** The person's saved dashboard layout. Needs a session token. */
  async getPreferences(options: RequestOptions = {}): Promise<WithRequestID<UserPreferences>> {
    const { data } = await this.#core.api.GET("/v1/me/preferences", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Replaces the person's whole preferences document. Needs a session token. */
  async putPreferences(body: UserPreferencesWrite, options: RequestOptions = {}): Promise<WithRequestID<UserPreferences>> {
    const { data } = await this.#core.api.PUT("/v1/me/preferences", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
