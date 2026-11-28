import type { Core, RequestOptions } from "../core.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { AuditLog, AuditLogListParams } from "../types.js";

/** `/v1/audit-logs`: changes made through the API, newest first. */
export class AuditLogs {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** Lists entries. Filter by `type`, `project_id` or `actor_key_id`. Iterate with `for await` for every entry. */
  list(params: AuditLogListParams = {}, options: RequestOptions = {}): PagePromise<AuditLog> {
    const page = async (cursor?: string): Promise<CursorPage<AuditLog>> => {
      const { data } = await this.#core.api.GET("/v1/audit-logs", {
        params: { query: { ...params, ...(cursor !== undefined && { cursor }) } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page(params.cursor));
  }
}
