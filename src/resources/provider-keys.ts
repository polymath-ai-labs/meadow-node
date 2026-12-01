import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { NamedProviderKeyWrite, ProviderKey, ProviderKeyCopy, ProviderKeyUpdate, ProviderKeyWrite, ProviderSlug } from "../types.js";

/**
 * `/v1/provider-keys`: the vendor credentials Meadow stores for the account.
 * Reach it as `client.providerKeys`. No call returns a stored credential.
 * Every call but `copy` is safe to repeat.
 *
 * A provider key belongs to one project, and a project holds up to 10 keys
 * of each provider, tried in `position` order. A new project starts with no
 * provider key. Every call but `list` and `copy` acts on the keys of the
 * project in context: the API key's own project, or for a session token the
 * project in an `x-meadow-project` header, which those calls need (pass it
 * in `defaultHeaders` or in a call's `headers`). `set`, `verify` and
 * `delete` act on a provider's first key (position 1), named `default` when
 * `set` makes it. `setKey`, `updateKey`, `verifyKey` and `deleteKey` act on
 * one key by name, `reorder` sets the order, and `copy` copies keys of other
 * projects into a project.
 */
export class ProviderKeys {
  readonly #core: Core;

  /** The client builds this group. Use `client.providerKeys`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists every stored key, in one page, without the credentials: one entry
   * per key, sorted by provider and then by `position`. An API key sees the
   * keys of its own project. A session token sees the keys of the project in
   * `x-meadow-project`, or without that header every key of the projects
   * the person may see, each with its `project_id`.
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
   * @param body - The vendor's `credentials`, and optionally `project_id`. A
   *   new key belongs to the project in context; `project_id` may name that
   *   same project, and must when there is none. Left out on a replace, the
   *   key stays in its project.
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
   * @throws {ConflictError} With `code` `provider_key_in_use` when a `daytona`
   *   or `modal` key still has sandboxes starting, running or stopping on it.
   *   Disable it with `updateKey` instead, and delete it once they have ended.
   */
  async delete(provider: ProviderSlug, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/provider-keys/{provider}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Stores a credential under a key name in the project in context. A new
   * name adds a key, last in the order unless `position` says otherwise. An
   * existing name replaces that key's credential and the settings the body
   * sends. `project_id` may name the project in context, and must when there
   * is none. Meadow checks the credential with the vendor first, as `set` does.
   *
   * @param provider - The vendor, such as `"anthropic"`.
   * @param name - The key's name: 1 to 64 of `a-z`, `0-9`, `_` and `-`.
   * @param body - `credentials`, and optionally `project_id`, `allowed_models`, `disabled` and `position`.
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
   * `allowed_models` or `position`. A rename keeps the key's `id`, so project
   * routing that names the key keeps working. A key cannot move to another
   * project: `copy` it there instead.
   *
   * @param provider - The vendor.
   * @param name - The key's current name.
   * @param body - The fields to change. A field left out stays as it is.
   * @returns The changed key.
   * @throws {ConflictError} With `code` `provider_key_name_taken` when another key of the vendor in the same project has the new name.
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
   * @throws {ConflictError} With `code` `provider_key_in_use` when a `daytona`
   *   or `modal` key still has sandboxes starting, running or stopping on it.
   *   Disable it with `updateKey` instead, and delete it once they have ended.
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

  /**
   * Copies provider keys of other projects into a project, as new keys that
   * belong to it alone. Each copy gets a new `id` and the same credential,
   * `disabled` and `allowed_models`, and goes last among the project's keys
   * of its provider. A copy keeps its name unless the project already has a
   * key of that provider by it. All or nothing. Needs a session token of an
   * `owner` or `admin`. Sent once on a 5xx or a lost connection: list the
   * project's keys before you send it again.
   *
   * @param projectId - The project that gets the copies.
   * @param body - `key_ids`: the `id` of each key to copy, from `list`.
   * @returns The copies, in the order asked, in one page.
   * @throws {NotFoundError} With `code` `provider_key_not_found` for a key that does not exist or that you may not see.
   * @throws {BadRequestError} With `code` `provider_key_limit_reached` when a
   *   provider would pass 10 keys in the project.
   */
  copy(projectId: string, body: ProviderKeyCopy, options: RequestOptions = {}): PagePromise<ProviderKey> {
    return onePageList(async () => {
      const { data } = await this.#core.api.POST("/v1/projects/{project_id}/provider-keys/copy", {
        params: { path: { project_id: pathId(projectId, "projectId") } },
        body,
        fetch: this.#core.fetchFor({ ...options, safe: false }),
      });
      return protect(data!);
    });
  }
}
