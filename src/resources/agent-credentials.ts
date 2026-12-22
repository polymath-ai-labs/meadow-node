import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { Agent, AgentCredential, AgentCredentialPatch, AgentCredentialPut } from "../types.js";

/**
 * `/v1/agent-credentials`: the agent sign-ins a project stores, so a
 * machine created with `agent` runs Codex or Claude Code on your own plan.
 * Reach it as `client.agentCredentials`. Every call needs the `admin`
 * scope, acts on the project in context, and is safe to repeat. No call
 * returns a stored sign-in: `last4` shows its last four characters.
 *
 * A `codex` sign-in is always named `default`. A project stores up to 20
 * `claude-code` sign-ins, each under a name, and each belongs to the person
 * who stored it.
 */
export class AgentCredentials {
  readonly #core: Core;

  /** The client builds this group. Use `client.agentCredentials`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists the stored sign-ins, in one page, sorted by agent and then name.
   *
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(options: RequestOptions = {}): PagePromise<AgentCredential> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/agent-credentials", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
      return data!;
    });
  }

  /**
   * Stores a sign-in, encrypted, in place of any earlier one with the same
   * name. Machines that already started keep the copy they were given.
   *
   * @param agent - `codex` or `claude-code`.
   * @param body - `credential`: for `codex` the content of the `auth.json`
   *   that `codex login` writes, for `claude-code` the token that
   *   `claude setup-token` prints. `name` stores it under that name; left
   *   out, the call acts on the sign-in named `default`.
   * @returns The stored sign-in, without the credential.
   * @throws {BadRequestError} With `code` `agent_sign_in_limit_reached` for a 21st `claude-code` sign-in.
   * @throws {PermissionDeniedError} With `code` `agent_sign_in_not_yours` when the name holds another person's sign-in.
   *
   * @example
   * ```ts
   * await client.agentCredentials.put("claude-code", { credential: process.env.CLAUDE_CODE_TOKEN!, name: "experts" });
   * ```
   */
  async put(agent: Agent, body: AgentCredentialPut, options: RequestOptions = {}): Promise<WithRequestID<AgentCredential>> {
    // The API's body takes `credential` alone; `name` goes in the path.
    const { name, ...put } = body;
    const agentPath = pathId(agent, "agent") as Agent;
    const fetch = this.#core.fetchFor({ ...options, safe: !put.create_only && !put.expected_updated_at });
    if (name === undefined) {
      const { data } = await this.#core.api.PUT("/v1/agent-credentials/{agent}", { params: { path: { agent: agentPath } }, body: put, fetch });
      return withRequestID(protect(data!));
    }
    const { data } = await this.#core.api.PUT("/v1/agent-credentials/{agent}/{name}", {
      params: { path: { agent: agentPath, name: pathId(name, "name") } },
      body: put,
      fetch,
    });
    return withRequestID(protect(data!));
  }

  /**
   * Renames one of your stored user-level coding agent sign-ins in place
   * without changing its id or re-encrypting its credential. Sent once on a
   * 5xx, a timeout or a lost connection, because a retry after a rename would
   * find nothing at the old name.
   *
   * @param agent - `codex`, `claude-code` or `antigravity`.
   * @param name - The sign-in's current name.
   * @param body - The new `name`, and optionally `expected_updated_at`.
   * @returns The renamed sign-in, without the credential.
   * @throws {NotFoundError} When no sign-in with this name belongs to you.
   * @throws {ConflictError} When the target name is taken or `expected_updated_at` does not match.
   */
  async rename(agent: Agent, name: string, body: AgentCredentialPatch, options: RequestOptions = {}): Promise<WithRequestID<AgentCredential>> {
    const { data } = await this.#core.api.PATCH("/v1/agent-credentials/{agent}/{name}", {
      params: { path: { agent: pathId(agent, "agent") as Agent, name: pathId(name, "name") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Deletes a stored sign-in. New machines with this agent are refused once
   * the project stores none; machines that already started keep their copy
   * until they end.
   *
   * @param agent - `codex` or `claude-code`.
   * @param params - `name`, the sign-in's name. Left out, the call deletes the sign-in named `default`.
   * @throws {NotFoundError} When the project stores no such sign-in.
   */
  async delete(agent: Agent, params: { name?: string } = {}, options: RequestOptions = {}): Promise<void> {
    const agentPath = pathId(agent, "agent") as Agent;
    const fetch = this.#core.fetchFor({ ...options, safe: true });
    if (params.name === undefined) {
      await this.#core.api.DELETE("/v1/agent-credentials/{agent}", { params: { path: { agent: agentPath } }, fetch });
      return;
    }
    await this.#core.api.DELETE("/v1/agent-credentials/{agent}/{name}", {
      params: { path: { agent: agentPath, name: pathId(params.name, "name") } },
      fetch,
    });
  }
}
