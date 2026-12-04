import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { SandboxNetwork, SandboxNetworkCreate, SandboxNetworkList } from "../types.js";

/**
 * `/v1/networks`: private networks that sandboxes of one provider join to
 * reach each other. Reach it as `client.networks`. Creating one needs the
 * `sandbox-private-network` feature, which may be off for the account.
 */
export class Networks {
  readonly #core: Core;

  /** The client builds this group. Use `client.networks`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /** Creates a private network on one provider. Sent once on a 5xx. The `sandbox-private-network` feature may be off for the account. */
  async create(body: SandboxNetworkCreate, options: RequestOptions = {}): Promise<WithRequestID<SandboxNetwork>> {
    const { data } = await this.#core.api.POST("/v1/networks", { body, fetch: this.#core.fetchFor({ ...options, safe: false }) });
    return withRequestID(data!);
  }

  /** Lists the private networks of the project. */
  async list(options: RequestOptions = {}): Promise<WithRequestID<SandboxNetworkList>> {
    const { data } = await this.#core.api.GET("/v1/networks", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Reads one private network. */
  async get(networkId: string, options: RequestOptions = {}): Promise<WithRequestID<SandboxNetwork>> {
    const { data } = await this.#core.api.GET("/v1/networks/{network_id}", {
      params: { path: { network_id: pathId(networkId, "networkId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Deletes a private network. Safe to repeat. */
  async delete(networkId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/networks/{network_id}", {
      params: { path: { network_id: pathId(networkId, "networkId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
