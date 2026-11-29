import { type Core, type RequestOptions, newIdempotencyKey, type WithRequestID, withRequestID } from "../core.js";
import { bufferedJSON } from "../body.js";
import { pathId } from "../ids.js";
import { protect } from "../protect.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { BuildContext, Image, ImageCreateParams, ImageListParams } from "../types.js";

/** `/v1/images` and `/v1/build-contexts` */
export class Images {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates an image from a registry image or a Dockerfile. With `wait: true`
   * the call holds until the build ends. Sent once on a 5xx or a lost
   * connection: a failed create is not saved for replay, so a retry could
   * start a second build.
   */
  async create(params: ImageCreateParams, options: RequestOptions = {}): Promise<WithRequestID<Image>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const timeout = options.timeout ?? (wait ? (wait_timeout_seconds ?? 600) * 1000 + 30_000 : undefined);
    const { data } = await this.#core.api.POST("/v1/images", {
      params: { query: { wait, wait_timeout_seconds } },
      body,
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false, idempotencyKey: options.idempotencyKey ?? newIdempotencyKey() }),
    });
    return withRequestID(data as Image);
  }

  list(params: ImageListParams = {}, options: RequestOptions = {}): PagePromise<Image> {
    const page = async (cursor?: string): Promise<CursorPage<Image>> => {
      const { data } = await this.#core.api.GET("/v1/images", {
        params: { query: { ...params, ...(cursor !== undefined && { cursor }) } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return new CursorPage(data!, page);
    };
    return new PagePromise(() => page(params.cursor));
  }

  async get(imageId: string, options: RequestOptions = {}): Promise<WithRequestID<Image>> {
    const { data } = await this.#core.api.GET("/v1/images/{image_id}", {
      params: { path: { image_id: pathId(imageId, "imageId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Deletes an image. Returns the image while it is `deleting`, or `null` once it is gone. */
  async delete(imageId: string, options: RequestOptions = {}): Promise<WithRequestID<Image> | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/images/{image_id}", {
      params: { path: { image_id: pathId(imageId, "imageId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 204 || !data ? null : withRequestID(data as Image);
  }

  /** Uploads a gzipped tar of a build directory, for an image built from a Dockerfile. */
  async createBuildContext(archive: Uint8Array | ArrayBuffer | Blob, options: RequestOptions = {}): Promise<WithRequestID<BuildContext>> {
    const req = this.#core.request("POST", "/v1/build-contexts", { body: archive as BodyInit, contentType: "application/gzip" });
    const response = await this.#core.send(req, { ...options, timeout: options.timeout ?? 600_000, safe: true });
    return withRequestID(protect((await bufferedJSON(response)) as BuildContext));
  }
}
