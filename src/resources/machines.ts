import { bufferedBytes } from "../body.js";
import { type Core, type RequestOptions, type WithRequestID, requestIDOf, withRequestID } from "../core.js";
import { NotFoundError, MachineFailedError, machineFailedError, machineStateError, machineWaitTimeoutError } from "../errors.js";
import { ExecStream } from "../exec-stream.js";
import { pathId, pathPort, pathSegment } from "../ids.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import { protect } from "../protect.js";
import { FILE_TRANSFER_TIMEOUT_MS, serverWaitTimeout } from "./timeouts.js";
import { poll, type WaitOptions } from "./wait.js";
import type {
  AttachAgentSignIn,
  CodeRun,
  CodeRunResult,
  Command,
  DesktopActions,
  DesktopActionsResult,
  DesktopInput,
  DesktopStream,
  DesktopStreamParams,
  Exec,
  ExecGetParams,
  ExecOptions,
  ExecResult,
  FileDeleteParams,
  FileEntry,
  FileListParams,
  FileMoveParams,
  MachineForkParams,
  MachineLogEntry,
  MachineLogParams,
  MachineMetrics,
  MachineMetricsParams,
  PortAccess,
  PortPublish,
  MachineBatch,
  MachineBatchCreateParams,
  MachineBatchItem,
  MachineCreateParams,
  MachineData,
  MachineCreate,
  MachineListParams,
  MachineRoute,
  MachineStatusSnapshot,
  MachineUpdate,
  Snapshot,
  SnapshotCreateParams,
  SSHAccess,
} from "../types.js";

export type { WaitOptions } from "./wait.js";

/** The server's default `wait_timeout_seconds` for a machine create with `wait: true`. */
const CREATE_WAIT_SECONDS = 300;
/** The server's default `wait_timeout_seconds` for a snapshot with `wait: true`. */
const SNAPSHOT_WAIT_SECONDS = 600;
/** The server's default `timeout_seconds` for a blocking command. */
const EXEC_TIMEOUT_SECONDS = 600;
/** The server's default `timeout_seconds` for `runCode`. */
const CODE_TIMEOUT_SECONDS = 60;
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
 * Statuses from which a machine does not become `running` on its own, so
 * `waitRunning` stops. `failed` throws `MachineFailedError`; these throw a
 * `MeadowError` that names the status. `creating`, and any status this SDK
 * does not know, polls again.
 */
const NOT_RUNNING_STATUSES: ReadonlySet<string> = new Set(["paused", "terminating", "terminated"]);

/**
 * The strings the create of a machine sent, so a `MachineFailedError` from
 * `machine.waitRunning()` redacts them too. Held only as long as the machine.
 */
const createSecrets = new WeakMap<Machine, readonly string[]>();

/** Whether the API answered a create with a batch (`object: "list"`) instead of one machine. */
function isBatch(body: unknown): body is MachineBatch {
  return typeof body === "object" && body !== null && (body as { object?: unknown }).object === "list" && Array.isArray((body as { data?: unknown }).data);
}

/** Output fields that print as their length. */
const OUTPUT_FIELDS = ["stdout", "stderr"] as const;

function output<T>(value: T): T {
  return protect(value, [], OUTPUT_FIELDS);
}

/**
 * `/v1/machines`: create machines, run commands in them, move files, and
 * delete them. Reach it as `client.machines`.
 *
 * Every method that takes an id throws `MeadowError` before it sends
 * anything when the id is not 1 to 256 characters of letters, digits, `.`,
 * `_`, `:` and `-`. A status outside 2xx throws the `APIStatusError` subclass
 * for it, such as `NotFoundError` for a machine that does not exist.
 */
export class Machines {
  readonly #core: Core;

  /** The client builds this group. Use `client.machines`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Creates a machine. With `wait: true` the call returns once it is
   * `running`, and its timeout becomes `wait_timeout_seconds` (300 by
   * default) plus 30 seconds. Without it the machine comes back in
   * `creating`: call `waitRunning` before you use it. With no `image`,
   * `image_id` or `snapshot_id`, each provider starts its default image.
   *
   * The call carries an `Idempotency-Key`, and the same key goes with every
   * retry, so a retry cannot start a second machine. A session token sends
   * no key of its own, and then the call is sent once.
   *
   * @param params - The machine to create (image or `snapshot_id`,
   *   resources, `gpu`, `capabilities`, `isolation`, `os`, `provider`
   *   routing, `agent`, `agents`, `profile`, `volumes`, `egress_secrets`,
   *   `machine_secrets`, timeout, network rules, labels), plus
   *   `wait` and `wait_timeout_seconds`. Use `createBatch` for `count`.
   *   `volumes` mounts up to 8 volumes, each `{ id, path, read_only }`. The
   *   first create that mounts a volume binds it to one provider and key, and
   *   every later create that mounts it runs only there, with no fallback.
   *   `read_only` works on Modal only, so it leaves Daytona out.
   *   `isolation: "host"` alone can still route to paid cloud providers and
   *   does not automatically select enrolled BYOC hosts. To target only your
   *   enrolled BYOC Mac or Linux server, pin `provider: { only: ["byoc"] }`
   *   with `isolation: "host"` (one-shot nodes take a startup `command`
   *   without `workdir`; interactive attached hosts are Preview and require
   *   `byoc-attach` and no startup `command`). Paid cloud fallback requires an
   *   ordered `provider.order` list starting with `"byoc"` and
   *   `provider.options.byoc.mode: "owned_first"`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The machine, with methods that act on it. `await using` deletes it at the end of the block.
   * @throws {MachineFailedError} When the machine in the answer is `failed`,
   *   for example every provider failed to start it. `code` is its
   *   `failure_reason`, and `attempts` says what each provider answered.
   * @throws {BadRequestError} With `code` `no_eligible_provider` when no
   *   provider can serve the request; `details.excluded` says why.
   * @throws {UnprocessableEntityError} With `code` `no_provider_key` when no
   *   provider in the route has a usable key in the project.
   *
   * @example
   * ```ts
   * await using machine = await client.machines.create({ image: "python:3.12-slim", wait: true });
   * console.log(machine.id, machine.provider);
   * ```
   */
  async create(params: MachineCreateParams, options: RequestOptions = {}): Promise<Machine> {
    // `count` makes a batch, which createBatch handles; one copy is the default.
    const { wait, wait_timeout_seconds, count: _batchOnly, ...body } = params as MachineCreateParams & { count?: unknown };
    void _batchOnly;
    const secrets = this.#createSecrets(body, options);
    const data = await this.#post(body, wait, wait_timeout_seconds, options);
    const machine = isBatch(data) ? data.data[0]?.machine : data;
    if (!machine) throw machineFailedError({ requestID: requestIDOf(data), secrets, ...(isBatch(data) && { error: data.data[0]?.error, index: 0 }) });
    if (machine.status === "failed") throw machineFailedError({ machine, requestID: requestIDOf(data), secrets });
    const out = new Machine(this, machine, requestIDOf(data));
    createSecrets.set(out, secrets);
    return out;
  }

  /**
   * Creates `count` copies of a machine (1 to 20) in one call. Each copy is
   * its own machine, with its own status. The caps, dollar limits and
   * budgets are checked for the whole batch: when it does not fit, nothing
   * is created. One `Idempotency-Key` covers the batch, so a retry returns
   * the same copies in the same order. With `wait: true` the call waits for
   * every copy, as `create` does for one.
   *
   * @param params - The body of `create`, plus `count`, `wait` and `wait_timeout_seconds`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The copies, in order, each a `Machine` with its methods.
   * @throws {MachineFailedError} When any copy is `failed` or has an
   *   `error`. The copies that did start are not deleted: their ids are in
   *   `startedMachineIds`, so delete them when you do not want them.
   *
   * @example
   * ```ts
   * const copies = await client.machines.createBatch({ snapshot_id: "snap_0000000000000000000000s1", count: 3, wait: true });
   * for (const copy of copies) console.log(copy.id, copy.status);
   * ```
   */
  async createBatch(params: MachineBatchCreateParams, options: RequestOptions = {}): Promise<WithRequestID<Machine[]>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const secrets = this.#createSecrets(body, options);
    const data = await this.#post(body, wait, wait_timeout_seconds, options);
    // `count: 1` answers with one machine, not a batch.
    const items: MachineBatchItem[] = isBatch(data) ? data.data : [{ index: 0, machine: data, error: null }];
    return this.#batch(items, requestIDOf(data), secrets);
  }

  /** The machines of a batch create or a fork, or a `MachineFailedError` for the first copy that failed. */
  #batch(items: MachineBatchItem[], requestID: string | null, secrets: string[]): WithRequestID<Machine[]> {
    const started = items.flatMap((item) => (item.machine && item.machine.status !== "failed" && !item.error ? [item.machine.id] : []));
    const failed = items.find((item) => !item.machine || item.error || item.machine.status === "failed");
    if (failed) {
      throw machineFailedError({
        machine: failed.machine,
        error: failed.error,
        index: failed.index,
        requestID,
        startedMachineIds: started,
        items,
        secrets,
      });
    }
    const out = items.map((item) => new Machine(this, item.machine!, requestID));
    for (const machine of out) createSecrets.set(machine, secrets);
    Object.defineProperty(out, "_request_id", { value: requestID, enumerable: false, writable: false, configurable: true });
    return out as WithRequestID<Machine[]>;
  }

  /** The client's credential and every string of 8 or more characters a create sends, for a `MachineFailedError`. */
  #createSecrets(body: object, options: RequestOptions): string[] {
    return this.#core.sentSecrets(`${this.#core.baseURL}/v1/machines`, body, options);
  }

  /** Sends `POST /v1/machines` for `create` and `createBatch`. */
  async #post(
    body: MachineCreate & { count?: number },
    wait: boolean | undefined,
    waitTimeoutSeconds: number | undefined,
    options: RequestOptions,
  ): Promise<WithRequestID<MachineData | MachineBatch>> {
    const timeout = options.timeout ?? (wait ? serverWaitTimeout(waitTimeoutSeconds ?? CREATE_WAIT_SECONDS) : undefined);
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/machines", {
      params: { query: { wait, wait_timeout_seconds: waitTimeoutSeconds } },
      body,
      fetch: this.#core.fetchFor({
        ...options,
        timeout,
        safe: idempotencyKey !== undefined,
        idempotencyKey,
      }),
    });
    return withRequestID(data as MachineData | MachineBatch);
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
   * const route = await client.machines.previewRoute({ image: "python:3.12-slim" });
   * console.log(route);
   * ```
   */
  async previewRoute(body: MachineCreate, options: RequestOptions = {}): Promise<WithRequestID<MachineRoute>> {
    const { data } = await this.#core.api.POST("/v1/machines/route", {
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Lists machines, newest first. Each item is a `Machine` with its methods.
   *
   * @param params - Filters such as `status`, `active_only` and `label`, plus `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every machine.
   *
   * @example
   * ```ts
   * for await (const machine of client.machines.list({ status: "running" })) {
   *   console.log(machine.id, machine.provider);
   * }
   * ```
   */
  list(params: MachineListParams = {}, options: RequestOptions = {}): PagePromise<Machine> {
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/machines", {
        params: { query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      const body = data!;
      return { ...body, data: (body.data ?? []).map((s) => new Machine(this, s)), _request_id: requestIDOf(body) };
    });
  }

  /**
   * Reads a machine.
   *
   * @param machineId - The machine's `id`.
   * @returns The machine, with methods that act on it.
   * @throws {NotFoundError} When the machine does not exist or the key cannot see it.
   */
  async get(machineId: string, options: RequestOptions = {}): Promise<Machine> {
    return new Machine(this, await this.#read(machineId, options));
  }

  /**
   * Reads a machine's stored status passively without updating idle activity,
   * acquiring a lease, or calling the provider.
   *
   * @param machineId - The machine's `id`.
   * @returns The stored status snapshot.
   * @throws {NotFoundError} When the machine does not exist or the key cannot see it.
   */
  async status(machineId: string, options: RequestOptions = {}): Promise<WithRequestID<MachineStatusSnapshot>> {
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/status", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** The machine object as the API returns it, without the helper methods. */
  async #read(machineId: string, options: RequestOptions = {}): Promise<WithRequestID<MachineData>> {
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Changes one setting on a machine: its outbound `network` rules, lifetime
   * (`timeout_seconds`), idle timeout (`idle_timeout_seconds`, or `null` to
   * turn it off), `labels`, default `env`, size (`resources`), or Daytona
   * `provider_secrets`. Send one category per call.
   * Use `extend_by_seconds` to add time. Each successful call adds time
   * again. Use `timeout_seconds` for a fixed total you can safely retry.
   *
   * @param machineId - The machine's `id`.
   * @param body - One category to change, such as `{ idle_timeout_seconds: 900 }`,
   *   `{ idle_timeout_seconds: null }` or `{ network: ... }`.
   * @returns The updated machine.
   */
  async update(machineId: string, body: MachineUpdate, options: RequestOptions = {}): Promise<Machine> {
    const { data } = await this.#core.api.PATCH("/v1/machines/{machine_id}", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: body.extend_by_seconds === undefined }),
    });
    return new Machine(this, data!);
  }

  /**
   * Deletes a machine. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @returns `null` when it is gone (204), or the machine in `terminating`
   *   when the provider is slow (202): Meadow finishes the teardown in the background.
   */
  async delete(machineId: string, options: RequestOptions = {}): Promise<Machine | null> {
    const { data, response } = await this.#core.api.DELETE("/v1/machines/{machine_id}", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return response.status === 202 && data ? new Machine(this, data) : null;
  }

  /**
   * Runs a command and waits for it to exit. A non-zero exit code is not an
   * error: read `exit_code`. The call's timeout is the command's
   * `timeout_seconds` (600 by default) plus 30 seconds.
   *
   * Sent once on a 5xx, a timeout or a lost connection, because the command
   * may have run. A 429 and a connection that never opened are still retried.
   *
   * @param machineId - The machine's `id`.
   * @param command - A string runs through `sh -c`; an array runs as given.
   * @param params - `cwd`, `env`, `timeout_seconds` and the other exec fields.
   * @returns The exit code and the output. `stdout` and `stderr` are readable
   *   fields that print as their length.
   * @throws {ConflictError} With `code` `machine_not_running` when the machine is not running.
   *
   * @example
   * ```ts
   * const result = await client.machines.exec(machineId, ["python", "run.py"], { cwd: "/work" });
   * console.log(result.exit_code, result.stdout);
   * ```
   */
  async exec(machineId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<WithRequestID<ExecResult>> {
    const timeout = options.timeout ?? serverWaitTimeout(params.timeout_seconds ?? EXEC_TIMEOUT_SECONDS);
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/exec", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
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
   * @param machineId - The machine's `id`.
   * @param command - A string runs through `sh -c`; an array runs as given.
   * @param params - `cwd`, `env`, `stdin`, `timeout_seconds` and the other exec fields.
   * @returns The exec, with its `id` and `status`.
   *
   * @example
   * ```ts
   * const started = await client.machines.execBackground(machineId, "make test");
   * const exec = await client.machines.getExec(machineId, started.id, { wait_seconds: 30 });
   * ```
   */
  async execBackground(machineId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/exec", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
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
   * @param machineId - The machine's `id`.
   * @param command - A string runs through `sh -c`; an array runs as given.
   * @param params - `cwd`, `env`, `timeout_seconds` and the other exec fields.
   * @returns An `ExecStream` that yields `stdout` and `stderr` events, then one `exit` event.
   *
   * @example
   * ```ts
   * const stream = await client.machines.execStream(machineId, "make test");
   * for await (const event of stream) {
   *   if (event.event === "stdout") process.stdout.write(event.data);
   *   else if (event.event === "exit") console.log("exit code", event.exit_code);
   * }
   * ```
   */
  async execStream(machineId: string, command: Command, params: ExecOptions = {}, options: RequestOptions = {}): Promise<ExecStream> {
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const body = { ...params, command, stream: true };
    const req = this.#core.request("POST", `/v1/machines/${pathSegment(machineId, "machineId")}/exec`, {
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
   * @param machineId - The machine's `id`.
   * @param execId - The exec's `id`, from `execBackground`.
   * @param params - `stdout_offset` and `stderr_offset` skip output already
   *   read; `wait_seconds` holds the call until new output or the exit.
   * @returns The exec, with its status and the new output.
   */
  async getExec(machineId: string, execId: string, params: ExecGetParams = {}, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const timeout = options.timeout ?? (params.wait_seconds ? serverWaitTimeout(params.wait_seconds) : undefined);
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/execs/{exec_id}", {
      params: { path: { machine_id: pathId(machineId, "machineId"), exec_id: pathId(execId, "execId") }, query: params },
      fetch: this.#core.fetchFor({ ...options, timeout, safe: true }),
    });
    return withRequestID(output(data!));
  }

  /**
   * Kills a background command. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param execId - The exec's `id`, from `execBackground`.
   * @returns The exec in its final state.
   */
  async killExec(machineId: string, execId: string, options: RequestOptions = {}): Promise<WithRequestID<Exec>> {
    const { data } = await this.#core.api.DELETE("/v1/machines/{machine_id}/execs/{exec_id}", {
      params: { path: { machine_id: pathId(machineId, "machineId"), exec_id: pathId(execId, "execId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(output(data!));
  }

  /**
   * Writes to the stdin of a background command started with `stdin: true`.
   * Sent once on a 5xx, a timeout or a lost connection, because the write may
   * have reached the command.
   *
   * @param machineId - The machine's `id`.
   * @param execId - The exec's `id`, from `execBackground`.
   * @param body - `data` to write, and `close: true` to end the input. Stdin cannot be reopened.
   */
  async writeStdin(machineId: string, execId: string, body: { data?: string; close?: boolean }, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/machines/{machine_id}/execs/{exec_id}/stdin", {
      params: { path: { machine_id: pathId(machineId, "machineId"), exec_id: pathId(execId, "execId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
  }

  /**
   * Writes a file, or with `archive: "tar"` unpacks a tar archive into a
   * directory. The call may take 10 minutes unless `timeout` is set. Safe to
   * repeat.
   *
   * @param machineId - The machine's `id`.
   * @param path - The file's path in the machine, or the directory to unpack into.
   * @param content - The bytes or text to write.
   * @param options - Per-call options, and `archive`.
   *
   * @example
   * ```ts
   * await client.machines.uploadFile(machineId, "/work/data.csv", await readFile("data.csv"));
   * ```
   */
  async uploadFile(
    machineId: string,
    path: string,
    content: string | Uint8Array | ArrayBuffer | Blob,
    options: FileOptions = {},
  ): Promise<void> {
    // maxBytes limits a download; it is taken out so it is not sent on.
    const { archive, maxBytes: _downloadOnly, ...rest } = options;
    void _downloadOnly;
    const req = this.#core.request("PUT", `/v1/machines/${pathSegment(machineId, "machineId")}/files`, {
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
   * @param machineId - The machine's `id`.
   * @param path - The file's path in the machine, or the directory to pack.
   * @param options - Per-call options, `archive`, and `maxBytes` (the
   *   client's `maxDownloadBytes`, 2 GiB, by default).
   * @returns The file's bytes.
   * @throws {ResponseTooLargeError} When the file is larger than `maxBytes`.
   *
   * @example
   * ```ts
   * const bytes = await client.machines.downloadFile(machineId, "/work/out.txt");
   * console.log(new TextDecoder().decode(bytes));
   * ```
   */
  async downloadFile(machineId: string, path: string, options: FileOptions = {}): Promise<Uint8Array> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/machines/${pathSegment(machineId, "machineId")}/files`, {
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
   * @param machineId - The machine's `id`.
   * @param path - The file's path in the machine, or the directory to pack.
   * @param options - Per-call options, `archive`, and `maxBytes` (the
   *   client's `maxDownloadBytes`, 2 GiB, by default).
   * @returns The body. It errors with `ResponseTooLargeError` past `maxBytes`,
   *   and with `APIConnectionError` when the connection fails.
   *
   * @example
   * ```ts
   * const stream = await client.machines.downloadFileStream(machineId, "/work", { archive: "tar" });
   * await stream.pipeTo(Writable.toWeb(createWriteStream("work.tar")));
   * ```
   */
  async downloadFileStream(machineId: string, path: string, options: FileOptions = {}): Promise<ReadableStream<Uint8Array>> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/machines/${pathSegment(machineId, "machineId")}/files`, {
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
   * The public address of a port the machine exposes. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param port - An integer from 1 to 65535. Anything else throws `MeadowError` before a request.
   * @returns The address. `url` and `headers` are readable fields that do not print.
   */
  async getPortAccess(machineId: string, port: number, options: RequestOptions = {}): Promise<WithRequestID<PortAccess>> {
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/ports/{port}", {
      params: { path: { machine_id: pathId(machineId, "machineId"), port: pathPort(port) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["url", "headers"]));
  }

  /**
   * SSH access to a machine created with `ssh: true`.
   *
   * @param machineId - The machine's `id`.
   * @returns The host, port, user name and private key. `username` and
   *   `private_key` are readable fields that do not print.
   */
  async createSSHAccess(machineId: string, options: RequestOptions = {}): Promise<WithRequestID<SSHAccess>> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/ssh", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["username", "private_key", "password"]));
  }

  /**
   * Stops a `running` machine and keeps its files. Its processes end. The
   * machine becomes `paused`, still counts toward `max_machines`, and still
   * ends at `expires_at`. Pausing a `paused` machine changes nothing. Only a
   * machine created with `capabilities: ["pause"]`, on a provider that can
   * pause, can pause. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @returns The machine, `paused` with `paused_at` set.
   * @throws {BadRequestError} With `code` `unsupported` when the machine cannot pause.
   * @throws {ConflictError} When the machine is neither `running` nor `paused`.
   */
  async pause(machineId: string, options: RequestOptions = {}): Promise<Machine> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/pause", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Machine(this, data!);
  }

  /**
   * Starts a `paused` machine again on the same provider. Its files are as
   * they were; processes start again from the image. Resuming a `running`
   * machine changes nothing. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @returns The machine, `running` with `paused_at` null.
   * @throws {ConflictError} When the machine is neither `paused` nor `running`, or is past its `expires_at`.
   */
  async resume(machineId: string, options: RequestOptions = {}): Promise<Machine> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/resume", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Machine(this, data!);
  }

  /**
   * Saves a running machine's files, and with `memory: true` its memory and
   * processes, as a snapshot. Start machines from it with `snapshot_id` on
   * `create` or `createBatch`. The snapshot stays on the provider and key of
   * the machine. Without `wait` it is usually `creating`: call
   * `client.snapshots.waitReady`. With `wait: true` the call's timeout is
   * `wait_timeout_seconds` (600 by default) plus 30 seconds.
   *
   * The call carries an `Idempotency-Key`. It is still sent once on a 5xx or
   * a lost connection. A 429 is retried.
   *
   * @param machineId - The machine's `id`.
   * @param params - `memory`, `end_machine` (Modal ends the source on a
   *   memory snapshot), `name` and `ttl_seconds`, plus `wait` and `wait_timeout_seconds`.
   * @returns The snapshot, `creating` or `ready`.
   * @throws {BadRequestError} With `code` `unsupported` when the provider or
   *   the machine cannot take this snapshot, such as a machine created with `agent`.
   * @throws {ConflictError} When the machine is not `running`.
   *
   * @example
   * ```ts
   * const snapshot = await client.machines.snapshot(machineId, { name: "after-setup" });
   * const ready = await client.snapshots.waitReady(snapshot.id);
   * await using copy = await client.machines.create({ snapshot_id: ready.id, wait: true });
   * ```
   */
  async snapshot(machineId: string, params: SnapshotCreateParams = {}, options: RequestOptions = {}): Promise<WithRequestID<Snapshot>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const timeout = options.timeout ?? (wait ? serverWaitTimeout(wait_timeout_seconds ?? SNAPSHOT_WAIT_SECONDS) : undefined);
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/snapshot", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: { wait, wait_timeout_seconds } },
      body,
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false, idempotencyKey: this.#core.idempotencyKeyFor(options) }),
    });
    return withRequestID(data!);
  }

  /**
   * A PNG of the machine's screen. Meadow starts the desktop on the first
   * desktop call, which takes a few seconds. Available on supported
   * desktop-capable providers such as Daytona Linux and macOS, InstaBox
   * Firecracker Linux, E2B, Blaxel, Boat, Agent 37, Kernel, and Munito
   * (container images such as Daytona's need the desktop packages, which the
   * default image includes). Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @returns The PNG's bytes.
   * @throws {BadRequestError} With `code` `unsupported` when the machine has no
   *   desktop: `details.capability` is `desktop`, or `details.missing` names
   *   the packages the image lacks.
   *
   * @example
   * ```ts
   * await writeFile("screen.png", await client.machines.getDesktopScreen(machineId));
   * ```
   */
  async getDesktopScreen(machineId: string, options: RequestOptions = {}): Promise<Uint8Array> {
    const req = this.#core.request("GET", `/v1/machines/${pathSegment(machineId, "machineId")}/desktop/screen`);
    const response = await this.#core.send(req, {
      ...options,
      safe: true,
      maxBytes: this.#core.maxDownloadBytes,
      headers: { Accept: "image/png, application/json", ...options.headers },
    });
    return bufferedBytes(response);
  }

  /**
   * A short-lived link to the machine's live desktop, for a person or an
   * agent to watch it and, unless `view_only`, take over the mouse and
   * keyboard. Available on supported desktop-capable providers such as
   * Daytona Linux and macOS, InstaBox Firecracker Linux, E2B, Blaxel, Boat,
   * Agent 37, Kernel, and Munito. `kind` is `meadow_proxy` (`url` opens
   * Meadow's viewer page, while `websocket_url` and the single-use `ticket`
   * serve your own client), `novnc_page` (a browser page in `url`) or
   * `vnc_websocket` (only `websocket_url`). The link and ticket are bearer
   * credentials: `url`, `websocket_url` and `ticket` are readable fields that
   * do not print. Safe to repeat; each call returns a new link.
   *
   * @param machineId - The machine's `id`.
   * @param params - `ttl_seconds` (60 to 14400, 900 by default; Meadow
   *   shortens it to the machine's remaining lifetime) and `view_only`.
   * @returns The link, with `kind`, `url`, `websocket_url`, `ticket`, `expires_at` and `view_only`.
   * @throws {FeatureDisabledError} When the `desktop-stream` feature is off for the account.
   * @throws {BadRequestError} With `code` `unsupported` when the machine's provider or image has no live desktop.
   *
   * @example
   * ```ts
   * const stream = await client.machines.getDesktopStream(machineId, { view_only: true, ttl_seconds: 600 });
   * console.log(stream.kind, stream.expires_at); // open stream.url in a browser; do not log it
   * ```
   */
  async getDesktopStream(machineId: string, params: DesktopStreamParams = {}, options: RequestOptions = {}): Promise<WithRequestID<DesktopStream>> {
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/desktop/stream", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["url", "websocket_url", "ticket"]));
  }

  /**
   * Sends one input to the machine's desktop: a `click` (`x`, `y`), a `drag`
   * (`x`, `y`, `to_x`, `to_y`), a `scroll` (`x`, `y`, `direction`,
   * `amount`), `text` (`text`) or a `key` press (`keys`, such as
   * `["ctrl", "c"]`). Sent once on a 5xx, a timeout or a lost connection,
   * because the input may have reached the desktop.
   *
   * @param machineId - The machine's `id`.
   * @param input - The input, with its `type` and the fields that type needs.
   * @throws {BadRequestError} With `code` `parameter_missing` or
   *   `parameter_invalid` for a bad input, or `unsupported` when the machine
   *   has no desktop.
   *
   * @example
   * ```ts
   * await client.machines.sendDesktopInput(machineId, { type: "click", x: 512, y: 384 });
   * await client.machines.sendDesktopInput(machineId, { type: "key", keys: ["ctrl", "c"] });
   * ```
   */
  async sendDesktopInput(machineId: string, input: DesktopInput, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/machines/{machine_id}/desktop/input", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      body: input,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
  }

  /**
   * Signs a `running` machine in to one more coding agent from a stored
   * sign-in, without making the machine again. The same ownership and
   * environment rules apply as on create. Sent once on a 5xx, a timeout or a
   * lost connection.
   *
   * @param machineId - The machine's `id`.
   * @param body - `agent` (such as `claude-code`, `codex` or `antigravity`),
   *   `sign_in` (the stored sign-in's name, `default` when left out) and
   *   `replace` (write over a sign-in the machine already has).
   * @returns The machine, with the agent in `agents`.
   * @throws {PermissionDeniedError} With `code` `agent_sign_in_not_yours` for another person's sign-in.
   *
   * @example
   * ```ts
   * await client.machines.attachAgentSignIn(machineId, { agent: "codex" });
   * ```
   */
  async attachAgentSignIn(machineId: string, body: AttachAgentSignIn, options: RequestOptions = {}): Promise<Machine> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/agent-sign-ins", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return new Machine(this, data!);
  }

  /**
   * Copies a `running` machine into `count` new machines (1 to 20) on the
   * same provider and key. The source keeps running. Each fork is its own
   * machine. With `wait: true` the call waits for every fork, and its timeout
   * becomes `wait_timeout_seconds` (300 by default) plus 30 seconds.
   *
   * The call carries an `Idempotency-Key`, and the same key goes with every
   * retry, so a retry cannot make a second set of forks.
   *
   * @param machineId - The source machine's `id`.
   * @param params - `count`, `name`, `labels`, `volumes` and `resources`, plus `wait` and `wait_timeout_seconds`.
   * @param options - Per-call options. `idempotencyKey` sets the key.
   * @returns The forks, in order, each a `Machine` with its methods.
   * @throws {MachineFailedError} When any fork is `failed` or has an
   *   `error`. The forks that did start are in `startedMachineIds`.
   * @throws {BadRequestError} With `code` `unsupported` when the provider cannot fork the machine.
   *
   * @example
   * ```ts
   * const forks = await client.machines.fork(machineId, { count: 2, wait: true });
   * ```
   */
  async fork(machineId: string, params: MachineForkParams = {}, options: RequestOptions = {}): Promise<WithRequestID<Machine[]>> {
    const { wait, wait_timeout_seconds, ...body } = params;
    const id = pathId(machineId, "machineId");
    const secrets = this.#core.sentSecrets(`${this.#core.baseURL}/v1/machines/${pathSegment(id, "machineId")}/fork`, body, options);
    const timeout = options.timeout ?? (wait ? serverWaitTimeout(wait_timeout_seconds ?? CREATE_WAIT_SECONDS) : undefined);
    const idempotencyKey = this.#core.idempotencyKeyFor(options);
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/fork", {
      params: { path: { machine_id: id }, query: { wait, wait_timeout_seconds } },
      body,
      fetch: this.#core.fetchFor({ ...options, timeout, safe: idempotencyKey !== undefined, idempotencyKey }),
    });
    const fork = withRequestID(data!);
    return this.#batch(fork.data, requestIDOf(fork), secrets);
  }

  /**
   * Asks the provider to recover a running machine from an error state it
   * can recover from. A healthy machine comes back unchanged. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @returns The machine.
   * @throws {BadRequestError} With `code` `unsupported` when the provider or the machine's state cannot recover.
   */
  async recover(machineId: string, options: RequestOptions = {}): Promise<Machine> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/recover", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return new Machine(this, data!);
  }

  /**
   * Reads the provider's log of the machine, oldest first. Meadow passes it
   * through and stores nothing. A line can hold anything the machine
   * printed, secrets included. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param params - `stream`, `level`, `search`, `direction`, `tail`, `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every line.
   *
   * @example
   * ```ts
   * for await (const line of client.machines.logs(machineId, { tail: true, limit: 100 })) console.log(line.message);
   * ```
   */
  logs(machineId: string, params: MachineLogParams = {}, options: RequestOptions = {}): PagePromise<MachineLogEntry> {
    const id = pathId(machineId, "machineId");
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/logs", {
        params: { path: { machine_id: id }, query: withCursor(params, cursor) },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads the machine's current CPU, memory and disk use. `source` says
   * whether the provider or a short script in the machine measured it.
   * Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param params - `start` and `end`, for providers that keep past samples.
   * @returns The sample, and past `samples` when the provider has them.
   */
  async metrics(machineId: string, params: MachineMetricsParams = {}, options: RequestOptions = {}): Promise<WithRequestID<MachineMetrics>> {
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/metrics", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Reloads every volume mounted in a `running` machine, so commits from
   * other machines show. Blocks until the reload ends (up to 55 seconds on
   * Modal). Only Modal can reload today. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @throws {BadRequestError} With `code` `unsupported` on another provider, or when no volume is mounted.
   */
  async reloadVolumes(machineId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/machines/{machine_id}/volumes/reload", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Makes a port reachable by anyone with its URL, with no header. The
   * project needs `allow_public_ports: true`. The port must be listed in
   * `ports` at create. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param port - An integer from 1 to 65535. Anything else throws `MeadowError` before a request.
   * @param params - `ttl_seconds` (60 to 3600) and `cors_origins`.
   * @returns The address. `url` and `headers` are readable fields that do not print.
   * @throws {PermissionDeniedError} With `code` `public_ports_not_allowed` while the project does not allow public ports.
   */
  async publishPort(machineId: string, port: number, params: PortPublish = {}, options: RequestOptions = {}): Promise<WithRequestID<PortAccess>> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/ports/{port}", {
      params: { path: { machine_id: pathId(machineId, "machineId"), port: pathPort(port) } },
      body: { ...params, public: true },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, ["url", "headers"]));
  }

  /**
   * Ends the public access `publishPort` gave a port. A port that is not
   * public is not an error. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param port - An integer from 1 to 65535.
   * @throws {BadRequestError} With `code` `unsupported` when the provider cannot take the link back (Daytona).
   */
  async unpublishPort(machineId: string, port: number, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/machines/{machine_id}/ports/{port}", {
      params: { path: { machine_id: pathId(machineId, "machineId"), port: pathPort(port) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Revokes every SSH credential the provider issued for the machine. The
   * machine must be `running` and created with `ssh: true`. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @throws {BadRequestError} When the provider cannot revoke, such as Modal.
   */
  async revokeSSHAccess(machineId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/machines/{machine_id}/ssh", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Lists the entries of a directory, hidden ones included, sorted by the
   * bytes of their names. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param path - The directory's path in the machine.
   * @param params - `limit` and `cursor`.
   * @returns Await it for one page, or iterate it with `for await` for every entry.
   *
   * @example
   * ```ts
   * for await (const entry of client.machines.listFiles(machineId, "/work")) console.log(entry.type, entry.path);
   * ```
   */
  listFiles(machineId: string, path: string, params: FileListParams = {}, options: RequestOptions = {}): PagePromise<FileEntry> {
    const id = pathId(machineId, "machineId");
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/files/list", {
        params: { path: { machine_id: id }, query: { ...withCursor(params, cursor), path } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return data!;
    });
  }

  /**
   * Reads what is at a path: its type, size, mode and last change. A link
   * is not followed. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param path - The path in the machine.
   * @returns The entry.
   * @throws {NotFoundError} When nothing is at `path`.
   */
  async statFile(machineId: string, path: string, options: RequestOptions = {}): Promise<WithRequestID<FileEntry>> {
    const { data } = await this.#core.api.GET("/v1/machines/{machine_id}/files/stat", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: { path } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Deletes a file, a link, or with `recursive: true` a directory and all
   * it holds. A link is never followed. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param path - The path in the machine. Not `/`.
   * @param params - `recursive`, needed for a directory.
   * @throws {BadRequestError} With `code` `is_a_directory` for a directory without `recursive`.
   */
  async deleteFile(machineId: string, path: string, params: FileDeleteParams = {}, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/machines/{machine_id}/files", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: { ...params, path } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Moves a file, link or directory to a new path, and makes the parent
   * directories of `to`. Sent once on a 5xx, a timeout or a lost connection,
   * because a second move would find nothing at `path`.
   *
   * @param machineId - The machine's `id`.
   * @param path - What to move.
   * @param to - The new path itself, never a directory to move into.
   * @param params - `overwrite`, to replace a file or link at `to`.
   * @throws {BadRequestError} With `code` `path_exists` when something is at `to`.
   */
  async moveFile(machineId: string, path: string, to: string, params: FileMoveParams = {}, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/machines/{machine_id}/files/move", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: { ...params, path, to } },
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
  }

  /**
   * Makes a directory and any missing parents. A directory already there is
   * not an error. Safe to repeat.
   *
   * @param machineId - The machine's `id`.
   * @param path - The directory's path in the machine.
   * @throws {BadRequestError} With `code` `path_exists` when something else is at `path`.
   */
  async makeDirectory(machineId: string, path: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/machines/{machine_id}/files/mkdir", {
      params: { path: { machine_id: pathId(machineId, "machineId") }, query: { path } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /**
   * Runs code in a kept interpreter and waits for it to end. Code that
   * raises still returns, with `error` set. The machine needs
   * `capabilities: ["code_interpreter"]`. The call's timeout is the code's
   * `timeout_seconds` (60 by default) plus 30 seconds. Sent once on a 5xx, a
   * timeout or a lost connection, because the code may have run.
   *
   * @param machineId - The machine's `id`.
   * @param body - `language`, `code`, and `context_id` or `new_context` to keep state between calls.
   * @returns The output, the rich `results` and any `error`. `stdout` and
   *   `stderr` are readable fields that print as their length.
   *
   * @example
   * ```ts
   * const run = await client.machines.runCode(machineId, { language: "python", code: "print(1 + 1)" });
   * console.log(run.stdout);
   * ```
   */
  async runCode(machineId: string, body: CodeRun, options: RequestOptions = {}): Promise<WithRequestID<CodeRunResult>> {
    const timeout = options.timeout ?? serverWaitTimeout(body.timeout_seconds ?? CODE_TIMEOUT_SECONDS);
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/code", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, timeout, safe: false }),
    });
    return withRequestID(output(data as CodeRunResult));
  }

  /**
   * Sends up to 20 desktop inputs in order in one call, and with
   * `screenshot_after: true` returns the screen in the same answer. Each
   * action follows the rules of `sendDesktopInput`. Sent once on a 5xx, a
   * timeout or a lost connection, because the inputs may have reached the desktop.
   *
   * @param machineId - The machine's `id`.
   * @param body - `actions`, `wait_ms`, `screenshot_after`, `format`, `quality` and `scale`.
   * @returns How many actions were sent, and the screenshot. `screenshot_base64` is a readable field that prints as its length.
   *
   * @example
   * ```ts
   * const result = await client.machines.desktopActions(machineId, {
   *   actions: [{ type: "click", x: 512, y: 384 }, { type: "text", text: "hello" }],
   *   screenshot_after: true,
   * });
   * ```
   */
  async desktopActions(machineId: string, body: DesktopActions, options: RequestOptions = {}): Promise<WithRequestID<DesktopActionsResult>> {
    const { data } = await this.#core.api.POST("/v1/machines/{machine_id}/desktop/actions", {
      params: { path: { machine_id: pathId(machineId, "machineId") } },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(protect(data!, [], ["screenshot_base64"]));
  }

  /**
   * Polls until the machine is `running`. `timeout` bounds the whole wait:
   * each poll may take only the time left (and at most the client's
   * `timeout`), and the pause between polls is cut to the time left. No poll
   * runs after the time is up, so a machine that starts later is never
   * reported as running.
   *
   * `creating` and any status this SDK does not know poll again, since
   * the API can add statuses.
   *
   * @param machineId - The machine's `id`.
   * @param options - `timeout` (5 minutes), `interval` (1 second) and `signal`.
   * @returns The running machine.
   * @throws {MachineFailedError} When the machine becomes `failed`.
   * @throws {MeadowError} "The machine is paused." (or `terminating`,
   *   `terminated`) when it reaches a status it does not leave on its own,
   *   and "The machine was still creating when the wait ended." (naming the
   *   last status read) when `timeout` runs out.
   * @throws {APIUserAbortError} When `signal` aborts.
   */
  async waitRunning(machineId: string, options: WaitOptions = {}): Promise<Machine> {
    // The client's credential and header values, redacted from a MachineFailedError.
    const secrets = this.#core.sentSecrets(this.#core.baseURL, undefined, options);
    const machine = await poll({
      core: this.#core,
      options,
      defaultTimeout: WAIT_RUNNING_TIMEOUT_MS,
      defaultInterval: WAIT_RUNNING_INTERVAL_MS,
      names: { timeout: "waitRunning timeout", interval: "waitRunning interval" },
      read: (o) => this.#read(machineId, o),
      done: (s) => {
        const status: string = s.status;
        if (status === "running") return true;
        if (status === "failed") throw machineFailedError({ machine: s, requestID: requestIDOf(s), secrets });
        if (NOT_RUNNING_STATUSES.has(status)) throw machineStateError(status, s.failure_reason);
        return false;
      },
      timedOut: (last) => machineWaitTimeoutError(last?.status),
    });
    return new Machine(this, machine);
  }
}

/** Every field of the API's machine object, copied one by one onto `Machine`. */
export const MACHINE_FIELDS = [
  "object",
  "id",
  "project_id",
  "name",
  "status",
  "failure_reason",
  "failure_summary",
  "provider",
  "provider_machine_id",
  "attempts",
  "skipped_providers",
  "resources",
  "labels",
  "ports",
  "ssh",
  "agent_sign_in_pools",
  "network",
  "created_at",
  "started_at",
  "expires_at",
  "terminated_at",
  "cost",
  "paused_at",
  "resumed_at",
  "paused_delete_at",
  "image",
  "gpu",
  "os",
  "isolation",
  "region",
  "capabilities",
  "snapshot_id",
  "machine_secrets",
  "model_access_key_id",
  "webhook_signed",
  "environment_id",
  "no_env",
  "auto_extend_on_prompt",
  "auto_extend_while_active",
  "expiring_warning_seconds",
  "private_owner_only",
  "owner_user_id",
  "provider_secrets",
  "bucket_mounts",
  "workload_identity",
  "sidecars",
  "mcp_servers",
  "volumes",
  "billing",
  "persistent_storage",
  "agent",
  "agent_sign_in",
  "agents",
  "timeout_seconds",
  "idle_timeout_seconds",
  "network_usage",
  "always_on",
  "status_reason",
  "queue_expires_at",
  "queue_reason",
  "poll_after_seconds",
  "always_on_window",
] as const satisfies readonly (keyof MachineData)[];

// A compile-time check that MACHINE_FIELDS lists every field of MachineData.
// When the spec adds a field, this line fails to type check and names it.
type MissingMachineField = Exclude<keyof MachineData, (typeof MACHINE_FIELDS)[number]>;
const everyMachineField: [MissingMachineField] extends [never] ? true : MissingMachineField = true;
void everyMachineField;

/**
 * Copies the fields in `MACHINE_FIELDS` from `data` onto `target`, and
 * removes the ones `data` lacks. Sets `_request_id`, not enumerable.
 */
function copyFields(target: Machine, data: MachineData, requestID: string | null = requestIDOf(data)): void {
  const source = data as unknown as Record<string, unknown>;
  const dest = target as unknown as Record<string, unknown>;
  Object.defineProperty(dest, "_request_id", { value: requestID, enumerable: false, writable: false, configurable: true });
  for (const field of MACHINE_FIELDS) {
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
export interface Machine extends MachineData {}

/**
 * A machine: the fields of the API object, such as `id`, `status` and
 * `provider`, and methods that act on it. Each method is the
 * `client.machines` method of the same name with this machine's id.
 *
 * `await using machine = await client.machines.create(...)` deletes it when
 * the block ends. Only the fields in `MACHINE_FIELDS` are copied, so a field
 * the server adds can never replace a method. `JSON.stringify(machine)`
 * gives the API object.
 *
 * @example
 * ```ts
 * await using machine = await client.machines.create({ image: "python:3.12-slim", wait: true });
 * const result = await machine.exec("python --version");
 * console.log(result.stdout);
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class Machine implements AsyncDisposable {
  readonly #machines: Machines;
  /**
   * Meadow's id for the request that last read this machine (create, get,
   * list, refresh or waitRunning), or `null`. Not enumerable.
   */
  declare readonly _request_id: string | null;

  /**
   * The `client.machines` methods build machines; code that uses the SDK
   * only reads them. `requestID` replaces the one `data` carries, for a
   * machine read from a batch.
   */
  constructor(machines: Machines, data: MachineData, requestID: string | null = requestIDOf(data)) {
    this.#machines = machines;
    copyFields(this, data, requestID);
  }

  /** The API object, without the methods. */
  toJSON(): MachineData {
    const out: Record<string, unknown> = {};
    const self = this as unknown as Record<string, unknown>;
    for (const field of MACHINE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(self, field)) out[field] = self[field];
    }
    return out as unknown as MachineData;
  }

  /** Runs a command and waits for it to exit. See `Machines.exec`. */
  exec(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<WithRequestID<ExecResult>> {
    return this.#machines.exec(this.id, command, params, options);
  }

  /** Starts a command in the background. See `Machines.execBackground`. */
  execBackground(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<WithRequestID<Exec>> {
    return this.#machines.execBackground(this.id, command, params, options);
  }

  /** Runs a command and streams its output. See `Machines.execStream`. */
  execStream(command: Command, params?: ExecOptions, options?: RequestOptions): Promise<ExecStream> {
    return this.#machines.execStream(this.id, command, params, options);
  }

  /** Writes a file, or unpacks a tar archive. See `Machines.uploadFile`. */
  uploadFile(path: string, content: string | Uint8Array | ArrayBuffer | Blob, options?: FileOptions): Promise<void> {
    return this.#machines.uploadFile(this.id, path, content, options);
  }

  /** Reads a file, or a directory as a tar archive, into memory. See `Machines.downloadFile`. */
  downloadFile(path: string, options?: FileOptions): Promise<Uint8Array> {
    return this.#machines.downloadFile(this.id, path, options);
  }

  /** Reads a file, or a directory as a tar archive, as a stream. See `Machines.downloadFileStream`. */
  downloadFileStream(path: string, options?: FileOptions): Promise<ReadableStream<Uint8Array>> {
    return this.#machines.downloadFileStream(this.id, path, options);
  }

  /** Reads the machine again and updates these fields and `_request_id`. Returns this machine. */
  async refresh(options?: RequestOptions): Promise<this> {
    const latest = await this.#machines.get(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Reads the machine's stored status passively without touching idle activity. See `Machines.status`. */
  getStatus(options?: RequestOptions): Promise<WithRequestID<MachineStatusSnapshot>> {
    return this.#machines.status(this.id, options);
  }

  /** Changes one setting on the machine, then updates these fields. See `Machines.update`. */
  async update(body: MachineUpdate, options?: RequestOptions): Promise<this> {
    const latest = await this.#machines.update(this.id, body, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /**
   * Polls until the machine is `running`, then updates these fields. See
   * `Machines.waitRunning`. A `MachineFailedError` also redacts what the
   * create of this machine sent, such as its `env` values.
   */
  async waitRunning(options?: WaitOptions): Promise<this> {
    let latest: Machine;
    try {
      latest = await this.#machines.waitRunning(this.id, options);
    } catch (err) {
      const sent = createSecrets.get(this);
      if (err instanceof MachineFailedError && sent) {
        throw machineFailedError({ machine: err.machine, requestID: err.requestID, secrets: sent });
      }
      throw err;
    }
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Pauses the machine, then updates these fields. See `Machines.pause`. */
  async pause(options?: RequestOptions): Promise<this> {
    const latest = await this.#machines.pause(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Resumes the paused machine, then updates these fields. See `Machines.resume`. */
  async resume(options?: RequestOptions): Promise<this> {
    const latest = await this.#machines.resume(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Takes a snapshot of the machine. See `Machines.snapshot`. */
  snapshot(params?: SnapshotCreateParams, options?: RequestOptions): Promise<WithRequestID<Snapshot>> {
    return this.#machines.snapshot(this.id, params, options);
  }

  /** A PNG of the machine's screen. See `Machines.getDesktopScreen`. */
  getDesktopScreen(options?: RequestOptions): Promise<Uint8Array> {
    return this.#machines.getDesktopScreen(this.id, options);
  }

  /** A short-lived link to the machine's live desktop. See `Machines.getDesktopStream`. */
  getDesktopStream(params?: DesktopStreamParams, options?: RequestOptions): Promise<WithRequestID<DesktopStream>> {
    return this.#machines.getDesktopStream(this.id, params, options);
  }

  /** Sends one input to the machine's desktop. See `Machines.sendDesktopInput`. */
  sendDesktopInput(input: DesktopInput, options?: RequestOptions): Promise<void> {
    return this.#machines.sendDesktopInput(this.id, input, options);
  }

  /** Signs the machine in to one more coding agent, then updates these fields. See `Machines.attachAgentSignIn`. */
  async attachAgentSignIn(body: AttachAgentSignIn, options?: RequestOptions): Promise<this> {
    const latest = await this.#machines.attachAgentSignIn(this.id, body, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Copies the machine into new machines. See `Machines.fork`. */
  fork(params?: MachineForkParams, options?: RequestOptions): Promise<WithRequestID<Machine[]>> {
    return this.#machines.fork(this.id, params, options);
  }

  /** Asks the provider to recover the machine, then updates these fields. See `Machines.recover`. */
  async recover(options?: RequestOptions): Promise<this> {
    const latest = await this.#machines.recover(this.id, options);
    copyFields(this, latest.toJSON(), latest._request_id);
    return this;
  }

  /** Reads the provider's log of the machine. See `Machines.logs`. */
  logs(params?: MachineLogParams, options?: RequestOptions): PagePromise<MachineLogEntry> {
    return this.#machines.logs(this.id, params, options);
  }

  /** Reads the machine's CPU, memory and disk use. See `Machines.metrics`. */
  metrics(params?: MachineMetricsParams, options?: RequestOptions): Promise<WithRequestID<MachineMetrics>> {
    return this.#machines.metrics(this.id, params, options);
  }

  /** Reloads the machine's mounted volumes. See `Machines.reloadVolumes`. */
  reloadVolumes(options?: RequestOptions): Promise<void> {
    return this.#machines.reloadVolumes(this.id, options);
  }

  /** Makes a port public. See `Machines.publishPort`. */
  publishPort(port: number, params?: PortPublish, options?: RequestOptions): Promise<WithRequestID<PortAccess>> {
    return this.#machines.publishPort(this.id, port, params, options);
  }

  /** Ends a port's public access. See `Machines.unpublishPort`. */
  unpublishPort(port: number, options?: RequestOptions): Promise<void> {
    return this.#machines.unpublishPort(this.id, port, options);
  }

  /** Revokes the machine's SSH credentials. See `Machines.revokeSSHAccess`. */
  revokeSSHAccess(options?: RequestOptions): Promise<void> {
    return this.#machines.revokeSSHAccess(this.id, options);
  }

  /** Lists a directory. See `Machines.listFiles`. */
  listFiles(path: string, params?: FileListParams, options?: RequestOptions): PagePromise<FileEntry> {
    return this.#machines.listFiles(this.id, path, params, options);
  }

  /** Reads what is at a path. See `Machines.statFile`. */
  statFile(path: string, options?: RequestOptions): Promise<WithRequestID<FileEntry>> {
    return this.#machines.statFile(this.id, path, options);
  }

  /** Deletes a file, a link or a directory. See `Machines.deleteFile`. */
  deleteFile(path: string, params?: FileDeleteParams, options?: RequestOptions): Promise<void> {
    return this.#machines.deleteFile(this.id, path, params, options);
  }

  /** Moves a file, link or directory. See `Machines.moveFile`. */
  moveFile(path: string, to: string, params?: FileMoveParams, options?: RequestOptions): Promise<void> {
    return this.#machines.moveFile(this.id, path, to, params, options);
  }

  /** Makes a directory and its parents. See `Machines.makeDirectory`. */
  makeDirectory(path: string, options?: RequestOptions): Promise<void> {
    return this.#machines.makeDirectory(this.id, path, options);
  }

  /** Runs code in a kept interpreter. See `Machines.runCode`. */
  runCode(body: CodeRun, options?: RequestOptions): Promise<WithRequestID<CodeRunResult>> {
    return this.#machines.runCode(this.id, body, options);
  }

  /** Sends a batch of desktop inputs. See `Machines.desktopActions`. */
  desktopActions(body: DesktopActions, options?: RequestOptions): Promise<WithRequestID<DesktopActionsResult>> {
    return this.#machines.desktopActions(this.id, body, options);
  }

  /** Deletes the machine. Returns the machine in `terminating` when the provider is slow, else `null`. See `Machines.delete`. */
  delete(options?: RequestOptions): Promise<Machine | null> {
    return this.#machines.delete(this.id, options);
  }

  /** Deletes the machine at the end of an `await using` block. A machine that is already gone is not an error. */
  async [Symbol.asyncDispose](): Promise<void> {
    try {
      await this.delete();
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    }
  }
}
