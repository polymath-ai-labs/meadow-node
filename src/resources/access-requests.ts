import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import type { AccessRequestCreate, AccessRequestReceived } from "../types.js";

/** `/v1/access-requests`: the public form to ask for access to the beta. */
export class AccessRequests {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Asks for access to the private beta. Every valid request gets the same
   * answer, `{ status: "received" }`. Needs no key; the client sends none on
   * this call. Sent once on a 5xx or a lost connection: a retry could store
   * the request twice.
   */
  async create(body: AccessRequestCreate, options: RequestOptions = {}): Promise<WithRequestID<AccessRequestReceived>> {
    const { data } = await this.#core.api.POST("/v1/access-requests", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false, noCredential: true }),
    });
    return withRequestID(data!);
  }
}
