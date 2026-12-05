import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import type { Volume, VolumeCreate, VolumeFork, VolumeListParams } from "../types.js";

/**
 * `/v1/volumes`: named storage that outlives a sandbox. Mount a volume with
 * `volumes: [{ id, path }]` on `sandboxes.create`; one sandbox writes files
 * to it, and the next sandbox that mounts it reads them. Reach it as
 * `client.volumes`.
 *
 * The first create that mounts a volume binds it to one provider and one
 * provider key. Every later create that mounts it runs only there, with no
 * fallback to another provider. A snapshot of a sandbox does not include its
 * volumes.
 *
 * Every method that takes an id throws `MeadowError` before it sends
 * anything when the id is not valid. A status outside 2xx throws the
 * `APIStatusError` subclass for it.
 */
export class Volumes {
  readonly #core: Core;

  /** The client builds this group. Use `client.volumes`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a volume. It has no provider yet (`status` `unbound`), and
   * creating it calls no provider.
   *
   * The call carries an `Idempotency-Key`, and the same key goes with every
   * retry, so a retry returns the first volume. A session token sends no key
   * of its own, and then the call is sent once.
   *
   * @param body - `name`, 1 to 64 characters, unique in the project among volumes that are not deleted.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The volume, `unbound`.
   * @throws {ConflictError} When another volume in the project has the name.
   *
   * @example
   * ```ts
   * const volume = await client.volumes.create({ name: "pip-cache" });
   * await using sandbox = await client.sandboxes.create({ volumes: [{ id: volume.id, path: "/data" }], wait: true });
   * ```
   */
  async create(body: VolumeCreate, options: RequestOptions = {}): Promise<WithRequestID<Volume>> {
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/volumes", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: idempotencyKey !== undefined, idempotencyKey }),
    });
    return withRequestID(data!);
  }

  /**
   * Lists the project's volumes, newest first.
   *
   * @param params - `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every volume.
   */
  list(params: VolumeListParams = {}, options: RequestOptions = {}): PagePromise<Volume> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/volumes", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads a volume.
   *
   * @param volumeId - The volume's `id`.
   * @throws {NotFoundError} When the volume does not exist or was deleted.
   */
  async get(volumeId: string, options: RequestOptions = {}): Promise<WithRequestID<Volume>> {
    const { data } = await this.#core.api.GET("/v1/volumes/{volume_id}", {
      params: { path: { volume_id: pathId(volumeId, "volumeId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes a volume and its files at the provider. Safe to repeat.
   *
   * @param volumeId - The volume's `id`.
   * @returns `null` when it is deleted (204), or the volume in `deleting`
   *   while the provider delete is still under way (202): Meadow keeps trying
   *   in the background.
   * @throws {ConflictError} When a sandbox that has not ended mounts it,
   *   including one that is `creating` or `paused`. Delete the sandbox first.
   */
  async delete(volumeId: string, options: RequestOptions = {}): Promise<WithRequestID<Volume> | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/volumes/{volume_id}", {
      params: { path: { volume_id: pathId(volumeId, "volumeId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 204 || !data ? null : withRequestID(data);
  }

  /**
   * Copies a volume into a new one with its own name. The call carries an
   * `Idempotency-Key`, so a retry cannot make a second copy. The
   * `sandbox-volume-advanced` feature may be off for the account.
   */
  async fork(volumeId: string, body: VolumeFork, options: RequestOptions = {}): Promise<WithRequestID<Volume>> {
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/volumes/{volume_id}/fork", {
      params: { path: { volume_id: pathId(volumeId, "volumeId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: idempotencyKey !== undefined, idempotencyKey }),
    });
    return withRequestID(data!);
  }
}
