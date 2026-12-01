import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type { Invite, InviteCreate, InviteLink, Membership } from "../types.js";

/**
 * `/v1/invites` and `/v1/invite-links`: invites to the account. Reach it as
 * `client.invites`.
 *
 * Every call but `getLink` needs a session token (`sessionToken`): an API
 * key gets 403 `scope_missing`.
 */
export class Invites {
  readonly #core: Core;

  /** The client builds this group. Use `client.invites`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists the open invites of the account, oldest first, in one page. Needs a session token.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<Invite> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/invites", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return data!;
    });
  }

  /**
   * Invites an email address with a role, for 7 days. Meadow emails the
   * invite after it is saved; `email_status` says what happened, and the
   * email never makes the invite fail. Needs a session token of an
   * `owner`. Sent once on a 5xx or a lost connection: list the invites before
   * you send it again.
   *
   * @param body - The `email` and the `role`.
   * @returns The invite.
   */
  async create(body: InviteCreate, options: RequestOptions = {}): Promise<WithRequestID<Invite>> {
    const { data } = await this.#core.api.POST("/v1/invites", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Revokes an open invite. Needs a session token of an `owner`. Safe to repeat.
   *
   * @param inviteId - The invite's `id`.
   */
  async revoke(inviteId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/invites/{invite_id}", {
      params: { path: { invite_id: pathId(inviteId, "inviteId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Emails an open invite to its address again. The link and the expiry stay
   * the same. Needs a session token of an `owner`. Sent once on a 5xx or a
   * lost connection: list the invites before you send it again.
   *
   * @param inviteId - The invite's `id`.
   * @returns The invite with the new `email_status`.
   * @throws {RateLimitError} With `code` `invite_email_rate_limited` when the
   *   invite or the account has had too many emails.
   * @throws {ConflictError} With `code` `invite_email_pending` while an email
   *   for the invite is still being sent.
   */
  async resend(inviteId: string, options: RequestOptions = {}): Promise<WithRequestID<Invite>> {
    const { data } = await this.#core.api.POST("/v1/invites/{invite_id}/resend", {
      params: { path: { invite_id: pathId(inviteId, "inviteId") } },
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Joins the signed-in person to the invite's account. Needs a session token
   * whose verified email is the invited address. Sent once on a 5xx or a
   * lost connection: read `me.get()` before you send it again.
   *
   * @param inviteId - The invite's `id`.
   * @returns The person's new membership.
   */
  async accept(inviteId: string, options: RequestOptions = {}): Promise<WithRequestID<Membership>> {
    const { data } = await this.#core.api.POST("/v1/invites/{invite_id}/accept", {
      params: { path: { invite_id: pathId(inviteId, "inviteId") } },
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Reads an open invite from its link: the account's name, the role, the
   * address with all but its first letter hidden, and when it expires. Needs
   * no credential; the client sends none on this call.
   *
   * @param token - The token from the invite's link.
   * @throws {NotFoundError} With `code` `invite_not_found` when the token is unknown, used, revoked or expired.
   */
  async getLink(token: string, options: RequestOptions = {}): Promise<WithRequestID<InviteLink>> {
    const { data } = await this.#core.api.GET("/v1/invite-links/{token}", {
      params: { path: { token: pathId(token, "token") } },
      fetch: this.#core.fetchFor({ ...options, safe: true, noCredential: true }),
    });
    return withRequestID(data!);
  }
}
