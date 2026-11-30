import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { ProviderKey, ProviderKeyWrite, ProviderSlug } from "../types.js";

/**
 * `/v1/provider-keys`: the vendor credentials Meadow stores for the account,
 * one per vendor. Reach it as `client.providerKeys`. No call returns a
 * stored credential. Every call is safe to repeat.
 */
export class ProviderKeys {
  readonly #core: Core;

  /** The client builds this group. Use `client.providerKeys`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists every stored provider key, in one page, without the credentials.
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
   * Stores or replaces the credential for a vendor. Meadow checks it with
   * the vendor before it stores it.
   *
   * @param provider - The vendor, such as `"modal"`.
   * @param body - The vendor's `credentials`, and the `project_ids` that may use them.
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
   * Removes the stored credential for a vendor.
   *
   * @param provider - The vendor.
   */
  async delete(provider: ProviderSlug, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/provider-keys/{provider}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
