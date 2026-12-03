import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { Provider, ProviderList } from "../types.js";

/**
 * `/v1/providers`: the sandbox providers, the ways each can run a sandbox
 * (`configurations`), and whether the project has a usable key for each
 * (`access`). Reach it as `client.providers`. Every call is safe to repeat.
 */
export class Providers {
  readonly #core: Core;

  /** The client builds this group. Use `client.providers`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists every sandbox provider, and the meaning of each capability name.
   * Send capability names as `capabilities` on `sandboxes.create` to keep
   * only the providers that have them.
   *
   * @returns `providers`, each with its `configurations` and `access`, and `capabilities`.
   *
   * @example
   * ```ts
   * const { providers } = await client.providers.list();
   * for (const p of providers) console.log(p.id, p.access, p.configurations.map((c) => c.capabilities));
   * ```
   */
  async list(options: RequestOptions = {}): Promise<WithRequestID<ProviderList>> {
    const { data } = await this.#core.api.GET("/v1/providers", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /**
   * Reads one sandbox provider.
   *
   * @param provider - The provider, such as `"daytona"`, `"modal"` or `"e2b"`.
   * @throws {NotFoundError} When the name is not a sandbox provider.
   */
  async get(provider: string, options: RequestOptions = {}): Promise<WithRequestID<Provider>> {
    const { data } = await this.#core.api.GET("/v1/providers/{provider}", {
      params: { path: { provider: pathId(provider, "provider") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
