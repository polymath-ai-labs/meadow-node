import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { Budget, BudgetWrite } from "../types.js";

/**
 * `/v1/budget` (the account: `get`, `put`, `delete`) and
 * `/v1/projects/{project_id}/budget` (one project: `getProject`, `putProject`,
 * `deleteProject`).
 */
export class Budgets {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** The account budget and its spend in the current window. A missing budget throws `NotFoundError`. */
  async get(options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.GET("/v1/budget", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Sets or replaces the account budget. Safe to repeat. */
  async put(body: BudgetWrite, options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.PUT("/v1/budget", { body, fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Removes the account budget. Safe to repeat. */
  async delete(options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/budget", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
  }

  /** A project's budget and its spend in the current window. A missing budget throws `NotFoundError`. */
  async getProject(projectId: string, options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.GET("/v1/projects/{project_id}/budget", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Sets or replaces a project's budget. Safe to repeat. */
  async putProject(projectId: string, body: BudgetWrite, options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.PUT("/v1/projects/{project_id}/budget", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Removes a project's budget. Safe to repeat. */
  async deleteProject(projectId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/projects/{project_id}/budget", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
