import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId, pathPort } from "../ids.js";
import { protect } from "../protect.js";
import type { ExecPortList, PortAccess, PortPublishRequest } from "../types.js";

/** A port address's bearer fields, which never print. */
const PORT_FIELDS = ["url", "headers"];

/**
 * `/v1/sandboxes/{id}/ports`: reach the ports a sandbox listens on. Reach it
 * as `client.sandboxes.ports`. A `Sandbox` has `getPort`, `publishPort` and
 * `unpublishPort` without the id (its `ports` field is the API's list of
 * ports set at create). A port
 * is an integer from 1 to 65535; anything else throws `MeadowError` before
 * a request.
 */
export class Ports {
  readonly #core: Core;

  /** The client builds this group. Use `client.sandboxes.ports`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * The address of a port the sandbox exposes. Safe to repeat.
   *
   * @returns The address. `url` and `headers` are readable fields that do not print.
   */
  async get(sandboxId: string, port: number, options: RequestOptions = {}): Promise<WithRequestID<PortAccess>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/ports/{port}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), port: pathPort(port) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, PORT_FIELDS));
  }

  /**
   * Makes a port public: anyone with the address reaches it, with no
   * header. `ttl_seconds` ends that, and `cors_origins` sets the origins a
   * browser may call it from. Safe to repeat. The `sandbox-public-ports`
   * feature may be off for the account.
   *
   * @returns The address. `url` and `headers` are readable fields that do not print.
   */
  async publish(sandboxId: string, port: number, body: PortPublishRequest = { public: true }, options: RequestOptions = {}): Promise<WithRequestID<PortAccess>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/ports/{port}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), port: pathPort(port) } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, PORT_FIELDS));
  }

  /** Makes a public port private again. Safe to repeat. The `sandbox-public-ports` feature may be off for the account. */
  async unpublish(sandboxId: string, port: number, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}/ports/{port}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), port: pathPort(port) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /** The ports a background command listens on. Safe to repeat. */
  async listForExec(sandboxId: string, execId: string, options: RequestOptions = {}): Promise<WithRequestID<ExecPortList>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/execs/{exec_id}/ports", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
