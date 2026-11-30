import { type Core, type RequestOptions, type WithRequestID, setRequestID, withRequestID } from "../core.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import type { components } from "../generated/schema.js";
import type { Generation, PricingTable, Retention, UsageParams, UsageReport, UsageRequest, UsageRequestListParams } from "../types.js";

/** `/v1/usage`, `/v1/generation`, `/v1/pricing` and `/v1/retention`: what the account used and what it costs. Reach it as `client.usage`. */
export class Usage {
  readonly #core: Core;

  /** The client builds this group. Use `client.usage`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Reads totals and a time series of model calls and sandboxes, with their cost.
   *
   * @param params - The time range, the bucket size and filters.
   */
  async get(params: UsageParams = {}, options: RequestOptions = {}): Promise<WithRequestID<UsageReport>> {
    const { data } = await this.#core.api.GET("/v1/usage", {
      params: { query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Lists one record per model call, newest first.
   *
   * @param params - The time range and filters, plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every record.
   */
  listRequests(params: UsageRequestListParams = {}, options: RequestOptions = {}): PagePromise<UsageRequest> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/usage/requests", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads the record of one model call in OpenRouter's generation shape: the
   * provider that answered, the model, why the answer ended, the tokens, the
   * latency and the cost. Meadow stores no prompt and no answer, so neither
   * comes back. The record is written when the call ends, so a lookup right
   * after the answer can get a 404 for a moment. A key with the `admin` scope
   * reads any call in the account, any other key only its own.
   *
   * @param id - Meadow's request id (`req_...`, the `x-request-id` of the
   *   call) or the `id` in the provider's answer, such as `chatcmpl-...` or
   *   `msg_...`. At most 128 characters. An id that matches several calls
   *   returns the newest.
   * @returns The call. The API sends it under `data`; this returns it unwrapped,
   *   as the Python SDK does.
   * @throws {NotFoundError} With `code` `generation_not_found` when no call
   *   with that id is one this key or person may read.
   *
   * @example
   * ```ts
   * const call = await client.usage.getGeneration(completion.id);
   * console.log(call.provider_name, call.total_cost);
   * ```
   */
  async getGeneration(id: string, options: RequestOptions = {}): Promise<WithRequestID<Generation>> {
    const { data, response } = await this.#core.api.GET("/v1/generation", {
      params: { query: { id } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    // openapi-fetch's response type drops a field whose only type is null,
    // such as `app_id`. The server sends every field of `Generation`.
    const call = (data as components["schemas"]["GenerationResponse"]).data;
    // The call is returned unwrapped, so it takes the request id itself.
    setRequestID(call, response);
    return withRequestID(call);
  }

  /**
   * Reads the list prices Meadow holds, for models (per million tokens) and
   * sandboxes (per hour), as decimal strings in US dollars. Needs no
   * credential; the client sends none on this call.
   */
  async getPricing(options: RequestOptions = {}): Promise<WithRequestID<PricingTable>> {
    const { data } = await this.#core.api.GET("/v1/pricing", { fetch: this.#core.fetchFor({ ...options, safe: true, noCredential: true }) });
    return withRequestID(data!);
  }

  /** Reads how many days usage records and audit log entries are kept. `null` means no limit. */
  async getRetention(options: RequestOptions = {}): Promise<WithRequestID<Retention>> {
    const { data } = await this.#core.api.GET("/v1/retention", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }
}
