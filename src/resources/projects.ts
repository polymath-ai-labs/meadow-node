import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { components } from "../generated/schema.js";
import type {
  Project,
  ProjectAlertPreferences,
  ProjectAlertPreferencesWrite,
  ProjectCreate,
  ProjectMember,
  ProjectUpdate,
} from "../types.js";

/**
 * `/v1/projects`: projects and the people added to them. Reach it as
 * `client.projects`.
 *
 * A project's `webhook_secret` is a readable field that `console.log` and
 * `JSON.stringify` show as `[redacted]`.
 */
export class Projects {
  readonly #core: Core;

  /** The client builds this group. Use `client.projects`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a project. The call carries an `Idempotency-Key`, and is still
   * sent once on a 5xx or a lost connection: a retry could make a second
   * project. A 429 is retried.
   *
   * @param body - The project's fields; `name` is required.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The project, with its `webhook_secret`.
   */
  async create(body: ProjectCreate, options: RequestOptions = {}): Promise<WithRequestID<Project>> {
    const { data } = await this.#core.api.POST("/v1/projects", {
      // The generated ProjectCreate type fits no object; see ProjectCreate in types.ts.
      body: body as unknown as components["schemas"]["ProjectCreate"],
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Lists every project, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<Project> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/projects", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return protect(data!);
    });
  }

  /**
   * Reads a project.
   *
   * @param projectId - The project's `id`.
   * @throws {NotFoundError} When the project does not exist.
   */
  async get(projectId: string, options: RequestOptions = {}): Promise<WithRequestID<Project>> {
    const { data } = await this.#core.api.GET("/v1/projects/{project_id}", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Changes a project. Safe to repeat, except with
   * `rotate_webhook_secret: true`: then the new `webhook_secret` is in this
   * response only, and the call is sent once on a 5xx or a lost connection,
   * because a retry would rotate again.
   *
   * @param projectId - The project's `id`.
   * @param body - The fields to change, and `rotate_webhook_secret`.
   * @returns The project as stored.
   */
  async update(projectId: string, body: ProjectUpdate, options: RequestOptions = {}): Promise<WithRequestID<Project>> {
    const { data } = await this.#core.api.PATCH("/v1/projects/{project_id}", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: body.rotate_webhook_secret !== true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Deletes a project. Safe to repeat.
   *
   * @param projectId - The project's `id`.
   */
  async delete(projectId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/projects/{project_id}", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Lists the people added to the project, oldest first, in one page. On a
   * restricted project they are the members and viewers who can see it.
   * Needs the `admin` scope, or a session token of an `owner` or `admin`.
   *
   * @param projectId - The project's `id`.
   * @returns Await it for the page, or iterate it with `for await`.
   */
  listMembers(projectId: string, options: RequestOptions = {}): PagePromise<ProjectMember> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/projects/{project_id}/members", {
        params: { path: { project_id: pathId(projectId, "projectId") } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Adds a person of the account to the project. Adding a person who is
   * already there returns their row, so the call is safe to repeat. Needs
   * the `admin` scope, or a session token of an `owner` or `admin`.
   *
   * @param projectId - The project's `id`.
   * @param userId - The person's user id.
   * @returns The person's row in the project.
   * @throws {NotFoundError} With `code` `member_not_found` when the user id is not a person in the account.
   */
  async addMember(projectId: string, userId: string, options: RequestOptions = {}): Promise<WithRequestID<ProjectMember>> {
    const { data } = await this.#core.api.PUT("/v1/projects/{project_id}/members/{user_id}", {
      params: { path: { project_id: pathId(projectId, "projectId"), user_id: pathId(userId, "userId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Removes a person from the project, and revokes the keys they minted in
   * it as a `member` or `viewer`. Needs the `admin` scope, or a session token
   * of an `owner` or `admin`. Safe to repeat.
   *
   * @param projectId - The project's `id`.
   * @param userId - The person's user id.
   */
  async removeMember(projectId: string, userId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/projects/{project_id}/members/{user_id}", {
      params: { path: { project_id: pathId(projectId, "projectId"), user_id: pathId(userId, "userId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Reads the project's alert preferences catalog, channel masters, destination
   * readiness, and effective delivery states.
   *
   * Needs the `admin` scope, or a dashboard session of `viewer` or above.
   *
   * @param projectId - The project's `id`.
   */
  async getAlertPreferences(projectId: string, options: RequestOptions = {}): Promise<WithRequestID<ProjectAlertPreferences>> {
    const { data } = await this.#core.api.GET("/v1/projects/{project_id}/alert-preferences", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Replaces the project's email and webhook master switches and sparse set of
   * per-event alert overrides. Omitted events revert to catalog defaults. Safe
   * to repeat with the same `revision`.
   *
   * Needs the `admin` scope, or a dashboard session of `admin` or `owner`.
   *
   * @param projectId - The project's `id`.
   * @param body - The current `revision`, `channels`, and sparse `overrides`.
   */
  async setAlertPreferences(
    projectId: string,
    body: ProjectAlertPreferencesWrite,
    options: RequestOptions = {},
  ): Promise<WithRequestID<ProjectAlertPreferences>> {
    const { data } = await this.#core.api.PUT("/v1/projects/{project_id}/alert-preferences", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
