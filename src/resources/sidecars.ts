import { bufferedBytes } from "../body.js";
import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId, pathSegment } from "../ids.js";
import { protect } from "../protect.js";
import type { FileContent } from "./files.js";
import { FILE_TRANSFER_TIMEOUT_MS } from "./timeouts.js";
import type { SandboxSidecar, SandboxSidecarCreate, SandboxSidecarExec, SandboxSidecarExecResult, SandboxSidecarList } from "../types.js";

/** Output fields that print as their length. */
const OUTPUT_FIELDS = ["stdout", "stderr"] as const;

/**
 * `/v1/sandboxes/{id}/sidecars`: extra containers next to a sandbox, on
 * Modal. Reach it as `client.sandboxes.sidecars`. The `modal-sidecars`
 * feature may be off for the account: a call then throws
 * `FeatureDisabledError`.
 */
export class Sidecars {
  readonly #core: Core;

  /** The client builds this group. Use `client.sandboxes.sidecars`. */
  constructor(core: Core) {
    this.#core = core;
  }

  #path(sandboxId: string, name: string): { sandbox_id: string; sidecar_name: string } {
    return { sandbox_id: pathId(sandboxId, "sandboxId"), sidecar_name: pathId(name, "sidecarName") };
  }

  /** Lists the sidecars of a sandbox. */
  async list(sandboxId: string, options: RequestOptions = {}): Promise<WithRequestID<SandboxSidecarList>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/sidecars", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Starts a sidecar from an image. Sent once on a 5xx. */
  async start(sandboxId: string, body: SandboxSidecarCreate, options: RequestOptions = {}): Promise<WithRequestID<SandboxSidecar>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/sidecars", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /** Reads one sidecar. */
  async get(sandboxId: string, name: string, options: RequestOptions = {}): Promise<WithRequestID<SandboxSidecar>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/sidecars/{sidecar_name}", {
      params: { path: this.#path(sandboxId, name) },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Ends a sidecar. Safe to repeat. */
  async terminate(sandboxId: string, name: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}/sidecars/{sidecar_name}", {
      params: { path: this.#path(sandboxId, name) },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /** Runs a command in a sidecar and waits for it. `stdout` and `stderr` print as their length. Sent once on a 5xx. */
  async exec(sandboxId: string, name: string, body: SandboxSidecarExec, options: RequestOptions = {}): Promise<WithRequestID<SandboxSidecarExecResult>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/sidecars/{sidecar_name}/exec", {
      params: { path: this.#path(sandboxId, name) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(protect(data!, [], OUTPUT_FIELDS));
  }

  /** Reads a file of a sidecar into memory. */
  async readFile(sandboxId: string, name: string, path: string, options: RequestOptions & { maxBytes?: number } = {}): Promise<Uint8Array> {
    const { maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/sidecars/${pathSegment(name, "sidecarName")}/files`, {
      query: { path },
    });
    const response = await this.#core.send(req, {
      ...rest,
      timeout: rest.timeout ?? FILE_TRANSFER_TIMEOUT_MS,
      safe: true,
      maxBytes: maxBytes ?? this.#core.maxDownloadBytes,
      headers: { Accept: "application/octet-stream, application/json", ...rest.headers },
    });
    return bufferedBytes(response);
  }

  /** Writes a file in a sidecar. Safe to repeat. */
  async writeFile(sandboxId: string, name: string, path: string, content: FileContent, options: RequestOptions = {}): Promise<void> {
    const req = this.#core.request("PUT", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/sidecars/${pathSegment(name, "sidecarName")}/files`, {
      query: { path },
      body: content as BodyInit,
      contentType: "application/octet-stream",
    });
    await this.#core.send(req, { ...options, timeout: options.timeout ?? FILE_TRANSFER_TIMEOUT_MS, safe: true });
  }
}
