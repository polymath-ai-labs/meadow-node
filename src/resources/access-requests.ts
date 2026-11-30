import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import type { AccessRequestCreate, AccessRequestReceived } from "../types.js";

/** `/v1/access-requests`: the public form to ask for access to the beta. Reach it as `client.accessRequests`. */
export class AccessRequests {
  readonly #core: Core;

  /** The client builds this group. Use `client.accessRequests`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Asks for access to the private beta. Needs no credential; the client
   * sends none on this call. Sent once on a 5xx or a lost connection: a
   * retry could store the request twice.
   *
   * @param body - The person's email, name and company, and what they want to use Meadow for.
   * @returns `{ status: "received" }`, the same answer for every valid request.
   */
  async create(body: AccessRequestCreate, options: RequestOptions = {}): Promise<WithRequestID<AccessRequestReceived>> {
    const { data } = await this.#core.api.POST("/v1/access-requests", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false, noCredential: true }),
    });
    return withRequestID(data!);
  }
}
