import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type { EgressSecret, EgressSecretPut } from "../types.js";

/**
 * `/v1/egress-secrets`: header values a provider adds to a machine's
 * outbound requests to the hosts you name, so the machine never holds the
 * secret. A machine create names them in `egress_secrets`. Reach it as
 * `client.egressSecrets`. Every call needs the `admin` scope and is safe
 * to repeat. No call returns a stored value.
 */
export class EgressSecrets {
  readonly #core: Core;

  /** The client builds this group. Use `client.egressSecrets`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists the project's egress secrets, sorted by name, without their values, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<EgressSecret> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/egress-secrets", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return data!;
    });
  }

  /**
   * Stores a secret, encrypted, in place of any earlier one with this name.
   * A machine that already started keeps the copy its provider holds.
   *
   * @param name - The secret's name.
   * @param body - `value` (the whole header value, such as `Bearer <token>`),
   *   `header` or `json_field`, `hosts`, and `keys_may_use`.
   * @returns The stored secret, without its value.
   *
   * @example
   * ```ts
   * await client.egressSecrets.set("github", { value: `Bearer ${token}`, header: "Authorization", hosts: ["api.github.com"] });
   * ```
   */
  async set(name: string, body: EgressSecretPut, options: RequestOptions = {}): Promise<WithRequestID<EgressSecret>> {
    const { data } = await this.#core.api.PUT("/v1/egress-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes a secret. A machine that already started keeps its copy until
   * it ends: revoke the value where it was issued to stop it everywhere.
   *
   * @param name - The secret's name.
   */
  async delete(name: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/egress-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
