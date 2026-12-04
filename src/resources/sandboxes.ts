import { bufferedBytes } from "../body.js";
import { type Core, type RequestOptions, type WithRequestID, requestIDOf, withRequestID } from "../core.js";
import { NotFoundError, SandboxFailedError, sandboxFailedError, sandboxStateError, sandboxWaitTimeoutError } from "../errors.js";
import { ExecStream } from "../exec-stream.js";
import { pathId, pathPort, pathSegment } from "../ids.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import { protect } from "../protect.js";
import { FILE_TRANSFER_TIMEOUT_MS, serverWaitTimeout } from "./timeouts.js";
import { poll, type WaitOptions } from "./wait.js";
import type {
  Command,
  DesktopInput,
  DesktopStream,
  DesktopStreamParams,
  Exec,
  ExecGetParams,
  ExecOptions,
  ExecResult,
  PortAccess,
  SandboxBatch,
  SandboxBatchCreateParams,
  SandboxBatchItem,
  SandboxCreateParams,
  SandboxData,
  SandboxCreate,
  SandboxListParams,
  SandboxRoute,
  SandboxUpdate,
  Snapshot,
  SnapshotCreateParams,
  SSHAccess,
} from "../types.js";

export type { WaitOptions } from "./wait.js";

/** The server's default `wait_timeout_seconds` for a sandbox create with `wait: true`. */
const CREATE_WAIT_SECONDS = 300;
/** The server's default `wait_timeout_seconds` for a snapshot with `wait: true`. */
const SNAPSHOT_WAIT_SECONDS = 600;
/** The server's default `timeout_seconds` for a blocking command. */
const EXEC_TIMEOUT_SECONDS = 600;
/** How long `waitRunning` waits unless `timeout` is set: 5 minutes. */
const WAIT_RUNNING_TIMEOUT_MS = 300_000;
/** How often `waitRunning` polls unless `interval` is set: every second. */
const WAIT_RUNNING_INTERVAL_MS = 1000;

/** Options of a file upload or download, on top of the per-call options. */
export interface FileOptions extends RequestOptions {
  /** `tar`: the body is a tar archive, unpacked into (or packed from) the directory at `path`. */
  archive?: "tar";
  /** For downloads only: the most bytes to read. Defaults to the client's `maxDownloadBytes` (2 GiB). An upload ignores it. */
  maxBytes?: number;
}

/**
 * Statuses from which a sandbox does not become `running` on its own, so
 * `waitRunning` stops. `failed` throws `SandboxFailedError`; these throw a
 * `MeadowError` that names the status. `creating`, and any status this SDK
 * does not know, polls again.
 */
const NOT_RUNNING_STATUSES: ReadonlySet<string> = new Set(["paused", "terminating", "terminated"]);

/**
 * The strings the create of a sandbox sent, so a `SandboxFailedError` from
 * `sandbox.waitRunning()` redacts them too. Held only as long as the sandbox.
 */
const createSecrets = new WeakMap<Sandbox, readonly string[]>();

/** Whether the API answered a create with a batch (`object: "list"`) instead of one sandbox. */
function isBatch(body: unknown): body is SandboxBatch {
  return typeof body === "object" && body !== null && (body as { object?: unknown }).object === "list" && Array.isArray((body as { data?: unknown }).data);
}

/** Output fields that print as their length. */
const OUTPUT_FIELDS = ["stdout", "stderr"] as const;

function output<T>(value: T): T {
  return protect(value, [], OUTPUT_FIELDS);
}

/**
 * `/v1/sandboxes`: create sandboxes, run commands in them, move files, and
 * delete them. Reach it as `client.sandboxes`.
 *
 * Every method that takes an id throws `MeadowError` before it sends
 * anything when the id is not 1 to 256 characters of letters, digits, `.`,
 * `_`, `:` and `-`. A status outside 2xx throws the `APIStatusError` subclass
 * for it, such as `NotFoundError` for a sandbox that does not exist.
 */
export class Sandboxes {
  readonly #core: Core;

  /** The client builds this group. Use `client.sandboxes`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a sandbox. With `wait: true` the call returns once it is
   * `running`, and its timeout becomes `wait_timeout_seconds` (300 by
   * default) plus 30 seconds. Without it the sandbox comes back in
   * `creating`: call `waitRunning` before you use it. With no `image`,
   * `image_id` or `snapshot_id`, each provider starts its default image.
   *
   * The call carries an `Idempotency-Key`, and the same key goes with every
   * retry, so a retry cannot start a second sandbox. A session token sends
   * no key of its own, and then the call is sent once.
   *
   * @param params - The sandbox to create (image or `snapshot_id`,
   *   resources, `gpu`, `capabilities`, `isolation`, `os`, `provider`
   *   routing, `agent`, `volumes`, timeout, network rules, labels), plus
   *   `wait` and `wait_timeout_seconds`. Use `createBatch` for `count`.
   *   `volumes` mounts up to 8 volumes, each `{ id, path, read_only }`. The
   *   first create that mounts a volume binds it to one provider and key, and
   *   every later create that mounts it runs only there, with no fallback.
   *   `read_only` works on Modal only, so it leaves Daytona out.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The sandbox, with methods that act on it. `await using` deletes it at the end of the block.
   * @throws {SandboxFailedError} When the sandbox in the answer is `failed`,
   *   for example every provider failed to start it. `code` is its
   *   `failure_reason`, and `attempts` says what each provider answered.
   * @throws {BadRequestError} With `code` `no_eligible_provider` when no
   *   provider can serve the request; `details.excluded` says why.
   * @throws {UnprocessableEntityError} With `code` `no_provider_key` when no
   *   provider in the route has a usable key in the project.
   *
   * @example
   * ```ts
   * await using sandbox = await client.sandboxes.create({ image: "python:3.12-slim", wait: true });
   * console.log(sandbox.id, sandbox.provider);
   * ```
   */
  async create(params: SandboxCreateParams, options: RequestOptions = {}): Promise<Sandbox> {
    // `count` makes a batch, which createBatch handles; one copy is the default.
    const { wait, wait_timeout_seconds, count: _batchOnly, ...body } = params as SandboxCreateParams & { count?: unknown };
    void _batchOnly;
    const secrets = this.#createSecrets(body, options);
    const data = await this.#post(body, wait, wait_timeout_seconds, options);
    const sandbox = isBatch(data) ? data.data[0]?.sandbox : data;
    if (!sandbox) throw sandboxFailedError({ requestID: requestIDOf(data), secrets, ...(isBatch(data) && { error: data.data[0]?.error, index: 0 }) });
    if (sandbox.status === "failed") throw sandboxFailedError({ sandbox, requestID: requestIDOf(data), secrets });
    const out = new Sandbox(this, sandbox, requestIDOf(data));
    createSecrets.set(out, secrets);
    return out;
  }

  /**
   * Creates `count` copies of a sandbox (1 to 20) in one call. Each copy is
   * its own sandbox, with its own status. The caps, dollar limits and
   * budgets are checked for the whole batch: when it does not fit, nothing
   * is created. One `Idempotency-Key` covers the batch, so a retry returns
   * the same copies in the same order. With `wait: true` the call waits for
   * every copy, as `create` does for one.
   *
   * @param params - The body of `create`, plus `count`, `wait` and `wait_timeout_seconds`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The copies, in order, each a `Sandbox` with its methods.
   * @throws {SandboxFailedError} When any copy is `failed` or has an
   *   `error`. The copies that did start are not deleted: their ids are in
   *   `startedSandboxIds`, so delete them when you do not want them.
   *
   * @example
   * ```ts
   * const copies = await client.sandboxes.createBatch({ snapshot_id: "snap_0000000000000000000000s1", count: 3, wait: true });
   * for (const copy of copies) console.log(copy.id, copy.status);
   * ```
   */
  async createBatch(params: SandboxBatchCreateParams, options: RequestOptions = {}): Promise<WithRequestID<Sandbox[]>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const secrets = this.#createSecrets(body, options);
    const data = await this.#post(body, wait, wait_timeout_seconds, options);
    const requestID = requestIDOf(data);
    // `count: 1` answers with one sandbox, not a batch.
    const items: SandboxBatchItem[] = isBatch(data) ? data.data : [{ index: 0, sandbox: data, error: null }];
    const started = items.flatMap((item) => (item.sandbox && item.sandbox.status !== "failed" && !item.error ? [item.sandbox.id] : []));
    const failed = items.find((item) => !item.sandbox || item.error || item.sandbox.status === "failed");
    if (failed) {
      throw sandboxFailedError({
        sandbox: failed.sandbox,
        error: failed.error,
        index: failed.index,
        requestID,
        startedSandboxIds: started,
        items,
        secrets,
      });
    }
    const out = items.map((item) => new Sandbox(this, item.sandbox!, requestID));
    for (const sandbox of out) createSecrets.set(sandbox, secrets);
    Object.defineProperty(out, "_request_id", { value: requestID, enumerable: false, writable: false, configurable: true });
    return out as WithRequestID<Sandbox[]>;
  }

  /** The client's credential and every string of 8 or more characters a create sends, for a `SandboxFailedError`. */
  #createSecrets(body: object, options: RequestOptions): string[] {
    return this.#core.sentSecrets(`${this.#core.baseURL}/v1/sandboxes`, body, options);
  }

  /** Sends `POST /v1/sandboxes` for `create` and `createBatch`. */
  async #post(
    body: SandboxCreate & { count?: number },
    wait: boolean | undefined,
    waitTimeoutSeconds: number | undefined,
    options: RequestOptions,
  ): Promise<WithRequestID<SandboxData | SandboxBatch>> {
    const timeout = options.timeout ?? (wait ? serverWaitTimeout(waitTimeoutSeconds ?? CREATE_WAIT_SECONDS) : undefined);
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/sandboxes", {
      params: { query: { wait, wait_timeout_seconds: waitTimeoutSeconds } },
      body,
      fetch: this.#core.fetchFor({
        ...options,
        timeout,
        safe: idempotencyKey !== undefined,
        idempotencyKey,
      }),
    });
    return withRequestID(data as SandboxData | SandboxBatch);
  }

  /**
   * Shows where a create with this body would go: the providers it would
   * try, in order, and the ones it would not try, with the reason. It
   * creates and reserves nothing, and calls no provider. Safe to repeat.
   *
   * @param body - The body of `create`, without `wait` and `wait_timeout_seconds`.
   * @returns The providers in the order a create would try them, and the ones it would leave out.
   *
   * @example
   * ```ts
   * const route = await client.sandboxes.previewRoute({ image: "python:3.12-slim" });
   * console.log(route);
   * ```
   */
  async previewRoute(body: SandboxCreate, options: RequestOptions = {}): Promise<WithRequestID<SandboxRoute>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/route", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Lists sandboxes, newest first. Each item is a `Sandbox` with its methods.
   *
   * @param params - Filters such as `status`, plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every sandbox.
   *
   * @example
   * ```ts
   * for await (const sandbox of client.sandboxes.list({ status: "running" })) {
   *   console.log(sandbox.id, sandbox.provider);
   * }
   * ```
   */
  list(params: SandboxListParams = {}, options: RequestOptions = {}): PagePromise<Sandbox> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/sandboxes", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      const body = data!;
      return { ...body, data: (body.data ?? []).map((s) => new Sandbox(this, s)), _request_id: requestIDOf(body) };
    });
  }

  /**
   * Reads a sandbox.
   *
   * @param sandboxId - The sandbox's `id`.
   * @returns The sandbox, with methods that act on it.
   * @throws {NotFoundError} When the sandbox does not exist or the key cannot see it.
   */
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

  /**
   * Replaces the network rules of a running sandbox. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param body - The new `network` rules.
   * @returns The sandbox with the new rules.
   */
  async update(sandboxId: string, body: SandboxUpdate, options: RequestOptions = {}): Promise<Sandbox> {
    const { data } = await this.#core.api.PATCH("/v1/sandboxes/{sandbox_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Sandbox(this, data!);
  }

  /**
   * Deletes a sandbox. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @returns `null` when it is gone (204), or the sandbox in `terminating`
   *   when the provider is slow (202): Meadow finishes the teardown in the background.
   */
  async delete(sandboxId: string, options: RequestOptions = {}): Promise<Sandbox | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 202 && data ? new Sandbox(this, data) : null;
  }

  /**
   * Runs a command and waits for it to exit. A non-zero exit code is not an
   * error: read `exit_code`. The call's timeout is the command's
   * `timeout_seconds` (600 by default) plus 30 seconds.
   *
   * Sent once on a 5xx, a timeout or a lost connection, because the command
   * may have run. A 429 and a connection that never opened are still retried.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param command - A string runs through `sh -c`; an array runs as given.
   * @param params - `cwd`, `env`, `timeout_seconds` and the other exec fields.
   * @returns The exit code and the output. `stdout` and `stderr` are readable
   *   fields that print as their length.
   * @throws {ConflictError} With `code` `sandbox_not_running` when the sandbox is not running.
   *
   * @example
   * ```ts
   * const result = await client.sandboxes.exec(sandboxId, ["python", "run.py"], { cwd: "/work" });
   * console.log(result.exit_code, result.stdout);
   * ```
   */
  async exec(sandboxId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<WithRequestID<ExecResult>> {
    const timeout = options.timeout ?? serverWaitTimeout(params.timeout_seconds ?? EXEC_TIMEOUT_SECONDS);
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/exec", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body: { ...params, command },
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false }),
    });
    return withRequestID(output(data as ExecResult));
  }

  /**
   * Starts a command in the background and returns at once with its exec id.
   * Read its output with `getExec`, write to it with `writeStdin` (start it
   * with `stdin: true`), and stop it with `killExec`. A dropped connection
   * loses no output.
   *
   * The call carries an `Idempotency-Key`, so a retry cannot start the
   * command twice. A session token sends no key of its own.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param command - A string runs through `sh -c`; an array runs as given.
   * @param params - `cwd`, `env`, `stdin`, `timeout_seconds` and the other exec fields.
   * @returns The exec, with its `id` and `status`.
   *
   * @example
   * ```ts
   * const started = await client.sandboxes.execBackground(sandboxId, "make test");
   * const exec = await client.sandboxes.getExec(sandboxId, started.id, { wait_seconds: 30 });
   * ```
   */
  async execBackground(sandboxId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/exec", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body: { ...params, command, background: true },
      fetch: this.#core.fetchFor({ ...options, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    // The exec operation answers with ExecResult or Exec; a background command always gets Exec.
    return withRequestID(output(data as unknown as Exec));
  }

  /**
   * Runs a command and streams its output as it is written. The stream has
   * no timeout once its headers arrived; the command's `timeout_seconds`
   * still ends the command. Never sent again once it started.
   *
   * `options.signal`, `stream.abort()` and leaving a `for await` loop early
   * close the connection at any time.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param command - A string runs through `sh -c`; an array runs as given.
   * @param params - `cwd`, `env`, `timeout_seconds` and the other exec fields.
   * @returns An `ExecStream` that yields `stdout` and `stderr` events, then one `exit` event.
   *
   * @example
   * ```ts
   * const stream = await client.sandboxes.execStream(sandboxId, "make test");
   * for await (const event of stream) {
   *   if (event.event === "stdout") process.stdout.write(event.data);
   *   else if (event.event === "exit") console.log("exit code", event.exit_code);
   * }
   * ```
   */
  async execStream(sandboxId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<ExecStream> {
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const body = { ...params, command, stream: true };
    const req = this.#core.request("POST", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/exec`, {
      body: JSON.stringify(body),
      contentType: "application/json",
    });
    // The server ends the command after timeout_seconds, so the stream never pauses for longer.
    const streamPause = serverWaitTimeout(params.timeout_seconds ?? EXEC_TIMEOUT_SECONDS);
    const response = await this.#core.send(req, { ...options, signal, safe: false, stream: true, streamPause });
    return new ExecStream(response, controller, this.#core.sentSecrets(req.url, body, options), signal);
  }

  /**
   * Reads a background command's status and its output from the given
   * offsets. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param execId - The exec's `id`, from `execBackground`.
   * @param params - `stdout_offset` and `stderr_offset` skip output already
   *   read; `wait_seconds` holds the call until new output or the exit.
   * @returns The exec, with its status and the new output.
   */
  async getExec(sandboxId: string, execId: string, params: ExecGetParams = {}, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const timeout = options.timeout ?? (params.wait_seconds ? serverWaitTimeout(params.wait_seconds) : undefined);
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/execs/{exec_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") }, query: params },
      fetch: this.#core.fetchFor({ ...options, timeout, safe: true }),
    });
    return withRequestID(output(data!));
  }

  /**
   * Kills a background command. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param execId - The exec's `id`, from `execBackground`.
   * @returns The exec in its final state.
   */
  async killExec(sandboxId: string, execId: string, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const { data } = await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}/execs/{exec_id}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(output(data!));
  }

  /**
   * Writes to the stdin of a background command started with `stdin: true`.
   * Sent once on a 5xx, a timeout or a lost connection, because the write may
   * have reached the command.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param execId - The exec's `id`, from `execBackground`.
   * @param body - `data` to write, and `close: true` to end the input. Stdin cannot be reopened.
   */
  async writeStdin(sandboxId: string, execId: string, body: { data?: string; close?: boolean }, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/execs/{exec_id}/stdin", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), exec_id: pathId(execId, "execId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
  }

  /**
   * Writes a file, or with `archive: "tar"` unpacks a tar archive into a
   * directory. The call may take 10 minutes unless `timeout` is set. Safe to
   * repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param path - The file's path in the sandbox, or the directory to unpack into.
   * @param content - The bytes or text to write.
   * @param options - Per-call options, and `archive`.
   *
   * @example
   * ```ts
   * await client.sandboxes.uploadFile(sandboxId, "/work/data.csv", await readFile("data.csv"));
   * ```
   */
  async uploadFile(
    sandboxId: string,
    path: string,
    content: string | Uint8Array | ArrayBuffer | Blob,
    options: FileOptions = {},
  ): Promise<void> {
    // maxBytes limits a download; it is taken out so it is not sent on.
    const { archive, maxBytes: _downloadOnly, ...rest } = options;
    void _downloadOnly;
    const req = this.#core.request("PUT", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, {
      query: { path, archive },
      body: content as BodyInit,
      contentType: "application/octet-stream",
    });
    await this.#core.send(req, { ...rest, timeout: rest.timeout ?? FILE_TRANSFER_TIMEOUT_MS, safe: true });
  }

  /**
   * Reads a file, or with `archive: "tar"` a directory as a tar archive, into
   * memory. The call may take 10 minutes unless `timeout` is set. Safe to
   * repeat. For a large file use `downloadFileStream`.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param path - The file's path in the sandbox, or the directory to pack.
   * @param options - Per-call options, `archive`, and `maxBytes` (the
   *   client's `maxDownloadBytes`, 2 GiB, by default).
   * @returns The file's bytes.
   * @throws {ResponseTooLargeError} When the file is larger than `maxBytes`.
   *
   * @example
   * ```ts
   * const bytes = await client.sandboxes.downloadFile(sandboxId, "/work/out.txt");
   * console.log(new TextDecoder().decode(bytes));
   * ```
   */
  async downloadFile(sandboxId: string, path: string, options: FileOptions = {}): Promise<Uint8Array> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, {
      query: { path, archive },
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

  /**
   * Reads a file, or with `archive: "tar"` a directory as a tar archive, as a
   * web `ReadableStream` that is not buffered. The stream has no timeout once
   * its headers arrived. Cancel the stream, or abort `signal`, to close the
   * connection.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param path - The file's path in the sandbox, or the directory to pack.
   * @param options - Per-call options, `archive`, and `maxBytes` (the
   *   client's `maxDownloadBytes`, 2 GiB, by default).
   * @returns The body. It errors with `ResponseTooLargeError` past `maxBytes`,
   *   and with `APIConnectionError` when the connection fails.
   *
   * @example
   * ```ts
   * const stream = await client.sandboxes.downloadFileStream(sandboxId, "/work", { archive: "tar" });
   * await stream.pipeTo(Writable.toWeb(createWriteStream("work.tar")));
   * ```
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

  /**
   * The public address of a port the sandbox exposes. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param port - An integer from 1 to 65535. Anything else throws `MeadowError` before a request.
   * @returns The address. `url` and `headers` are readable fields that do not print.
   */
  async getPortAccess(sandboxId: string, port: number, options: RequestOptions = {}): Promise<WithRequestID<PortAccess>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/ports/{port}", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId"), port: pathPort(port) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["url", "headers"]));
  }

  /**
   * SSH access to a sandbox created with `ssh: true`.
   *
   * @param sandboxId - The sandbox's `id`.
   * @returns The host, port, user name and private key. `username` and
   *   `private_key` are readable fields that do not print.
   */
  async createSSHAccess(sandboxId: string, options: RequestOptions = {}): Promise<WithRequestID<SSHAccess>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/ssh", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["username", "private_key", "password"]));
  }

  /**
   * Stops a `running` sandbox and keeps its files. Its processes end. The
   * sandbox becomes `paused`, still counts toward `max_sandboxes`, and still
   * ends at `expires_at`. Pausing a `paused` sandbox changes nothing. Only a
   * sandbox created with `capabilities: ["pause"]`, on a provider that can
   * pause, can pause. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @returns The sandbox, `paused` with `paused_at` set.
   * @throws {BadRequestError} With `code` `unsupported` when the sandbox cannot pause.
   * @throws {ConflictError} When the sandbox is neither `running` nor `paused`.
   */
  async pause(sandboxId: string, options: RequestOptions = {}): Promise<Sandbox> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/pause", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Sandbox(this, data!);
  }

  /**
   * Starts a `paused` sandbox again on the same provider. Its files are as
   * they were; processes start again from the image. Resuming a `running`
   * sandbox changes nothing. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @returns The sandbox, `running` with `paused_at` null.
   * @throws {ConflictError} When the sandbox is neither `paused` nor `running`, or is past its `expires_at`.
   */
  async resume(sandboxId: string, options: RequestOptions = {}): Promise<Sandbox> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/resume", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Sandbox(this, data!);
  }

  /**
   * Saves a running sandbox's files, and with `memory: true` its memory and
   * processes, as a snapshot. Start sandboxes from it with `snapshot_id` on
   * `create` or `createBatch`. The snapshot stays on the provider and key of
   * the sandbox. Without `wait` it is usually `creating`: call
   * `client.snapshots.waitReady`. With `wait: true` the call's timeout is
   * `wait_timeout_seconds` (600 by default) plus 30 seconds.
   *
   * The call carries an `Idempotency-Key`. It is still sent once on a 5xx or
   * a lost connection. A 429 is retried.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param params - `memory`, `end_sandbox` (Modal ends the source on a
   *   memory snapshot), `name` and `ttl_seconds`, plus `wait` and `wait_timeout_seconds`.
   * @returns The snapshot, `creating` or `ready`.
   * @throws {BadRequestError} With `code` `unsupported` when the provider or
   *   the sandbox cannot take this snapshot, such as a sandbox created with `agent`.
   * @throws {ConflictError} When the sandbox is not `running`.
   *
   * @example
   * ```ts
   * const snapshot = await client.sandboxes.snapshot(sandboxId, { name: "after-setup" });
   * const ready = await client.snapshots.waitReady(snapshot.id);
   * await using copy = await client.sandboxes.create({ snapshot_id: ready.id, wait: true });
   * ```
   */
  async snapshot(sandboxId: string, params: SnapshotCreateParams = {}, options: RequestOptions = {}): Promise<WithRequestID<Snapshot>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const timeout = options.timeout ?? (wait ? serverWaitTimeout(wait_timeout_seconds ?? SNAPSHOT_WAIT_SECONDS) : undefined);
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/snapshot", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") }, query: { wait, wait_timeout_seconds } },
      body,
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(data!);
  }

  /**
   * A PNG of the sandbox's screen, 1024 by 768 pixels. Meadow starts the
   * desktop on the first desktop call, which takes a few seconds. Only a
   * Daytona sandbox whose image has the desktop packages has a desktop, such
   * as the default image. Safe to repeat.
   *
   * @param sandboxId - The sandbox's `id`.
   * @returns The PNG's bytes.
   * @throws {BadRequestError} With `code` `unsupported` when the sandbox has no
   *   desktop: `details.capability` is `desktop`, or `details.missing` names
   *   the packages the image lacks.
   *
   * @example
   * ```ts
   * await writeFile("screen.png", await client.sandboxes.getDesktopScreen(sandboxId));
   * ```
   */
  async getDesktopScreen(sandboxId: string, options: RequestOptions = {}): Promise<Uint8Array> {
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/desktop/screen`);
    const response = await this.#core.send(req, {
      ...options,
      safe: true,
      maxBytes: this.#core.maxDownloadBytes,
      headers: { Accept: "image/png, application/json", ...options.headers },
    });
    return bufferedBytes(response);
  }

  /**
   * A short-lived link to the sandbox's live desktop, for a person or an
   * agent to watch it and, unless `view_only`, take over the mouse and
   * keyboard. `kind` is `novnc_page` (a browser page in `url`) or
   * `vnc_websocket` (only `websocket_url`). The link is a bearer credential:
   * `url` and `websocket_url` are readable fields that do not print. Safe to
   * repeat; each call returns a new link.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param params - `ttl_seconds` (60 to 14400, 900 by default; Meadow
   *   shortens it to the sandbox's remaining lifetime) and `view_only`.
   * @returns The link, with `kind`, `url`, `websocket_url`, `expires_at` and `view_only`.
   * @throws {FeatureDisabledError} When the `desktop-stream` feature is off for the account.
   * @throws {BadRequestError} With `code` `unsupported` when the sandbox has no live desktop, such as a macOS sandbox.
   *
   * @example
   * ```ts
   * const stream = await client.sandboxes.getDesktopStream(sandboxId, { view_only: true, ttl_seconds: 600 });
   * console.log(stream.kind, stream.expires_at); // open stream.url in a browser; do not log it
   * ```
   */
  async getDesktopStream(sandboxId: string, params: DesktopStreamParams = {}, options: RequestOptions = {}): Promise<WithRequestID<DesktopStream>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/desktop/stream", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") }, query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["url", "websocket_url"]));
  }

  /**
   * Sends one input to the sandbox's desktop: a `click` (`x`, `y`), a `drag`
   * (`x`, `y`, `to_x`, `to_y`), a `scroll` (`x`, `y`, `direction`,
   * `amount`), `text` (`text`) or a `key` press (`keys`, such as
   * `["ctrl", "c"]`). Sent once on a 5xx, a timeout or a lost connection,
   * because the input may have reached the desktop.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param input - The input, with its `type` and the fields that type needs.
   * @throws {BadRequestError} With `code` `parameter_missing` or
   *   `parameter_invalid` for a bad input, or `unsupported` when the sandbox
   *   has no desktop.
   *
   * @example
   * ```ts
   * await client.sandboxes.sendDesktopInput(sandboxId, { type: "click", x: 512, y: 384 });
   * await client.sandboxes.sendDesktopInput(sandboxId, { type: "key", keys: ["ctrl", "c"] });
   * ```
   */
  async sendDesktopInput(sandboxId: string, input: DesktopInput, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/desktop/input", {
      params: { path: { sandbox_id: pathId(sandboxId, "sandboxId") } },
      body: input,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
  }

  /**
   * Polls until the sandbox is `running`. `timeout` bounds the whole wait:
   * each poll may take only the time left (and at most the client's
   * `timeout`), and the pause between polls is cut to the time left. No poll
   * runs after the time is up, so a sandbox that starts later is never
   * reported as running.
   *
   * `creating` and any status this SDK does not know poll again, since
   * the API can add statuses.
   *
   * @param sandboxId - The sandbox's `id`.
   * @param options - `timeout` (5 minutes), `interval` (1 second) and `signal`.
   * @returns The running sandbox.
   * @throws {SandboxFailedError} When the sandbox becomes `failed`.
   * @throws {MeadowError} "The sandbox is paused." (or `terminating`,
   *   `terminated`) when it reaches a status it does not leave on its own,
   *   and "The sandbox was still creating when the wait ended." (naming the
   *   last status read) when `timeout` runs out.
   * @throws {APIUserAbortError} When `signal` aborts.
   */
  async waitRunning(sandboxId: string, options: WaitOptions = {}): Promise<Sandbox> {
    // The client's credential and header values, redacted from a SandboxFailedError.
    const secrets = this.#core.sentSecrets(this.#core.baseURL, undefined, options);
    const sandbox = await poll({
      core: this.#core,
      options,
      defaultTimeout: WAIT_RUNNING_TIMEOUT_MS,
      defaultInterval: WAIT_RUNNING_INTERVAL_MS,
      names: { timeout: "waitRunning timeout", interval: "waitRunning interval" },
      read: (o) => this.#read(sandboxId, o),
      done: (s) => {
        const status: string = s.status;
        if (status === "running") return true;
        if (status === "failed") throw sandboxFailedError({ sandbox: s, requestID: requestIDOf(s), secrets });
        if (NOT_RUNNING_STATUSES.has(status)) throw sandboxStateError(status, s.failure_reason);
        return false;
      },
      timedOut: (last) => sandboxWaitTimeoutError(last?.status),
    });
    return new Sandbox(this, sandbox);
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
  "paused_at",
  "image",
  "gpu",
  "os",
  "isolation",
  "region",
  "capabilities",
  "snapshot_id",
  "volumes",
  "billing",
  "agent",
  "agent_sign_in",
  "timeout_seconds",
  "idle_timeout_seconds",
  "network_usage",
  "always_on",
  "status_reason",
  "always_on_window",
] as const satisfies readonly (keyof SandboxData)[];

// A compile-time check that SANDBOX_FIELDS lists every field of SandboxData.
// When the spec adds a field, this line fails to type check and names it.
type MissingSandboxField = Exclude<keyof SandboxData, (typeof SANDBOX_FIELDS)[number]>;
const everySandboxField: [MissingSandboxField] extends [never] ? true : MissingSandboxField = true;
void everySandboxField;

/**
 * Copies the fields in `SANDBOX_FIELDS` from `data` onto `target`, and
 * removes the ones `data` lacks. Sets `_request_id`, not enumerable.
 */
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
 * A sandbox: the fields of the API object, such as `id`, `status` and
 * `provider`, and methods that act on it. Each method is the
 * `client.sandboxes` method of the same name with this sandbox's id.
 *
 * `await using sandbox = await client.sandboxes.create(...)` deletes it when
 * the block ends. Only the fields in `SANDBOX_FIELDS` are copied, so a field
 * the server adds can never replace a method. `JSON.stringify(sandbox)`
 * gives the API object.
 *
 * @example
 * ```ts
 * await using sandbox = await client.sandboxes.create({ image: "python:3.12-slim", wait: true });
 * const result = await sandbox.exec("python --version");
 * console.log(result.stdout);
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class Sandbox implements AsyncDisposable {
  readonly #sandboxes: Sandboxes;
  /**
   * Meadow's id for the request that last read this sandbox (create, get,
   * list, refresh or waitRunning), or `null`. Not enumerable.
   */
  declare readonly _request_id: string | null;

  /**
   * The `client.sandboxes` methods build sandboxes; code that uses the SDK
   * only reads them. `requestID` replaces the one `data` carries, for a
   * sandbox read from a batch.
   */
  constructor(sandboxes: Sandboxes, data: SandboxData, requestID: string | null = requestIDOf(data)) {
    this.#sandboxes = sandboxes;
    copyFields(this, data, requestID);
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

  /** Runs a command and waits for it to exit. See `Sandboxes.exec`. */
  exec(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<WithRequestID<ExecResult>> {
    return this.#sandboxes.exec(this.id, command, params, options);
  }

  /** Starts a command in the background. See `Sandboxes.execBackground`. */
  execBackground(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<WithRequestID<Exec>> {
    return this.#sandboxes.execBackground(this.id, command, params, options);
  }

  /** Runs a command and streams its output. See `Sandboxes.execStream`. */
  execStream(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<ExecStream> {
    return this.#sandboxes.execStream(this.id, command, params, options);
  }

  /** Writes a file, or unpacks a tar archive. See `Sandboxes.uploadFile`. */
  uploadFile(path: string, content: string | Uint8Array | ArrayBuffer | Blob, options?: FileOptions): Promise<void> {
    return this.#sandboxes.uploadFile(this.id, path, content, options);
  }

  /** Reads a file, or a directory as a tar archive, into memory. See `Sandboxes.downloadFile`. */
  downloadFile(path: string, options?: FileOptions): Promise<Uint8Array> {
    return this.#sandboxes.downloadFile(this.id, path, options);
  }

  /** Reads a file, or a directory as a tar archive, as a stream. See `Sandboxes.downloadFileStream`. */
  downloadFileStream(path: string, options?: FileOptions): Promise<ReadableStream<Uint8Array>> {
    return this.#sandboxes.downloadFileStream(this.id, path, options);
  }

  /** Reads the sandbox again and updates these fields and `_request_id`. Returns this sandbox. */
  async refresh(options?: RequestOptions): Promise<this> {
    const latest = await this.#sandboxes.get(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /**
   * Polls until the sandbox is `running`, then updates these fields. See
   * `Sandboxes.waitRunning`. A `SandboxFailedError` also redacts what the
   * create of this sandbox sent, such as its `env` values.
   */
  async waitRunning(options?: WaitOptions): Promise<this> {
    let latest: Sandbox;
    try {
      latest = await this.#sandboxes.waitRunning(this.id, options);
    } catch (err) {
      const sent = createSecrets.get(this);
      if (err instanceof SandboxFailedError && sent) {
        throw sandboxFailedError({ sandbox: err.sandbox, requestID: err.requestID, secrets: sent });
      }
      throw err;
    }
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Pauses the sandbox, then updates these fields. See `Sandboxes.pause`. */
  async pause(options?: RequestOptions): Promise<this> {
    const latest = await this.#sandboxes.pause(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Resumes the paused sandbox, then updates these fields. See `Sandboxes.resume`. */
  async resume(options?: RequestOptions): Promise<this> {
    const latest = await this.#sandboxes.resume(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Takes a snapshot of the sandbox. See `Sandboxes.snapshot`. */
  snapshot(params?: SnapshotCreateParams, options?: RequestOptions): Promise<WithRequestID<Snapshot>> {
    return this.#sandboxes.snapshot(this.id, params, options);
  }

  /** A PNG of the sandbox's screen. See `Sandboxes.getDesktopScreen`. */
  getDesktopScreen(options?: RequestOptions): Promise<Uint8Array> {
    return this.#sandboxes.getDesktopScreen(this.id, options);
  }

  /** A short-lived link to the sandbox's live desktop. See `Sandboxes.getDesktopStream`. */
  getDesktopStream(params?: DesktopStreamParams, options?: RequestOptions): Promise<WithRequestID<DesktopStream>> {
    return this.#sandboxes.getDesktopStream(this.id, params, options);
  }

  /** Sends one input to the sandbox's desktop. See `Sandboxes.sendDesktopInput`. */
  sendDesktopInput(input: DesktopInput, options?: RequestOptions): Promise<void> {
    return this.#sandboxes.sendDesktopInput(this.id, input, options);
  }

  /** Deletes the sandbox. Returns the sandbox in `terminating` when the provider is slow, else `null`. See `Sandboxes.delete`. */
  delete(options?: RequestOptions): Promise<Sandbox | null> {
    return this.#sandboxes.delete(this.id, options);
  }

  /** Deletes the sandbox at the end of an `await using` block. A sandbox that is already gone is not an error. */
  async [Symbol.asyncDispose](): Promise<void> {
    try {
      await this.delete();
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    }
  }
}
