import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { CursorPage, PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import type { CreatedKey, Key, KeyCreate, KeyListParams, KeyRotate, KeyUpdate, RotatedKey } from "../types.js";

/** `/v1/keys` and `/v1/key` */
export class Keys {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Mints a key. The `secret` is in this response only: a readable field
   * that does not print. Sent once on a 5xx or a lost connection.
   */
  async create(body: KeyCreate, options: RequestOptions = {}): Promise<WithRequestID<CreatedKey>> {
    const { data } = await this.#core.api.POST("/v1/keys", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(protect(data as CreatedKey));
  }

  list(params: KeyListParams = {}, options: RequestOptions = {}): PagePromise<Key> {
    const page = async (cursor?: string): Promise<CursorPage<Key>> => {
      const { data } = await this.#core.api.GET("/v1/keys", {
        params: { query: { ...params, ...(cursor !== undefined && { cursor }) } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page(params.cursor));
  }

  async get(keyId: string, options: RequestOptions = {}): Promise<WithRequestID<Key>> {
    const { data } = await this.#core.api.GET("/v1/keys/{key_id}", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** The key this client sends. */
  async getCurrent(options: RequestOptions = {}): Promise<WithRequestID<Key>> {
    const { data } = await this.#core.api.GET("/v1/key", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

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
   * keys. The new `secret` is in this response only. `grace_period_seconds`
   * keeps the old secret working that long. It sends an `Idempotency-Key`
   * (none with a session token), as `create` does. Sent once on a 5xx or a
   * lost connection: a retry would rotate again and end the secret this call
   * made.
   */
  async rotate(keyId: string, body: KeyRotate = {}, options: RequestOptions = {}): Promise<WithRequestID<RotatedKey>> {
    const { data } = await this.#core.api.POST("/v1/keys/{key_id}/rotate", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(protect(data!));
  }

  /** Revokes a key. Safe to repeat. */
  async revoke(keyId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/keys/{key_id}", {
      params: { path: { key_id: pathId(keyId, "keyId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
