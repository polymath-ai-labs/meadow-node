import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { Member, MemberUpdate } from "../types.js";

/**
 * `/v1/members`: the people in the account. Every call needs a session
 * token (`sessionToken`): an API key gets 403 `scope_missing`.
 */
export class Members {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** Every person in the account with their role, in one page. Needs a session token. */
  list(options: RequestOptions = {}): PagePromise<Member> {
    const page = async (): Promise<CursorPage<Member>> => {
      const { data } = await this.#core.api.GET("/v1/members", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page());
  }

  /**
   * Sets a person's role. A lower role revokes the keys the person minted
   * that the new role could not mint. Needs a session token of an `owner`.
   * The last owner cannot be given a lower role (409 `last_owner`).
   */
  async update(userId: string, body: MemberUpdate, options: RequestOptions = {}): Promise<WithRequestID<Member>> {
    const { data } = await this.#core.api.PATCH("/v1/members/{user_id}", {
      params: { path: { user_id: pathId(userId, "userId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Removes a person from the account and revokes every key they minted.
   * Needs a session token of an `owner`, or of the person themselves, which
   * is how a person leaves.
   */
  async remove(userId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/members/{user_id}", {
      params: { path: { user_id: pathId(userId, "userId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
