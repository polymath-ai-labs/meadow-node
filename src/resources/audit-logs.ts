import type { Core, RequestOptions } from "../core.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import type { AuditLog, AuditLogListParams } from "../types.js";

/** `/v1/audit-logs`: changes made through the API, newest first. Reach it as `client.auditLogs`. */
export class AuditLogs {
  readonly #core: Core;

  /** The client builds this group. Use `client.auditLogs`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists audit log entries, newest first.
   *
   * @param params - Filters (`type`, `project_id`, `actor_key_id`), plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every entry.
   *
   * @example
   * ```ts
   * for await (const entry of client.auditLogs.list({ project_id: projectId })) {
   *   console.log(entry.effective_at, entry.type);
   * }
   * ```
   */
  list(params: AuditLogListParams = {}, options: RequestOptions = {}): PagePromise<AuditLog> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/audit-logs", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }
}
