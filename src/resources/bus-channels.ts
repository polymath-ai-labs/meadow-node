import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import { onePageList, type PagePromise } from "../pagination.js";
import type {
  BusChannel,
  BusChannelCreate,
  BusChannelListParams,
  BusChannelMessageCreate,
  BusChannelMessageListParams,
  BusMessage,
} from "../types.js";

/**
 * `/v1/bus/channels`: project-scoped bus channels for sending messages across
 * machines. Reach it as `client.busChannels`.
 *
 * Calls need the `machines` scope (or a signed-in project member). Keys issued
 * to a machine and keys with `machine_scope: "own"` cannot access project
 * channels.
 */
export class BusChannels {
  readonly #core: Core;

  /** The client builds this group. Use `client.busChannels`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a named bus channel in the caller's project. Sent once on a 5xx,
   * a timeout or a lost connection.
   *
   * @param body - The channel `name`, 1 to 63 of `a-z`, `0-9`, `_` and `-`,
   *   starting with a letter or digit.
   * @returns The created channel.
   * @throws {ConflictError} When the project already has a channel with this name.
   *
   * @example
   * ```ts
   * const channel = await client.busChannels.create({ name: "builds" });
   * console.log(channel.id, channel.name);
   * ```
   */
  async create(body: BusChannelCreate, options: RequestOptions = {}): Promise<WithRequestID<BusChannel>> {
    const { data } = await this.#core.api.POST("/v1/bus/channels", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /**
   * Lists the project's bus channels, ordered by name, in one page.
   *
   * @param params - `limit` (1 to 100, default 100).
   * @returns Await it for the page, or iterate it with `for await`.
   */
  list(params: BusChannelListParams = {}, options: RequestOptions = {}): PagePromise<BusChannel> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/bus/channels", {
        params: { query: params },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Deletes a project bus channel and its messages, freeing the channel slot.
   * Copies already delivered to machine inboxes stay there. Safe to repeat.
   *
   * @param channel - The channel name.
   * @throws {NotFoundError} With `code` `bus_channel_not_found` when the channel does not exist.
   */
  async delete(channel: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/bus/channels/{channel}", {
      params: { path: { channel: pathId(channel, "channel") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Posts a message to a project bus channel and fans out inbox deliveries for
   * `@<machine-name>`, `@<machine-id>` and `@here` mentions.
   *
   * The call carries an `Idempotency-Key` under an API key so retries return
   * the original post without repeating delivery. Under a session token with
   * no caller key it is sent once.
   *
   * @param channel - The channel name.
   * @param body - `body`, and optionally `sender` and `ttl_seconds`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The posted message and the ids of machines that received inbox deliveries.
   */
  async postMessage(channel: string, body: BusChannelMessageCreate, options: RequestOptions = {}): Promise<WithRequestID<BusMessage>> {
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/bus/channels/{channel}/messages", {
      params: { path: { channel: pathId(channel, "channel") } },
      body,
      fetch: this.#core.fetchFor({
        ...options,
        safe: idempotencyKey !== undefined,
        idempotencyKey,
      }),
    });
    return withRequestID(data!);
  }

  /**
   * Reads non-expired messages from a project bus channel, newest first, in one page.
   *
   * @param channel - The channel name.
   * @param params - `limit` (1 to 200, default 50).
   * @returns Await it for the page, or iterate it with `for await`.
   */
  listMessages(channel: string, params: BusChannelMessageListParams = {}, options: RequestOptions = {}): PagePromise<BusMessage> {
    return onePageList(async () => {
      const { data } = await this.#core.api.GET("/v1/bus/channels/{channel}/messages", {
        params: { path: { channel: pathId(channel, "channel") }, query: params },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }
}
