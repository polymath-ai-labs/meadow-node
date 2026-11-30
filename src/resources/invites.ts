import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { Invite, InviteCreate, InviteLink, Membership } from "../types.js";

/**
 * `/v1/invites` and `/v1/invite-links`. Every call but `getLink` needs a
 * session token (`sessionToken`): an API key gets 403 `scope_missing`.
 */
export class Invites {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /** The open invites of the account, oldest first, in one page. Needs a session token. */
  list(options: RequestOptions = {}): PagePromise<Invite> {
    const page = async (): Promise<CursorPage<Invite>> => {
      const { data } = await this.#core.api.GET("/v1/invites", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page());
  }

  /**
   * Invites an email address with a role, for 7 days. Meadow sends no
   * email. Needs a session token of an `owner`. Sent once on a 5xx or a lost
   * connection: list the invites before you send it again.
   */
  async create(body: InviteCreate, options: RequestOptions = {}): Promise<WithRequestID<Invite>> {
    const { data } = await this.#core.api.POST("/v1/invites", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /** Revokes an open invite. Needs a session token of an `owner`. */
  async revoke(inviteId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/invites/{invite_id}", {
      params: { path: { invite_id: pathId(inviteId, "inviteId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Joins the signed-in person to the invite's account. Needs a session token
   * whose verified email is the invited address. Sent once on a 5xx or a
   * lost connection: read `me.get()` before you send it again.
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
   * no key; the client sends none on this call. An unknown, used, revoked or
   * expired token is 404 `invite_not_found`.
   */
  async getLink(token: string, options: RequestOptions = {}): Promise<WithRequestID<InviteLink>> {
    const { data } = await this.#core.api.GET("/v1/invite-links/{token}", {
      params: { path: { token: pathId(token, "token") } },
      fetch: this.#core.fetchFor({ ...options, safe: true, noCredential: true }),
    });
    return withRequestID(data!);
  }
}
