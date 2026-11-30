import { bufferedBytes } from "../body.js";
import { type Core, type RequestOptions, type WithRequestID, requestIDOf, withRequestID } from "../core.js";
import { APITimeoutError, NotFoundError, sandboxStateError, sandboxWaitTimeoutError } from "../errors.js";
import { ExecStream } from "../exec-stream.js";
import { pathId, pathPort, pathSegment } from "../ids.js";
import { CursorPage, PagePromise } from "../pagination.js";
import { protect } from "../protect.js";
import { sleep } from "../retry.js";
import type {
  Command,
  Exec,
  ExecGetParams,
  ExecOptions,
  ExecResult,
  PortAccess,
  SandboxCreateParams,
  SandboxData,
  SandboxCreate,
  SandboxListParams,
  SandboxRoute,
  SandboxUpdate,
  SshAccess,
} from "../types.js";

const GRACE_MS = 30_000;

/** The result of a foreground command. */
export type ExecOutput = ExecResult;

export interface FileOptions extends RequestOptions {
  /** `tar`: the body is a tar archive, unpacked into (or packed from) the directory at `path`. */
  archive?: "tar";
  /** For downloads: the most bytes to read. Defaults to the client's `maxDownloadBytes` (2 GiB). */
  maxBytes?: number;
}

export interface WaitOptions {
  /** Milliseconds to wait before giving up, 5 minutes by default. */
  timeout?: number;
  /** Milliseconds between polls, 1 second by default. */
  interval?: number;
  signal?: AbortSignal;
}

/** Output fields that print as their length. */
const OUTPUT_FIELDS = ["stdout", "stderr"] as const;

function output<T>(value: T): T {
  return protect(value, [], OUTPUT_FIELDS);
}

/** `/v1/sandboxes` */
export class Sandboxes {
  readonly #core: Core;

  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a sandbox. With `wait: true` the call returns once it is
   * `running` or `failed`. The same `Idempotency-Key` goes with every retry,
   * so a retry cannot start a second sandbox.
   */
  async create(params: SandboxCreateParams, options: RequestOptions = {}): Promise<Sandbox> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const timeout = options.timeout ?? (wait ? (wait_timeout_seconds ?? 300) * 1000 + GRACE_MS : undefined);
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/sandboxes", {
      params: { query: { wait, wait_timeout_seconds } },
      body,
      fetch: this.#core.fetchFor({
        ...options,
        timeout,
        safe: idempotencyKey !== undefined,
        idempotencyKey,
      }),
    });
    return new Sandbox(this, data as SandboxData);
  }

  /**
   * Shows where a create with this body would go: the vendors it would try,
   * in order, and the ones it would not try, with the reason. It creates and
   * reserves nothing, and calls no vendor. Takes the body of `create`,
   * without `wait` and `wait_timeout_seconds`.
   */
  async route(body: SandboxCreate, options: RequestOptions = {}): Promise<WithRequestID<SandboxRoute>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/route", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Lists sandboxes, newest first. Iterate the result with `for await` for every sandbox. */
  list(params: SandboxListParams = {}, options: RequestOptions = {}): PagePromise<Sandbox> {
    const page = async (cursor?: string): Promise<CursorPage<Sandbox>> => {
      const { data } = await this.#core.api.GET("/v1/sandboxes", {
        params: { query: { ...params, ...(cursor !== undefined && { cursor }) } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      const body = data!;
      return new CursorPage(
        { ...body, data: (body.data ?? []).map((s) => new Sandbox(this, s)), _request_id: requestIDOf(body) },
        page,
      );
    };
    return new PagePromise(() => page(params.cursor));
  }

  async get(sandboxId: string, options: RequestOptions = {}): Promise<Sandbox> {
    return new Sandbox(this, await this.#read(sandboxId, options));
  }

  /** The sandbox object as the API returns it, without the helper methods. */
  async #read(sandboxId: string, options: RequestOptions = {}): Promise<WithRequestID<SandboxData>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Replaces the network rules of a running sandbox. */
  async update(sandboxId: string, body: SandboxUpdate, options: RequestOptions = {}): Promise<Sandbox> {
    const { data } = await this.#core.api.PATCH("/v1/sandboxes/{sandbox_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Sandbox(this, data!);
  }

  /**
   * Deletes a sandbox. Returns `null` when it is gone (204), or the sandbox
   * in `terminating` when the vendor is slow (202): Meadow finishes the
   * teardown in the background.
   */
  async delete(sandboxId: string, options: RequestOptions = {}): Promise<Sandbox | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 202 && data ? new Sandbox(this, data) : null;
  }

  /**
   * Runs a command and waits for it to exit. A string runs through `sh -c`,
   * an array runs as given. A non-zero exit code is not an error: read
   * `exit_code`. Sent once: a lost connection is not retried, because the
   * command may have run. `stdout` and `stderr` are readable fields that
   * print as their length.
   */
  async exec(sandboxId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<WithRequestID<ExecOutput>> {
    const timeout = options.timeout ?? (params.timeout_seconds ?? 60) * 1000 + GRACE_MS;
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/exec", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body: { ...params, command },
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false }),
    });
    return withRequestID(output(data as ExecResult));
  }

  /**
   * Starts a command in the background and returns at once with its exec
   * id. Read it with `getExec`. A dropped connection loses no output.
   */
  async execBackground(sandboxId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/exec", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body: { ...params, command, background: true },
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(output(data as unknown as Exec));
  }

  /**
   * Runs a command and streams its output as it is written. Sent once.
   * `options.signal` and `stream.abort()` close the connection at any time,
   * also after the headers arrived.
   */
  async execStream(sandboxId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<ExecStream> {
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const body = { ...params, command, stream: true };
    const req = this.#core.request("POST", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/exec`, {
      body: JSON.stringify(body),
      contentType: "application/json",
    });
    const response = await this.#core.send(req, { ...options, signal, safe: false, stream: true });
    return new ExecStream(response, controller, this.#core.sentSecrets(req.url, body, options), signal);
  }

  /** Reads a command's output from the given offsets, and its status. `wait_seconds` holds the call until new output or the exit. */
  async getExec(sandboxId: string, execId: string, params: ExecGetParams = {}, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const timeout = options.timeout ?? (params.wait_seconds ? params.wait_seconds * 1000 + GRACE_MS : undefined);
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/execs/{exec_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") }, query: params },
      fetch: this.#core.fetchFor({ ...options, timeout, safe: true }),
    });
    return withRequestID(output(data!));
  }

  /** Kills a background command. */
  async killExec(sandboxId: string, execId: string, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const { data } = await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}/execs/{exec_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(output(data!));
  }

  /** Writes to the stdin of a background command started with `stdin: true`. Sent once. */
  async writeStdin(sandboxId: string, execId: string, body: { data?: string; close?: boolean }, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/execs/{exec_id}/stdin", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
  }

  /** Writes a file, or with `archive: "tar"` unpacks a tar archive into a directory. */
  async uploadFile(
    sandboxId: string,
    path: string,
    content: string | Uint8Array | ArrayBuffer | Blob,
    options: FileOptions = {},
  ): Promise<void> {
    const { archive, maxBytes: _unused, ...rest } = options;
    void _unused;
    const req = this.#core.request("PUT", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, {
      query: { path, archive },
      body: content as BodyInit,
      contentType: "application/octet-stream",
    });
    await this.#core.send(req, { ...rest, timeout: rest.timeout ?? 600_000, safe: true });
  }

  /**
   * Reads a file, or with `archive: "tar"` a directory as a tar archive, into
   * memory. It reads at most `maxBytes` (the client's `maxDownloadBytes`, 2
   * GiB by default) and throws `ResponseTooLargeError` past it. For a large
   * file use `downloadFileStream`.
   */
  async downloadFile(sandboxId: string, path: string, options: FileOptions = {}): Promise<Uint8Array> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, {
      query: { path, archive },
    });
    const response = await this.#core.send(req, {
      ...rest,
      timeout: rest.timeout ?? 600_000,
      safe: true,
      maxBytes: maxBytes ?? this.#core.maxDownloadBytes,
      headers: { Accept: "application/octet-stream, application/json", ...rest.headers },
    });
    return bufferedBytes(response);
  }

  /**
   * Reads a file, or with `archive: "tar"` a directory as a tar archive, as a
   * web `ReadableStream` that is not buffered. The stream errors with
   * `ResponseTooLargeError` past `maxBytes` (the client's `maxDownloadBytes`).
   * Cancel the stream, or abort `signal`, to close the connection.
   */
  async downloadFileStream(sandboxId: string, path: string, options: FileOptions = {}): Promise<ReadableStream<Uint8Array>> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, {
      query: { path, archive },
    });
    const response = await this.#core.send(req, {
      ...rest,
      safe: true,
      stream: true,
      maxBytes: maxBytes ?? this.#core.maxDownloadBytes,
      phase: "download",
      headers: { Accept: "application/octet-stream, application/json", ...rest.headers },
    });
    return response.body ?? new ReadableStream<Uint8Array>({ start: (c) => c.close() });
  }

  /** The public address of a port the sandbox exposes. `url` and `headers` are readable fields that do not print. */
  async getPort(sandboxId: string, port: number, options: RequestOptions = {}): Promise<WithRequestID<PortAccess>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/ports/{port}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), port: pathPort(port) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["url", "headers"]));
  }

  /** SSH access to a sandbox created with `ssh: true`. `username` and `private_key` are readable fields that do not print. */
  async createSshAccess(sandboxId: string, options: RequestOptions = {}): Promise<WithRequestID<SshAccess>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/ssh", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["username", "private_key", "password"]));
  }

  /**
   * Polls until the sandbox is `running`. Throws when it ends as `failed`,
   * `terminating` or `terminated`, and throws "still creating" when
   * `timeout` runs out. `timeout` bounds the whole wait: each poll may take
   * only the time left (and at most the client's `timeout`), and the pause
   * between polls is cut to the time left.
   */
  async waitRunning(sandboxId: string, options: WaitOptions = {}): Promise<Sandbox> {
    const deadline = Date.now() + (options.timeout ?? 300_000);
    const interval = options.interval ?? 1000;
    const signal = options.signal;
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) throw sandboxWaitTimeoutError();
      // The poll gets the time left when that is shorter than the client's
      // timeout, and then its timeout is the end of the wait.
      const endsTheWait = left <= this.#core.timeout;
      let sandbox: SandboxData;
      try {
        sandbox = await this.#read(sandboxId, { timeout: Math.min(left, this.#core.timeout), ...(signal && { signal }) });
      } catch (err) {
        if (err instanceof APITimeoutError && endsTheWait) throw sandboxWaitTimeoutError();
        throw err;
      }
      if (sandbox.status === "running") return new Sandbox(this, sandbox);
      if (sandbox.status !== "creating") {
        throw sandboxStateError(sandbox.status, sandbox.failure_reason);
      }
      const rest = deadline - Date.now();
      if (rest <= 0) throw sandboxWaitTimeoutError();
      if (interval >= rest) {
        // The pause runs to the end of the wait: no poll after it.
        await sleep(rest, signal);
        throw sandboxWaitTimeoutError();
      }
      await sleep(interval, signal);
    }
  }
}

/** Every field of the API's sandbox object, copied one by one onto `Sandbox`. */
export const SANDBOX_FIELDS = [
  "id",
  "project_id",
  "name",
  "status",
  "failure_reason",
  "provider",
  "provider_sandbox_id",
  "attempts",
  "skipped_providers",
  "resources",
  "labels",
  "ports",
  "ssh",
  "network",
  "created_at",
  "started_at",
  "expires_at",
  "terminated_at",
  "cost",
] as const satisfies readonly (keyof SandboxData)[];

type MissingSandboxField = Exclude<keyof SandboxData, (typeof SANDBOX_FIELDS)[number]>;
const everySandboxField: [MissingSandboxField] extends [never] ? true : MissingSandboxField = true;
void everySandboxField;

function copyFields(target: Sandbox, data: SandboxData, requestID: string | null = requestIDOf(data)): void {
  const source = data as unknown as Record<string, unknown>;
  const dest = target as unknown as Record<string, unknown>;
  Object.defineProperty(dest, "_request_id", { value: requestID, enumerable: false, writable: false, configurable: true });
  for (const field of SANDBOX_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      Object.defineProperty(dest, field, { value: source[field], enumerable: true, writable: true, configurable: true });
    } else {
      delete dest[field];
    }
  }
}

// The class copies the API object's fields in its constructor (copyFields),
// so the interface gives them types.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging
export interface Sandbox extends SandboxData {}

/**
 * A sandbox, with the fields of the API object and methods that act on it.
 * `await using sandbox = await client.sandboxes.create(...)` deletes it when
 * the block ends. Only the fields in `SANDBOX_FIELDS` are copied, so a field
 * the server adds can never replace a method.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class Sandbox implements AsyncDisposable {
  readonly #sandboxes: Sandboxes;
  /**
   * Meadow's id for the request that last read this sandbox (create, get,
   * list, refresh or waitRunning), or `null`. Not enumerable.
   */
  declare readonly _request_id: string | null;

  constructor(sandboxes: Sandboxes, data: SandboxData) {
    this.#sandboxes = sandboxes;
    copyFields(this, data);
  }

  /** The API object, without the methods. */
  toJSON(): SandboxData {
    const out: Record<string, unknown> = {};
    const self = this as unknown as Record<string, unknown>;
    for (const field of SANDBOX_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(self, field)) out[field] = self[field];
    }
    return out as unknown as SandboxData;
  }

  exec(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<WithRequestID<ExecOutput>> {
    return this.#sandboxes.exec(this.id, command, params, options);
  }

  execBackground(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<WithRequestID<Exec>> {
    return this.#sandboxes.execBackground(this.id, command, params, options);
  }

  execStream(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<ExecStream> {
    return this.#sandboxes.execStream(this.id, command, params, options);
  }

  uploadFile(path: string, content: string | Uint8Array | ArrayBuffer | Blob, options?: FileOptions): Promise<void> {
    return this.#sandboxes.uploadFile(this.id, path, content, options);
  }

  downloadFile(path: string, options?: FileOptions): Promise<Uint8Array> {
    return this.#sandboxes.downloadFile(this.id, path, options);
  }

  downloadFileStream(path: string, options?: FileOptions): Promise<ReadableStream<Uint8Array>> {
    return this.#sandboxes.downloadFileStream(this.id, path, options);
  }

  /** Reads the sandbox again and updates these fields. */
  async refresh(options?: RequestOptions): Promise<this> {
    const latest = await this.#sandboxes.get(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  async waitRunning(options?: WaitOptions): Promise<this> {
    const latest = await this.#sandboxes.waitRunning(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Deletes the sandbox. Returns the sandbox in `terminating` when the vendor is slow, else `null`. */
  delete(options?: RequestOptions): Promise<Sandbox | null> {
    return this.#sandboxes.delete(this.id, options);
  }

  /** Deletes the sandbox. A sandbox that is already gone is not an error. */
  async [Symbol.asyncDispose](): Promise<void> {
    try {
      await this.delete();
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    }
  }
}
