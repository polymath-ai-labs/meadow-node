import { type Core, type RequestOptions, type WithRequestID, setRequestID, withRequestID } from "../core.js";
import { bufferedJSON } from "../body.js";
import { pathId } from "../ids.js";
import { protect } from "../protect.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import type { BuildContext, Image, ImageBuildLogList, ImageBuildLogParams, ImageBuildProvider, ImageCreateParams, ImageListParams, ImageRegisterParams } from "../types.js";
import { FILE_TRANSFER_TIMEOUT_MS, serverWaitTimeout } from "./timeouts.js";

/** The server's default `wait_timeout_seconds` for an image create with `wait: true`. */
const CREATE_WAIT_SECONDS = 600;

/**
 * `/v1/images` and `/v1/build-contexts`: images built from a Dockerfile, and
 * images registered from a provider. Reach it as `client.images`.
 *
 * Every method that takes an id throws `MeadowError` before it sends
 * anything when the id is not valid. A status outside 2xx throws the
 * `APIStatusError` subclass for it.
 */
export class Images {
  readonly #core: Core;

  /** The client builds this group. Use `client.images`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Builds an image from a Dockerfile on each provider. To use an image that
   * already exists at a provider, call `register`. With
   * `wait: true` the call holds until the build ends, and its timeout becomes
   * `wait_timeout_seconds` (600 by default) plus 30 seconds.
   *
   * The call carries an `Idempotency-Key`. It is still sent once on a 5xx or
   * a lost connection: a failed create is not saved for replay, so a retry
   * could start a second build. A 429 is retried.
   *
   * @param params - The `dockerfile` text, a `build_context_id` for the local
   *   files it copies, registry login and build options, plus `wait` and
   *   `wait_timeout_seconds`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The image, `building` or, with `wait`, in its final state.
   *
   * @example
   * ```ts
   * const image = await client.images.create({
   *   dockerfile: "FROM python:3.12-slim\nRUN pip install --no-cache-dir httpx\n",
   *   wait: true,
   * });
   * console.log(image.id, image.status);
   * ```
   */
  async create(params: ImageCreateParams, options: RequestOptions = {}): Promise<WithRequestID<Image>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const timeout = options.timeout ?? (wait ? serverWaitTimeout(wait_timeout_seconds ?? CREATE_WAIT_SECONDS) : undefined);
    const { data } = await this.#core.api.POST("/v1/images", {
      params: { query: { wait, wait_timeout_seconds } },
      body,
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(data as Image);
  }

  /**
   * Registers images that already exist at providers, so sandboxes can
   * start from them with `image_id`: a Daytona snapshot name or id, a Modal
   * image id (`im-...`) or an E2B template. Meadow checks each one with the
   * project's provider key. The builds are `ready` at once, with
   * `registered: true`. The same references give the same image `id`, and a
   * repeated call returns it. A sandbox from a registered image runs only on
   * the providers it names. Deleting the image deletes only Meadow's record.
   *
   * The call carries an `Idempotency-Key`. It is still sent once on a 5xx or
   * a lost connection. A 429 is retried.
   *
   * @param params - `builds`, one `{ provider, provider_image_ref }` per
   *   provider (one or two), and an optional `name`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The image, with its builds `ready`.
   * @throws {BadRequestError} When a provider has no such image, or it is not ready.
   *
   * @example
   * ```ts
   * const image = await client.images.register({ builds: [{ provider: "modal", provider_image_ref: "im-0000000000000000000000" }] });
   * await using sandbox = await client.sandboxes.create({ image_id: image.id, wait: true });
   * ```
   */
  async register(params: ImageRegisterParams, options: RequestOptions = {}): Promise<WithRequestID<Image>> {
    const { data } = await this.#core.api.POST("/v1/images", {
      body: params,
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(data as Image);
  }

  /**
   * Lists images, newest first.
   *
   * @param params - Filters, plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every image.
   */
  list(params: ImageListParams = {}, options: RequestOptions = {}): PagePromise<Image> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/images", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads an image.
   *
   * @param imageId - The image's `id`.
   * @throws {NotFoundError} When the image does not exist.
   */
  async get(imageId: string, options: RequestOptions = {}): Promise<WithRequestID<Image>> {
    const { data } = await this.#core.api.GET("/v1/images/{image_id}", {
      params: { path: { image_id: pathId(imageId, "imageId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes an image. Safe to repeat.
   *
   * @param imageId - The image's `id`.
   * @returns The image while it is `deleting`, or `null` once it is gone.
   */
  async delete(imageId: string, options: RequestOptions = {}): Promise<WithRequestID<Image> | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/images/{image_id}", {
      params: { path: { image_id: pathId(imageId, "imageId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 204 || !data ? null : withRequestID(data as Image);
  }

  /**
   * Uploads a gzipped tar of a build directory, for an image built from a
   * Dockerfile. Pass the returned `id` to `create`. The call may take 10
   * minutes unless `timeout` is set. Safe to repeat.
   *
   * @param archive - The gzipped tar.
   * @returns The build context, with its `id`.
   */
  async createBuildContext(archive: Uint8Array | ArrayBuffer | Blob, options: RequestOptions = {}): Promise<WithRequestID<BuildContext>> {
    const req = this.#core.request("POST", "/v1/build-contexts", { body: archive as BodyInit, contentType: "application/gzip" });
    const response = await this.#core.send(req, { ...options, timeout: options.timeout ?? FILE_TRANSFER_TIMEOUT_MS, safe: true });
    const context = protect((await bufferedJSON(response)) as BuildContext);
    // openapi-fetch sets the request id on the other calls; this one is read here.
    setRequestID(context, response);
    return withRequestID(context);
  }

  /** The build log lines of an image on one provider. The `image-build-logs` feature may be off for the account. Safe to repeat. */
  async getBuildLogs(imageId: string, provider: ImageBuildProvider, params: ImageBuildLogParams = {}, options: RequestOptions = {}): Promise<WithRequestID<ImageBuildLogList>> {
    const { data } = await this.#core.api.GET("/v1/images/{image_id}/builds/{provider}/logs", {
      params: { path: { image_id: pathId(imageId, "imageId"), provider: pathId(provider, "provider") as ImageBuildProvider }, query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }
}
