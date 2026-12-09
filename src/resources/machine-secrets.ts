import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type { AttachMachineSecret, MachineSecret, MachineSecretPut } from "../types.js";
import { Machine, type Machines } from "./machines.js";

/**
 * `/v1/machine-secrets` and `/v1/machines/{machine_id}/machine-secrets`:
 * values a project stores once and Meadow writes into machines as
 * environment variables (`env`) or mode 0600 files under `$HOME` (`file`).
 * Reach it as `client.machineSecrets`.
 *
 * `list`, `set` and `delete` need the `admin` scope and are safe to repeat.
 * `attach` writes one stored secret into a running machine; it needs the
 * `machines` and `machine_secrets` scopes (with `keys_may_use: true` for an
 * API key) and is sent once on a 5xx, timeout or lost connection. No call
 * returns a stored value.
 */
export class MachineSecrets {
  readonly #core: Core;
  readonly #machines: Machines;

  /** The client builds this group. Use `client.machineSecrets`. */
  constructor(core: Core, machines: Machines) {
    this.#core = core;
    this.#machines = machines;
  }

  /**
   * Lists the project's machine secrets, sorted by name, without their values, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<MachineSecret> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/machine-secrets", {
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Stores a machine secret, encrypted, in place of any earlier one with this
   * name. Every store adds 1 to `version`. A machine that already started
   * keeps the copy it holds.
   *
   * @param name - The secret's name, 1 to 64 of `a-z`, `0-9`, `_` and `-`.
   * @param body - `value`, `kind` (`env` or `file`), `target` (variable name
   *   or path relative to `$HOME`), and `keys_may_use`.
   * @returns The stored secret, without its value.
   *
   * @example
   * ```ts
   * await client.machineSecrets.set("github", { value: process.env.GH_TOKEN!, kind: "env", target: "GH_TOKEN", keys_may_use: true });
   * ```
   */
  async set(name: string, body: MachineSecretPut, options: RequestOptions = {}): Promise<WithRequestID<MachineSecret>> {
    const { data } = await this.#core.api.PUT("/v1/machine-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes a machine secret. A machine that already holds it keeps its copy
   * until it ends: revoke the value at the service that issued it to stop it
   * everywhere.
   *
   * @param name - The secret's name.
   */
  async delete(name: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/machine-secrets/{name}", {
      params: { path: { name: pathId(name, "name") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Writes one stored machine secret into a `running` machine without
   * recreating it. Before writing, Meadow marks the machine as holding Meadow
   * credentials, so snapshots, forks and persistent Mac copies are refused
   * from then on. Sent once on a 5xx, a timeout or a lost connection.
   *
   * @param machineId - The machine's `id`.
   * @param body - The `name` of the stored machine secret.
   * @returns The updated machine, with `machine_secrets` listed.
   *
   * @example
   * ```ts
   * const machine = await client.machineSecrets.attach(machineId, { name: "buildkite-config" });
   * console.log(machine.machine_secrets);
   * ```
   */
  async attach(machineId: string, body: AttachMachineSecret, options: RequestOptions = {}): Promise<Machine> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/machine-secrets", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return new Machine(this.#machines, data!);
  }
}
