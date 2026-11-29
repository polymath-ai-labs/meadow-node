import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { Budget, BudgetWrite } from "../types.js";

export interface BudgetOptions extends RequestOptions {
  /** The project whose budget to act on. Leave out for the account budget. */
  projectId?: string;
}

/** `/v1/budget` (the account) and `/v1/projects/{project_id}/budget`. */
export class Budgets {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** The budget and its spend in the current window. A missing budget throws `NotFoundError`. */
  async get(options: BudgetOptions = {}): Promise<WithRequestID<Budget>> {
    const { projectId, ...rest } = options;
    const fetch = this.#core.fetchFor({ ...rest, safe: true });
    if (projectId !== undefined) {
      const { data } = await this.#core.api.GET("/v1/projects/{project_id}/budget", {
        params: { path: { project_id: pathId(projectId, "projectId") } },
        fetch,
      });
      return withRequestID(data!);
    }
    const { data } = await this.#core.api.GET("/v1/budget", { fetch });
    return withRequestID(data!);
  }

  /** Sets or replaces the budget. Safe to repeat. */
  async put(body: BudgetWrite, options: BudgetOptions = {}): Promise<WithRequestID<Budget>> {
    const { projectId, ...rest } = options;
    const fetch = this.#core.fetchFor({ ...rest, safe: true });
    if (projectId !== undefined) {
      const { data } = await this.#core.api.PUT("/v1/projects/{project_id}/budget", {
        params: { path: { project_id: pathId(projectId, "projectId") } },
        body,
        fetch,
      });
      return withRequestID(data!);
    }
    const { data } = await this.#core.api.PUT("/v1/budget", { body, fetch });
    return withRequestID(data!);
  }

  /** Removes the budget. Safe to repeat. */
  async delete(options: BudgetOptions = {}): Promise<void> {
    const { projectId, ...rest } = options;
    const fetch = this.#core.fetchFor({ ...rest, safe: true });
    if (projectId !== undefined) {
      await this.#core.api.DELETE("/v1/projects/{project_id}/budget", {
        params: { path: { project_id: pathId(projectId, "projectId") } },
        fetch,
      });
      return;
    }
    await this.#core.api.DELETE("/v1/budget", { fetch });
  }
}
