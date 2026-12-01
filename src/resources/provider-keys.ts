import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { NamedProviderKeyWrite, ProviderKey, ProviderKeyUpdate, ProviderKeyWrite, ProviderSlug } from "../types.js";

/**
 * `/v1/provider-keys`: the vendor credentials Meadow stores for the account.
 * Reach it as `client.providerKeys`. No call returns a stored credential.
 * Every call is safe to repeat.
 *
 * Every provider holds up to 10 named keys, tried in `position` order. A
 * key serves only the projects in its `project_ids`, and a new project
 * starts with no provider key. `set`, `verify` and `delete` act on a
 * provider's first key (position 1), named `default` when `set` makes it.
 * `setKey`, `updateKey`, `verifyKey` and `deleteKey` act on one key by name,
 * and `reorder` sets the order.
 */
export class ProviderKeys {
  readonly #core: Core;

  /** The client builds this group. Use `client.providerKeys`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists every stored key, in one page, without the credentials: one entry
   * per key, sorted by provider and then by `position`.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<ProviderKey> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/provider-keys", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return protect(data!);
    });
  }

  /**
   * Stores or replaces the credential of a vendor's first key (position 1).
   * A vendor with no key gets one named `default`; its other keys stay. Use
   * `setKey` to add or replace a key by name. Meadow checks the credential
   * with the vendor before it stores it.
   *
   * @param provider - The vendor, such as `"modal"`.
   * @param body - The vendor's `credentials`, and the `project_ids` that may
   *   use them. Left out on a new key, they are the calling key's project;
   *   left out on a replace, the key keeps its projects. `null` or `[]` is a 400.
   * @returns The stored provider key, without the credential.
   * @throws {BadRequestError} With `code` `provider_credentials_rejected` when the vendor refuses the credential.
   */
  async set(provider: ProviderSlug, body: ProviderKeyWrite, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.PUT("/v1/provider-keys/{provider}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Checks the stored credential with the vendor again. When the vendor
   * accepts it, `verified_at` becomes now. Needs the `admin` scope.
   *
   * @param provider - The vendor.
   * @returns The provider key with the new `verified_at`.
   * @throws {BadRequestError} With `code` `provider_credentials_rejected` when
   *   the vendor refuses it. The stored credential is left as it was.
   */
  async verify(provider: ProviderSlug, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.POST("/v1/provider-keys/{provider}/verify", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Removes a vendor's first key (position 1). Its other keys stay and move up.
   *
   * @param provider - The vendor.
   * @throws {NotFoundError} When the vendor has no stored key.
   */
  async delete(provider: ProviderSlug, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/provider-keys/{provider}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Stores a credential under a key name. A new name adds a key, last in the
   * order unless `position` says otherwise. An existing name replaces that
   * key's credential and the settings the body sends, `project_ids` included.
   * `project_ids` left out on a new key is the calling key's project; left
   * out on a replace, the key keeps its projects. `null` or `[]` is a 400.
   * Meadow checks the credential with the vendor first, as `set` does.
   *
   * @param provider - The vendor, such as `"anthropic"`.
   * @param name - The key's name: 1 to 64 of `a-z`, `0-9`, `_` and `-`.
   * @param body - `credentials`, and optionally `project_ids`, `allowed_models`, `disabled` and `position`.
   * @returns The stored key, without the credential.
   * @throws {BadRequestError} With `code` `provider_key_limit_reached` for an
   *   11th key of a provider, or `provider_credentials_rejected` when the
   *   vendor refuses the credential.
   *
   * @example
   * ```ts
   * await client.providerKeys.setKey("anthropic", "batch", {
   *   credentials: { api_key: process.env.ANTHROPIC_BATCH_KEY! },
   *   allowed_models: ["claude-haiku-4-5"],
   *   project_ids: [projectId],
   *   position: 1,
   * });
   * ```
   */
  async setKey(provider: ProviderSlug, name: string, body: NamedProviderKeyWrite, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.PUT("/v1/provider-keys/{provider}/keys/{name}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug, name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Changes a key without its credential: its `name`, `disabled`,
   * `project_ids`, `allowed_models` or `position`. A rename keeps the key's
   * `id`, so project routing that names the key keeps working.
   *
   * @param provider - The vendor.
   * @param name - The key's current name.
   * @param body - The fields to change. A field left out stays as it is.
   * @returns The changed key.
   * @throws {ConflictError} With `code` `provider_key_name_taken` when another key of the vendor has the new name.
   */
  async updateKey(provider: ProviderSlug, name: string, body: ProviderKeyUpdate, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.PATCH("/v1/provider-keys/{provider}/keys/{name}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug, name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Checks one named key with the vendor again, as `verify` does for the
   * first key. It does not try the models in `allowed_models`.
   *
   * @param provider - The vendor.
   * @param name - The key's name.
   * @returns The key with the new `verified_at`.
   */
  async verifyKey(provider: ProviderSlug, name: string, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.POST("/v1/provider-keys/{provider}/keys/{name}/verify", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug, name: pathId(name, "name") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Deletes one key. The keys after it move up one position.
   *
   * @param provider - The vendor.
   * @param name - The key's name.
   */
  async deleteKey(provider: ProviderSlug, name: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/provider-keys/{provider}/keys/{name}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug, name: pathId(name, "name") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Sets the order a vendor's keys are tried in. The first key is the one
   * `set`, `verify` and `delete` act on.
   *
   * @param provider - The vendor.
   * @param names - Every key name of the vendor, once each, in the new order.
   * @returns The vendor's keys in the new order, in one page.
   */
  reorder(provider: ProviderSlug, names: string[], options: RequestOptions = {}): PagePromise<ProviderKey> {
    return onePageList(async () => {
      const { data } = await this.#core.api.PUT("/v1/provider-keys/{provider}/order", {
        params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
        body: { order: names },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return protect(data!);
    });
  }
}
