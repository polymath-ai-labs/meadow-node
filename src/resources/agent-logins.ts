import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { UserAgentLogin, UserAgentLoginCodeSubmit, UserAgentLoginStart } from "../types.js";

/**
 * `/v1/agent-logins`: user-level coding agent sign-in flows without a running
 * machine. Reach it as `client.agentLogins`.
 *
 * Every call needs a session token (`sessionToken`) of an account member,
 * admin or owner, and the `agent-sign-ins` feature flag. API keys cannot call
 * these routes.
 */
export class AgentLogins {
  readonly #core: Core;

  /** The client builds this group. Use `client.agentLogins`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Starts a short-lived personal coding agent sign-in for your user profile.
   * Sent once on a 5xx, a timeout or a lost connection.
   *
   * @param body - `agent` (`codex` or `claude-code`), `name` and optional `replace`.
   * @returns The sign-in attempt, including `verification_url` and `user_code` when starting.
   */
  async start(body: UserAgentLoginStart, options: RequestOptions = {}): Promise<WithRequestID<UserAgentLogin>> {
    const { data } = await this.#core.api.POST("/v1/agent-logins", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Reads the current status of a user-level coding agent sign-in attempt.
   * Wait at least `interval_seconds` from the previous reply before polling again.
   *
   * @param loginId - The attempt id returned by `start`.
   * @returns The attempt status without stored credentials.
   */
  async get(loginId: string, options: RequestOptions = {}): Promise<WithRequestID<UserAgentLogin>> {
    const { data } = await this.#core.api.GET("/v1/agent-logins/{login_id}", {
      params: { path: { login_id: pathId(loginId, "loginId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Cancels a pending user-level coding agent sign-in attempt. A previously
   * stored sign-in stays in place. Safe to repeat.
   *
   * @param loginId - The attempt id returned by `start`.
   * @returns The cancelled attempt without stored credentials.
   */
  async cancel(loginId: string, options: RequestOptions = {}): Promise<WithRequestID<UserAgentLogin>> {
    const { data } = await this.#core.api.DELETE("/v1/agent-logins/{login_id}", {
      params: { path: { login_id: pathId(loginId, "loginId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Submits the authorization code to complete a user-level Claude Code
   * sign-in. Sent once on a 5xx, a timeout or a lost connection: check the
   * attempt with `get` if a reply is lost.
   *
   * @param loginId - The attempt id returned by `start`.
   * @param body - `code`, the single-use authorization code (with state suffix when supplied).
   * @returns The updated sign-in attempt without stored credentials.
   */
  async submitCode(loginId: string, body: UserAgentLoginCodeSubmit, options: RequestOptions = {}): Promise<WithRequestID<UserAgentLogin>> {
    const { data } = await this.#core.api.POST("/v1/agent-logins/{login_id}/code", {
      params: { path: { login_id: pathId(loginId, "loginId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }
}
