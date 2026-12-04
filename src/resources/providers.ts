import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type {
  Provider,
  ProviderAccountFacts,
  ProviderAccountFactsParams,
  ProviderList,
  ProviderTemplateCleanupRequest,
  ProviderTemplateCleanupResult,
  ProviderTemplateList,
  ProviderTemplateListParams,
  ProviderTemplateTagList,
  ProviderTemplateTagsAssignRequest,
  ProviderTemplateTagsAssignResult,
  ProviderTemplateTagsDeleteRequest,
} from "../types.js";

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

  /** Facts the provider reports about the account its stored key belongs to, such as quotas and spend. Safe to repeat. */
  async getAccount(provider: string, params: ProviderAccountFactsParams = {}, options: RequestOptions = {}): Promise<WithRequestID<ProviderAccountFacts>> {
    const { data } = await this.#core.api.GET("/v1/providers/{provider}/account", {
      params: { path: { provider: pathId(provider, "provider") }, query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Lists the templates (built images) at the provider. Safe to repeat. */
  async listTemplates(provider: string, params: ProviderTemplateListParams = {}, options: RequestOptions = {}): Promise<WithRequestID<ProviderTemplateList>> {
    const { data } = await this.#core.api.GET("/v1/providers/{provider}/templates", {
      params: { path: { provider: pathId(provider, "provider") }, query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Deletes old templates Meadow made at the provider. Sent once on a 5xx. */
  async cleanupTemplates(provider: string, body: ProviderTemplateCleanupRequest = {}, options: RequestOptions = {}): Promise<WithRequestID<ProviderTemplateCleanupResult>> {
    const { data } = await this.#core.api.POST("/v1/providers/{provider}/templates/cleanup", {
      params: { path: { provider: pathId(provider, "provider") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /** Lists the tags of one template at the provider. Safe to repeat. */
  async listTemplateTags(provider: string, template: string, options: RequestOptions = {}): Promise<WithRequestID<ProviderTemplateTagList>> {
    const { data } = await this.#core.api.GET("/v1/providers/{provider}/templates/tags", {
      params: { path: { provider: pathId(provider, "provider") }, query: { template } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Adds tags to a template at the provider. Safe to repeat. */
  async assignTemplateTags(provider: string, body: ProviderTemplateTagsAssignRequest, options: RequestOptions = {}): Promise<WithRequestID<ProviderTemplateTagsAssignResult>> {
    const { data } = await this.#core.api.POST("/v1/providers/{provider}/templates/tags", {
      params: { path: { provider: pathId(provider, "provider") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Removes tags from a template at the provider. Safe to repeat. */
  async deleteTemplateTags(provider: string, body: ProviderTemplateTagsDeleteRequest, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/providers/{provider}/templates/tags", {
      params: { path: { provider: pathId(provider, "provider") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
