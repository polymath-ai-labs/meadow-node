import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { snapshotStateError, snapshotWaitTimeoutError } from "../errors.js";
import { pathId } from "../ids.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import type { Snapshot, SnapshotListParams } from "../types.js";
import { poll, type WaitOptions } from "./wait.js";

/** How long `waitReady` waits unless `timeout` is set: 10 minutes. */
const WAIT_READY_TIMEOUT_MS = 600_000;
/** How often `waitReady` polls unless `interval` is set: every second. */
const WAIT_READY_INTERVAL_MS = 1000;

/**
 * Statuses from which a snapshot does not become `ready`, so `waitReady`
 * stops with an error. `creating`, and any status this SDK does not know,
 * polls again.
 */
const NOT_READY_STATUSES: ReadonlySet<string> = new Set(["failed", "deleting", "deleted"]);

/**
 * `/v1/snapshots`: the snapshots of the project. Take one with
 * `client.sandboxes.snapshot`, and start sandboxes from it with
 * `snapshot_id`. Reach it as `client.snapshots`.
 *
 * Every method that takes an id throws `MeadowError` before it sends
 * anything when the id is not valid. A status outside 2xx throws the
 * `APIStatusError` subclass for it.
 */
export class Snapshots {
  readonly #core: Core;

  /** The client builds this group. Use `client.snapshots`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists the project's snapshots, newest first.
   *
   * @param params - `sandbox_id` keeps the snapshots of one sandbox, plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every snapshot.
   */
  list(params: SnapshotListParams = {}, options: RequestOptions = {}): PagePromise<Snapshot> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/snapshots", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads a snapshot.
   *
   * @param snapshotId - The snapshot's `id`.
   * @throws {NotFoundError} When the snapshot does not exist, expired or was deleted.
   */
  async get(snapshotId: string, options: RequestOptions = {}): Promise<WithRequestID<Snapshot>> {
    const { data } = await this.#core.api.GET("/v1/snapshots/{snapshot_id}", {
      params: { path: { snapshot_id: pathId(snapshotId, "snapshotId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes a snapshot at its provider. Sandboxes started from it keep
   * running. Safe to repeat.
   *
   * @param snapshotId - The snapshot's `id`.
   * @returns `null` when the provider copy is gone (204); else the snapshot,
   *   `deleting` while the provider still deletes it (202), or with
   *   `vendor_copies_may_remain` naming a provider that keeps a copy until
   *   its `expires_at` (200).
   */
  async delete(snapshotId: string, options: RequestOptions = {}): Promise<WithRequestID<Snapshot> | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/snapshots/{snapshot_id}", {
      params: { path: { snapshot_id: pathId(snapshotId, "snapshotId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 204 || !data ? null : withRequestID(data);
  }

  /**
   * Polls until the snapshot is `ready`. `timeout` bounds the whole wait, as
   * in `sandboxes.waitRunning`. `creating` and any status this SDK does not
   * know poll again, since the API can add statuses.
   *
   * @param snapshotId - The snapshot's `id`.
   * @param options - `timeout` (10 minutes), `interval` (1 second) and `signal`.
   * @returns The ready snapshot.
   * @throws {MeadowError} "The snapshot is failed: ..." when it becomes
   *   `failed`, `deleting` or `deleted`, and "The snapshot was
   *   still creating when the wait ended." (naming the last status read)
   *   when `timeout` runs out.
   * @throws {NotFoundError} When the snapshot does not exist or is gone.
   * @throws {APIUserAbortError} When `signal` aborts.
   *
   * @example
   * ```ts
   * const snapshot = await client.sandboxes.snapshot(sandboxId);
   * const ready = await client.snapshots.waitReady(snapshot.id, { timeout: 120_000 });
   * console.log(ready.status);
   * ```
   */
  async waitReady(snapshotId: string, options: WaitOptions = {}): Promise<WithRequestID<Snapshot>> {
    return poll({
      core: this.#core,
      options,
      defaultTimeout: WAIT_READY_TIMEOUT_MS,
      defaultInterval: WAIT_READY_INTERVAL_MS,
      names: { timeout: "waitReady timeout", interval: "waitReady interval" },
      read: (o) => this.get(snapshotId, o),
      done: (snapshot) => {
        const status: string = snapshot.status;
        if (status === "ready") return true;
        if (NOT_READY_STATUSES.has(status)) throw snapshotStateError(status, snapshot.error);
        return false;
      },
      timedOut: (last) => snapshotWaitTimeoutError(last?.status),
    });
  }
}
