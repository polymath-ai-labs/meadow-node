import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import { protect } from "../protect.js";
import type { CreatedKey, Key, KeyCreate, KeyListParams, KeyRotate, KeyUpdate, RotatedKey } from "../types.js";

/**
 * `/v1/keys` and `/v1/key`: API keys. Reach it as `client.keys`.
 *
 * A key's `secret` comes back only from `create` and `rotate`. It is a
 * readable field that `console.log` and `JSON.stringify` show as
 * `[redacted]`: copy it out explicitly to store it.
 */
export class Keys {
  readonly #core: Core;

  /** The client builds this group. Use `client.keys`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Mints a key. The call carries an `Idempotency-Key`, and is still sent
   * once on a 5xx or a lost connection. A 429 is retried.
   *
   * @param body - The key's `name`, `project_id`, `scopes` and limits.
   *   `limit` caps model calls and machines together. `model_limit` and
   *   `machine_limit` each cap one kind of spend inside it, and share its
   *   `limit_reset`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The key with its `secret`, which no other call returns.
   *
   * @example
   * ```ts
   * const key = await client.keys.create({ name: "ci", project_id: projectId, scopes: ["machines"], model_limit: 20, machine_limit: 50 });
   * await saveSecret(key.secret); // store it now: it is not shown again
   * ```
   */
  async create(body: KeyCreate, options: RequestOptions = {}): Promise<WithRequestID<CreatedKey>> {
    const { data } = await this.#core.api.POST("/v1/keys", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(protect(data as CreatedKey));
  }

  /**
   * Lists keys. No key in the list carries its secret.
   *
   * @param params - Filters such as `project_id`, `source`, `include_revoked` and `include_expired`, plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every key.
   */
  list(params: KeyListParams = {}, options: RequestOptions = {}): PagePromise<Key> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/keys", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads a key, without its secret.
   *
   * @param keyId - The key's `id`.
   * @throws {NotFoundError} When the key does not exist.
   */
  async get(keyId: string, options: RequestOptions = {}): Promise<WithRequestID<Key>> {
    const { data } = await this.#core.api.GET("/v1/keys/{key_id}", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Reads the key this client sends, without its secret.
   *
   * @example
   * ```ts
   * const key = await client.keys.getCurrent();
   * console.log(key.name, key._request_id);
   * ```
   */
  async getCurrent(options: RequestOptions = {}): Promise<WithRequestID<Key>> {
    const { data } = await this.#core.api.GET("/v1/key", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /**
   * Changes a key's name, scopes or limits, `model_limit` and
   * `machine_limit` included. Safe to repeat.
   *
   * @param keyId - The key's `id`.
   * @param body - The fields to change.
   * @returns The key as stored.
   */
  async update(keyId: string, body: KeyUpdate, options: RequestOptions = {}): Promise<WithRequestID<Key>> {
    const { data } = await this.#core.api.PATCH("/v1/keys/{key_id}", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Gives the key a new secret and keeps its id, limits, counters and child
   * keys. It carries an `Idempotency-Key` (none of its own with a session
   * token), as `create` does. Sent once on a 5xx or a lost connection: a
   * retry would rotate again and end the secret this call made.
   *
   * @param keyId - The key's `id`.
   * @param body - `grace_period_seconds` keeps the old secret working that long.
   * @returns The key with its new `secret`, which no other call returns.
   */
  async rotate(keyId: string, body: KeyRotate = {}, options: RequestOptions = {}): Promise<WithRequestID<RotatedKey>> {
    const { data } = await this.#core.api.POST("/v1/keys/{key_id}/rotate", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(protect(data!));
  }

  /**
   * Revokes a key. Safe to repeat.
   *
   * @param keyId - The key's `id`.
   */
  async revoke(keyId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/keys/{key_id}", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
