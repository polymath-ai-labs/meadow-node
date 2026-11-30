import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { PricingTable, Retention, UsageParams, UsageReport, UsageRequest, UsageRequestListParams } from "../types.js";

/** `/v1/usage` */
export class Usage {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** Totals and a time series of model calls and sandboxes, with their cost. */
  async get(params: UsageParams = {}, options: RequestOptions = {}): Promise<WithRequestID<UsageReport>> {
    const { data } = await this.#core.api.GET("/v1/usage", {
      params: { query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** One record per model call, newest first. */
  listRequests(params: UsageRequestListParams = {}, options: RequestOptions = {}): PagePromise<UsageRequest> {
    const page = async (cursor?: string): Promise<CursorPage<UsageRequest>> => {
      const { data } = await this.#core.api.GET("/v1/usage/requests", {
        params: { query: { ...params, ...(cursor !== undefined && { cursor }) } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page(params.cursor));
  }

  /**
   * The list prices Meadow holds, for models (per million tokens) and
   * sandboxes (per hour), as decimal strings in US dollars. Needs no key;
   * the client sends none on this call.
   */
  async getPricing(options: RequestOptions = {}): Promise<WithRequestID<PricingTable>> {
    const { data } = await this.#core.api.GET("/v1/pricing", { fetch: this.#core.fetchFor({ ...options, safe: true, noCredential: true }) });
    return withRequestID(data!);
  }

  /** How many days usage records and audit log entries are kept. `null` means no limit. */
  async getRetention(options: RequestOptions = {}): Promise<WithRequestID<Retention>> {
    const { data } = await this.#core.api.GET("/v1/retention", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }
}
