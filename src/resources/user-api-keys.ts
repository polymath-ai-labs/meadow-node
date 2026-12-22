import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { PersonalAPIKeyProvider, UserAPIKey, UserAPIKeyPut } from "../types.js";

/**
 * `/v1/user-api-keys`: personal model provider API keys owned strictly by the
 * caller across every project they belong to in the account. Reach it as
 * `client.userAPIKeys`.
 *
 * Calls need the `admin` scope (for human-created API keys) or a signed-in
 * account member, admin or owner. No `x-meadow-project` header is required.
 * No call returns a stored secret: `last4` identifies which key is saved.
 */
export class UserAPIKeys {
  readonly #core: Core;

  /** The client builds this group. Use `client.userAPIKeys`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists your stored personal model provider API keys, without secrets, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<UserAPIKey> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/user-api-keys", {
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return protect(data!);
    });
  }

  /**
   * Stores or replaces a personal model provider API key, encrypted. Left
   * without `name`, the call acts on the key named `default`. Safe to repeat
   * unless `create_only` or `expected_updated_at` is set, in which case it is
   * sent once on a 5xx, a timeout or a lost connection.
   *
   * @param provider - The model provider, such as `"anthropic"` or `"openai"`.
   * @param body - `credentials` (plain API key string or structured object for
   *   `vertex`, `bedrock` and `azure`), optional `name`, and optional
   *   `create_only` or `expected_updated_at`.
   * @returns The stored personal API key metadata, without the secret.
   * @throws {ConflictError} When `create_only` sees an existing key or `expected_updated_at` does not match.
   *
   * @example
   * ```ts
   * await client.userAPIKeys.set("anthropic", { credentials: process.env.ANTHROPIC_API_KEY!, name: "work" });
   * ```
   */
  async set(provider: PersonalAPIKeyProvider, body: UserAPIKeyPut, options: RequestOptions = {}): Promise<WithRequestID<UserAPIKey>> {
    // The API's body takes credentials and guards alone; `name` goes in the path.
    const { name, ...put } = body;
    const providerPath = pathId(provider, "provider") as PersonalAPIKeyProvider;
    const fetch = this.#core.fetchFor({ ...options, safe: !put.create_only && !put.expected_updated_at });
    if (name === undefined) {
      const { data } = await this.#core.api.PUT("/v1/user-api-keys/{provider}", {
        params: { path: { provider: providerPath } },
        body: put,
        fetch,
      });
      return withRequestID(protect(data!));
    }
    const { data } = await this.#core.api.PUT("/v1/user-api-keys/{provider}/{name}", {
      params: { path: { provider: providerPath, name: pathId(name, "name") } },
      body: put,
      fetch,
    });
    return withRequestID(protect(data!));
  }

  /**
   * Deletes a stored personal API key from Meadow. Safe to repeat.
   *
   * @param provider - The model provider.
   * @param params - `name`, the key name. Left out, the call deletes the key named `default`.
   * @throws {NotFoundError} When no key with that provider and name belongs to you.
   */
  async delete(provider: PersonalAPIKeyProvider, params: { name?: string } = {}, options: RequestOptions = {}): Promise<void> {
    const providerPath = pathId(provider, "provider") as PersonalAPIKeyProvider;
    const fetch = this.#core.fetchFor({ ...options, safe: true });
    if (params.name === undefined) {
      await this.#core.api.DELETE("/v1/user-api-keys/{provider}", {
        params: { path: { provider: providerPath } },
        fetch,
      });
      return;
    }
    await this.#core.api.DELETE("/v1/user-api-keys/{provider}/{name}", {
      params: { path: { provider: providerPath, name: pathId(params.name, "name") } },
      fetch,
    });
  }
}
