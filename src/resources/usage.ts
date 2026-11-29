import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { UsageParams, UsageReport, UsageRequest, UsageRequestListParams } from "../types.js";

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
}
