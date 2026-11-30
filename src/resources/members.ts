import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type { Member, MemberUpdate } from "../types.js";

/**
 * `/v1/members`: the people in the account. Reach it as `client.members`.
 *
 * Every call needs a session token (`sessionToken`): an API key gets 403
 * `scope_missing`. Every call is safe to repeat.
 */
export class Members {
  readonly #core: Core;

  /** The client builds this group. Use `client.members`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists every person in the account with their role, in one page.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<Member> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/members", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return data!;
    });
  }

  /**
   * Sets a person's role. A lower role revokes the keys the person minted
   * that the new role could not mint. Needs a session token of an `owner`.
   *
   * @param userId - The person's user id.
   * @param body - The new `role`.
   * @returns The person with the new role.
   * @throws {ConflictError} With `code` `last_owner` when the last owner would get a lower role.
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
   *
   * @param userId - The person's user id.
   */
  async remove(userId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/members/{user_id}", {
      params: { path: { user_id: pathId(userId, "userId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
