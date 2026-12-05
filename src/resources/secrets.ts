import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { EgressSecret, EgressSecretList, EgressSecretPut, MCPSecret, MCPSecretList, MCPSecretPut } from "../types.js";

/**
 * `/v1/egress-secrets`: secrets Meadow adds to a sandbox's outbound calls to
 * the hosts you name, so the sandbox never holds them. Reach it as
 * `client.egressSecrets`. Meadow never returns a stored value.
 */
export class EgressSecrets {
  readonly #core: Core;

  /** The client builds this group. Use `client.egressSecrets`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /** Lists the egress secrets of the project, without their values. */
  async list(options: RequestOptions = {}): Promise<WithRequestID<EgressSecretList>> {
    const { data } = await this.#core.api.GET("/v1/egress-secrets", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /**
   * Stores or replaces an egress secret. Safe to repeat. `json_field` needs
   * the `blaxel-egress-json` feature, which may be off for the account.
   */
  async set(name: string, body: EgressSecretPut, options: RequestOptions = {}): Promise<WithRequestID<EgressSecret>> {
    const { data } = await this.#core.api.PUT("/v1/egress-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Deletes an egress secret. Safe to repeat. */
  async delete(name: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/egress-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}

/**
 * `/v1/mcp-secrets`: secrets the MCP gateway of a sandbox sends to an MCP
 * server, so the sandbox never holds them. Reach it as `client.mcpSecrets`.
 * Meadow never returns a stored value.
 */
export class MCPSecrets {
  readonly #core: Core;

  /** The client builds this group. Use `client.mcpSecrets`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /** Lists the MCP secrets of the project, without their values. */
  async list(options: RequestOptions = {}): Promise<WithRequestID<MCPSecretList>> {
    const { data } = await this.#core.api.GET("/v1/mcp-secrets", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Stores or replaces an MCP secret. Safe to repeat. */
  async set(name: string, body: MCPSecretPut, options: RequestOptions = {}): Promise<WithRequestID<MCPSecret>> {
    const { data } = await this.#core.api.PUT("/v1/mcp-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Deletes an MCP secret. Safe to repeat. */
  async delete(name: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/mcp-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
