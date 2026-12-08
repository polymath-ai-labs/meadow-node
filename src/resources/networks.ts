import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type { MachineNetwork, MachineNetworkCreate } from "../types.js";

/**
 * `/v1/networks`: private networks for machines of one project on one
 * provider. A machine joins one at create, with `private_network_id` on
 * `machines.create`. Reach it as `client.networks`.
 *
 * Every method that takes an id throws `MeadowError` before it sends
 * anything when the id is not valid. A status outside 2xx throws the
 * `APIStatusError` subclass for it.
 */
export class Networks {
  readonly #core: Core;

  /** The client builds this group. Use `client.networks`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Makes a network on one provider and one of the project's provider keys.
   * Sent once on a 5xx, a timeout or a lost connection.
   *
   * @param body - `name`, `provider`, `provider_key_id`, and for `modal` `accept_provider_wide_mesh: true`.
   * @returns The network, with no members yet.
   * @throws {ConflictError} When another network in the project has the name.
   *
   * @example
   * ```ts
   * const network = await client.networks.create({ name: "workers", provider: "daytona" });
   * await using machine = await client.machines.create({ private_network_id: network.id, wait: true });
   * ```
   */
  async create(body: MachineNetworkCreate, options: RequestOptions = {}): Promise<WithRequestID<MachineNetwork>> {
    const { data } = await this.#core.api.POST("/v1/networks", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Lists the project's networks, newest first, each with its live members, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<MachineNetwork> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/networks", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return data!;
    });
  }

  /**
   * Reads a network with its live members.
   *
   * @param networkId - The network's `id`.
   * @throws {NotFoundError} When the network does not exist, was deleted, or is in another project.
   */
  async get(networkId: string, options: RequestOptions = {}): Promise<WithRequestID<MachineNetwork>> {
    const { data } = await this.#core.api.GET("/v1/networks/{network_id}", {
      params: { path: { network_id: pathId(networkId, "networkId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes a network. Safe to repeat.
   *
   * @param networkId - The network's `id`.
   * @throws {ConflictError} While a live machine is a member. Delete its machines first.
   */
  async delete(networkId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/networks/{network_id}", {
      params: { path: { network_id: pathId(networkId, "networkId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
