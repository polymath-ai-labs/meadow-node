import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { CursorPage, PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { ProviderKey, ProviderKeyWrite, ProviderSlug } from "../types.js";

/** `/v1/provider-keys`: the vendor credentials Meadow stores for you. */
export class ProviderKeys {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** Every stored provider key, in one page. Credentials are never returned. */
  list(options: RequestOptions = {}): PagePromise<ProviderKey> {
    const page = async (): Promise<CursorPage<ProviderKey>> => {
      const { data } = await this.#core.api.GET("/v1/provider-keys", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return new CursorPage(protect(data!), page);
    };
    return new PagePromise(() => page());
  }

  /** Stores or replaces the credential for a vendor. Meadow checks it with the vendor first. */
  async put(provider: ProviderSlug, body: ProviderKeyWrite, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.PUT("/v1/provider-keys/{provider}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Checks the stored credential with the vendor again. When the vendor
   * accepts it, `verified_at` becomes now. When it refuses, the call is 400
   * `provider_credentials_rejected` and the stored credential is left as it
   * was. Needs the `admin` scope.
   */
  async verify(provider: ProviderSlug, options: RequestOptions = {}): Promise<WithRequestID<ProviderKey>> {
    const { data } = await this.#core.api.POST("/v1/provider-keys/{provider}/verify", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  async delete(provider: ProviderSlug, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/provider-keys/{provider}", {
      params: { path: { provider: pathId(provider, "provider") as ProviderSlug } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
