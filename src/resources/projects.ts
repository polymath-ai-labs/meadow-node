import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { CursorPage, PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { components } from "../generated/schema.js";
import type { Project, ProjectCreate, ProjectMember, ProjectUpdate } from "../types.js";

/** `/v1/projects` */
export class Projects {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a project. `webhook_secret` is a readable field that does not
   * print. Sent once on a 5xx or a lost connection: a retry could make a
   * second project.
   */
  async create(body: ProjectCreate, options: RequestOptions = {}): Promise<WithRequestID<Project>> {
    const { data } = await this.#core.api.POST("/v1/projects", {
      body: body as unknown as components["schemas"]["ProjectCreate"],
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(protect(data!));
  }

  /** Every project, in one page. */
  list(options: RequestOptions = {}): PagePromise<Project> {
    const page = async (): Promise<CursorPage<Project>> => {
      const { data } = await this.#core.api.GET("/v1/projects", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return new CursorPage(protect(data!), page);
    };
    return new PagePromise(() => page());
  }

  async get(projectId: string, options: RequestOptions = {}): Promise<WithRequestID<Project>> {
    const { data } = await this.#core.api.GET("/v1/projects/{project_id}", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Changes a project. With `rotate_webhook_secret: true` the new
   * `webhook_secret` is in this response only, and the call is sent once on
   * a 5xx or a lost connection, because a retry would rotate again.
   */
  async update(projectId: string, body: ProjectUpdate, options: RequestOptions = {}): Promise<WithRequestID<Project>> {
    const { data } = await this.#core.api.PATCH("/v1/projects/{project_id}", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: body.rotate_webhook_secret !== true }),
    });
    return withRequestID(protect(data!));
  }

  async delete(projectId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/projects/{project_id}", {
      params: { path: { project_id: pathId(projectId, "projectId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * The people added to the project, oldest first, in one page. On a
   * restricted project they are the members and viewers who can see it.
   * Needs the `admin` scope, or a session token of an `owner` or `admin`.
   */
  listMembers(projectId: string, options: RequestOptions = {}): PagePromise<ProjectMember> {
    const page = async (): Promise<CursorPage<ProjectMember>> => {
      const { data } = await this.#core.api.GET("/v1/projects/{project_id}/members", {
        params: { path: { project_id: pathId(projectId, "projectId") } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page());
  }

  /**
   * Adds a person of the account to the project. Adding a person who is
   * already there returns their row. A user id that is not a person in the
   * account is 404 `member_not_found`. Needs the `admin` scope, or a session
   * token of an `owner` or `admin`.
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
   * of an `owner` or `admin`.
   */
  async removeMember(projectId: string, userId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/projects/{project_id}/members/{user_id}", {
      params: { path: { project_id: pathId(projectId, "projectId"), user_id: pathId(userId, "userId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
