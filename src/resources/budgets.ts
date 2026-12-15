import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { Budget, BudgetNotificationChannelPatch, BudgetWrite } from "../types.js";

/**
 * Spending limits. `get`, `set` and `delete` act on the account budget
 * (`/v1/budget`); `getProject`, `setProject`, `updateProjectNotificationChannel`
 * and `deleteProject` act on one project's (`/v1/projects/{project_id}/budget`).
 * Reach it as `client.budgets`.
 *
 * Every call here is safe to repeat, so a 5xx or a lost connection is retried.
 */
export class Budgets {
  readonly #core: Core;

  /** The client builds this group. Use `client.budgets`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Reads the account budget and its spend in the current window.
   *
   * @throws {NotFoundError} When the account has no budget.
   */
  async get(options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.GET("/v1/budget", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /**
   * Sets or replaces the account budget.
   *
   * @param body - `limit_usd`, `reset_interval`, and the alert and limit settings.
   * @returns The budget as stored.
   */
  async set(body: BudgetWrite, options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.PUT("/v1/budget", { body, fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Removes the account budget. */
  async delete(options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/budget", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
  }

  /**
   * Reads a project's budget and its spend in the current window.
   *
   * @param projectId - The project's `id`.
   * @throws {NotFoundError} When the project has no budget.
   */
  async getProject(projectId: string, options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.GET("/v1/projects/{project_id}/budget", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Sets or replaces a project's budget.
   *
   * @param projectId - The project's `id`.
   * @param body - `limit_usd`, `reset_interval`, and the alert and limit settings.
   * @returns The budget as stored.
   */
  async setProject(projectId: string, body: BudgetWrite, options: RequestOptions = {}): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.PUT("/v1/projects/{project_id}/budget", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Removes a project's budget.
   *
   * @param projectId - The project's `id`.
   */
  async deleteProject(projectId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/projects/{project_id}/budget", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Replaces only the email notification channel of a project's budget.
   *
   * @param projectId - The project's `id`.
   * @param body - `expected_updated_at` from the last budget read and `notification_channel` (or `null` to clear).
   * @returns The updated project budget.
   * @throws {NotFoundError} When the project has no budget.
   * @throws {ConflictError} When the budget changed since `expected_updated_at`.
   */
  async updateProjectNotificationChannel(
    projectId: string,
    body: BudgetNotificationChannelPatch,
    options: RequestOptions = {},
  ): Promise<WithRequestID<Budget>> {
    const { data } = await this.#core.api.PATCH("/v1/projects/{project_id}/budget/notification-channel", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
