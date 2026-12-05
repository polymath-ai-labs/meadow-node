/**
 * Every error the SDK throws, and the helpers that build their messages.
 *
 * Text that comes from the server or from a failure is sanitized here before
 * it reaches a message (see `sanitizeField`). The other modules pass raw
 * values in and never build a message from a template themselves.
 */
import type { components } from "./generated/schema.js";

/** Meadow's error envelope: `{ "error": { type, code, message, param, details, attempts }, "request_id" }`. */
export type ErrorBody = components["schemas"]["Error"];
/** One provider Meadow tried for a sandbox, as listed in `error.attempts` and a sandbox's `attempts`. */
export type Attempt = components["schemas"]["Attempt"];
/** One copy of a batch create, as the API returns it. */
type BatchItem = components["schemas"]["SandboxBatchItem"];
/** A sandbox as the API returns it. */
type SandboxBody = components["schemas"]["Sandbox"];

/** The most characters of the server's `error.message` an error carries. */
export const MAX_MESSAGE_CHARS = 500;
/** The most characters of `type`, `code`, `param` and `requestID`. */
export const MAX_FIELD_CHARS = 128;

/** Text shaped like a credential, replaced by `[redacted]` in every shown field. */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /mdw_[A-Za-z0-9_-]{8,}/g,
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /sk-(?:proj-)?[A-Za-z0-9_-]{16,}/g,
  /Bearer\s+\S+/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /xai-[A-Za-z0-9]{16,}/g,
  /ak-[A-Za-z0-9]{10,}/g,
  /as-[A-Za-z0-9]{10,}/g,
  /dtn_[A-Za-z0-9]{8,}/g,
  /whsec_[A-Za-z0-9+/=_-]{8,}/g,
];

/** A control character (C0, DEL or C1) as `\uXXXX`; any other character as it is. */
function escapeControl(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  const isControl = code < 0x20 || (code >= 0x7f && code <= 0x9f);
  return isControl ? `\\u${code.toString(16).padStart(4, "0")}` : ch;
}

/**
 * A server string made safe to show, in four steps:
 *
 * 1. `undefined` unless `value` is a string.
 * 2. Each of `secrets` (longest first) and anything shaped like a key becomes `[redacted]`.
 * 3. Control characters become `\uXXXX`.
 * 4. Text longer than `limit` characters is cut to end in `...`. An escape is
 *    never cut in half.
 */
export function sanitizeField(value: unknown, limit: number, secrets: readonly string[] = []): string | undefined {
  if (typeof value !== "string") return undefined;
  let text = value;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    if (secret) text = text.split(secret).join("[redacted]");
  }
  for (const shape of SECRET_SHAPES) text = text.replace(shape, "[redacted]");
  const pieces = Array.from(text, escapeControl);
  const escaped = pieces.join("");
  if (escaped.length <= limit) return escaped;
  let cut = "";
  for (const piece of pieces) {
    if (cut.length + piece.length > limit - 3) break;
    cut += piece;
  }
  return `${cut}...`;
}

/** `sanitizeField` for a message: at most 500 characters, `""` when it is not a string. */
export function sanitize(text: unknown, secrets: readonly string[] = []): string {
  return sanitizeField(text, MAX_MESSAGE_CHARS, secrets) ?? "";
}

/** Defines a read-only property that `console.log`, `util.inspect` and `JSON.stringify` leave out. */
function defineHidden(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, enumerable: false, writable: false, configurable: true });
}

/**
 * The text of a status error, the same in every Meadow SDK:
 * `404 sandbox_not_found: no such sandbox (request_id: req_123)`. The code and
 * the request id are left out when the answer had none, and an empty message
 * reads `(no message)`. When the error has `details`, they follow the
 * message as compact JSON: `400 no_eligible_provider: ... details:
 * {"excluded":[...]} (request_id: req_123)`. Then `hint: ...` and
 * `docs: URL` when the answer has `hint` and `docs_url`. Each part is sanitized and cut
 * before it goes in, so the request id is never cut off.
 */
function statusErrorText(
  status: number,
  code: string | undefined,
  message: string,
  requestID: string | undefined,
  details?: string,
  hint?: string,
  docsURL?: string,
): string {
  let text = code ? `${status} ${code}: ` : `${status}: `;
  text += message || "(no message)";
  if (details) text += ` details: ${details}`;
  if (hint) text += ` hint: ${hint}`;
  if (docsURL) text += ` docs: ${docsURL}`;
  if (requestID) text += ` (request_id: ${requestID})`;
  return text;
}

/** The most characters of `docs_url` an error carries. */
const MAX_URL_CHARS = 2048;

/**
 * `docs_url` when it is an `https` URL, sanitized; else `undefined`. A
 * value that is not a URL, or uses another scheme, is dropped rather than shown.
 */
function shownDocsURL(value: unknown, secrets: readonly string[]): string | undefined {
  if (typeof value !== "string" || !value.startsWith("https://")) return undefined;
  try {
    new URL(value);
  } catch {
    return undefined;
  }
  return sanitizeField(value, MAX_URL_CHARS, secrets);
}

/** `details` as compact JSON, sanitized and cut to 500 characters, or `undefined` when there are none. */
function shownDetails(details: unknown, secrets: readonly string[]): string | undefined {
  if (typeof details !== "object" || details === null || Object.keys(details).length === 0) return undefined;
  let json: string;
  try {
    json = JSON.stringify(details);
  } catch {
    return undefined;
  }
  return sanitizeField(json, MAX_MESSAGE_CHARS, secrets);
}

function isErrorBody(body: unknown): body is ErrorBody {
  if (typeof body !== "object" || body === null) return false;
  const error = (body as { error?: unknown }).error;
  return typeof error === "object" && error !== null;
}

/**
 * The base class of every error this SDK throws. Catch it to handle any
 * failure of a call, then narrow with `instanceof`.
 *
 * @example
 * ```ts
 * try {
 *   await client.sandboxes.get(id);
 * } catch (err) {
 *   if (err instanceof NotFoundError) console.log("no such sandbox");
 *   else if (err instanceof MeadowError) console.log("the call failed:", String(err));
 *   else throw err;
 * }
 * ```
 */
export class MeadowError extends Error {
  override name = "MeadowError";
}

/**
 * An error about one request to the Meadow API: a status error, a connection
 * error or timeout, an abort, a request body the client could not read, or a
 * response it could not read.
 */
export class APIError extends MeadowError {
  override name = "APIError";
}

/**
 * Meadow answered with a status outside 2xx. Branch on `status` and `code`:
 * the subclasses name the common statuses (`NotFoundError` for 404 and so on),
 * and any other status, such as 402, is an `APIStatusError` itself.
 *
 * `message` is the server's message alone, as in the other Meadow SDKs.
 * `String(err)` and `err.toString()` read
 * `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`:
 * the class, then the status, the code, the server's message and the request
 * id, the same text the other Meadow SDKs give. The first line of `err.stack`,
 * and so of `console.log(err)` and an uncaught error, shows that text too.
 *
 * `message`, `type`, `code`, `param` and `requestID` are sanitized: key-shaped
 * text and the values the request sent are redacted, control characters are
 * escaped, and each is cut to 500 (`message`) or 128 characters. `body`,
 * `headers` and `attempts` are the raw values. They are not enumerable, so
 * printing or serializing the error leaves them out, and they are not
 * sanitized.
 *
 * The client builds these errors; code that uses the SDK only reads them.
 *
 * @example
 * ```ts
 * try {
 *   await sandbox.exec("true");
 * } catch (err) {
 *   if (err instanceof ConflictError && err.code === "sandbox_not_running") {
 *     console.log("the sandbox ended", err.requestID);
 *   } else {
 *     throw err;
 *   }
 * }
 * ```
 */
export class APIStatusError extends APIError {
  override name = "APIStatusError";
  /** The HTTP status. */
  readonly status: number;
  /** The class of the failure, such as `invalid_request` or `conflict`. */
  readonly type: string | undefined;
  /** A stable name for the failure, such as `scope_missing`. Branch on this, not on `message`. */
  readonly code: string | undefined;
  /** The field, query parameter or header at fault, on validation errors. */
  readonly param: string | undefined;
  /** Meadow's id for the request, the same as the `x-request-id` header. Quote it to support. */
  readonly requestID: string | undefined;
  /** What to do about the error, from `error.hint`, when the answer has one. Sanitized and cut to 500 characters. */
  readonly hint: string | undefined;
  /** A docs page about the error, from `error.docs_url`, when the answer has an `https` one. Sanitized. */
  readonly docsURL: string | undefined;
  /** Raw and not sanitized: the providers Meadow tried, when it tried any. Not enumerable. */
  declare readonly attempts: Attempt[] | undefined;
  /**
   * Raw and not sanitized: the error's `details` object, when it has one,
   * such as `excluded` on a 400 `no_eligible_provider` or `missing` on a 400
   * `unsupported` desktop call. Not enumerable; the error text shows it as
   * sanitized JSON.
   */
  declare readonly details: Record<string, unknown> | undefined;
  /** Raw: the response headers. Not enumerable. */
  declare readonly headers: Headers;
  /** Raw and not sanitized: the parsed body, or the text when it was not JSON. Not enumerable. */
  declare readonly body: unknown;
  readonly #text: string;

  /**
   * @param status - The HTTP status.
   * @param body - The parsed body, or its text when it was not JSON.
   * @param headers - The response headers.
   * @param options - `message` replaces the server's message; `secrets` are
   *   redacted from every shown field.
   */
  constructor(status: number, body: unknown, headers: Headers, options: { message?: string; secrets?: readonly string[] } = {}) {
    const envelope = isErrorBody(body) ? body : undefined;
    const err = envelope?.error as Record<string, unknown> | undefined;
    const secrets = options.secrets ?? [];
    const fromServer = err !== undefined ? sanitize(err["message"], secrets) : typeof body === "string" ? sanitize(body, secrets) : "";
    const code = sanitizeField(err?.["code"], MAX_FIELD_CHARS, secrets);
    const requestID = sanitizeField(envelope?.request_id ?? headers.get("x-request-id") ?? undefined, MAX_FIELD_CHARS, secrets);
    const message = options.message ?? fromServer;
    const details = err?.["details"];
    // `hint` and `docs_url` sit in `error`; a body that puts them next to it is read too.
    const top = envelope as Record<string, unknown> | undefined;
    const hint = sanitizeField(err?.["hint"] ?? top?.["hint"], MAX_MESSAGE_CHARS, secrets) || undefined;
    const docsURL = shownDocsURL(err?.["docs_url"] ?? top?.["docs_url"], secrets);
    const text = statusErrorText(status, code, message, requestID, shownDetails(details, secrets), hint, docsURL);
    super(text);
    this.message = message;
    this.#text = text;
    showTextInStack(this, text);
    this.status = status;
    this.type = sanitizeField(err?.["type"], MAX_FIELD_CHARS, secrets);
    this.code = code;
    this.param = sanitizeField(err?.["param"], MAX_FIELD_CHARS, secrets);
    this.requestID = requestID;
    this.hint = hint;
    this.docsURL = docsURL;
    defineHidden(this, "attempts", err?.["attempts"]);
    defineHidden(this, "details", typeof details === "object" && details !== null ? details : undefined);
    defineHidden(this, "headers", headers);
    defineHidden(this, "body", body);
  }

  /** The class and the status error text: `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`. */
  override toString(): string {
    return `${this.name}: ${this.#text}`;
  }
}

/**
 * Makes the first line of `err.stack` read `<name>: <text>` while `message`
 * is the server's message alone. V8 writes the stack when it is first read,
 * from the name and message at that moment, so this wraps that first read.
 * A stack written before (another engine) is left as it is.
 */
function showTextInStack(err: Error, text: string): void {
  const own = Object.getOwnPropertyDescriptor(err, "stack");
  if (own?.get === undefined) return;
  const read = own.get;
  let value: unknown;
  let set = false;
  Object.defineProperty(err, "stack", {
    configurable: true,
    enumerable: false,
    get() {
      if (set) return value;
      const raw: unknown = read.call(err);
      if (typeof raw !== "string") return raw;
      const head = `${err.name}: ${err.message}`;
      const lineEnd = raw.indexOf("\n");
      const first = lineEnd === -1 ? raw : raw.slice(0, lineEnd);
      return first === head || first === err.name ? `${err.name}: ${text}${lineEnd === -1 ? "" : raw.slice(lineEnd)}` : raw;
    },
    set(next: unknown) {
      value = next;
      set = true;
    },
  });
}

/** 400: the request is malformed or a field failed validation. `param` names the field when the server knows it. */
export class BadRequestError extends APIStatusError {
  override name = "BadRequestError";
}
/** 401: the API key or session token is missing, unknown, expired or revoked. */
export class AuthenticationError extends APIStatusError {
  override name = "AuthenticationError";
}
/** 403: the credential is valid but may not make this call, such as an API key on a People call (`scope_missing`). */
export class PermissionDeniedError extends APIStatusError {
  override name = "PermissionDeniedError";
}
/**
 * 403 with `code` `feature_disabled`: the feature the call needs is turned
 * off for the account or project, such as a provider that is off by default
 * or always-on sandboxes. `feature` is the flag's key, from
 * `error.details.feature`, such as `provider-blaxel`. `GET /v1/key` lists
 * every flag in `features`.
 */
export class FeatureDisabledError extends PermissionDeniedError {
  override name = "FeatureDisabledError";
  /** The feature flag's key, such as `provider-blaxel` or `sandbox-always-on`. Sanitized; `undefined` when the answer named none. */
  readonly feature: string | undefined;

  constructor(status: number, body: unknown, headers: Headers, options: { message?: string; secrets?: readonly string[] } = {}) {
    super(status, body, headers, options);
    const details = this.details;
    this.feature = sanitizeField(details?.["feature"], MAX_FIELD_CHARS, options.secrets ?? []);
  }
}
/** 404: the object does not exist, or the credential cannot see it. */
export class NotFoundError extends APIStatusError {
  override name = "NotFoundError";
}
/** 409: the object is in a state that does not allow the call, such as a command on a sandbox that is not running. */
export class ConflictError extends APIStatusError {
  override name = "ConflictError";
}
/** 422: the request is well formed but Meadow cannot act on it. */
export class UnprocessableEntityError extends APIStatusError {
  override name = "UnprocessableEntityError";
}
/**
 * 429: too many requests. The client retries it on its own (see `maxRetries`)
 * and throws this when the retries run out or `retry-after` asks for more
 * than 60 seconds.
 */
export class RateLimitError extends APIStatusError {
  override name = "RateLimitError";
}
/** 500 and above: Meadow or a provider failed. Calls that are safe to repeat were retried before this was thrown. */
export class InternalServerError extends APIStatusError {
  override name = "InternalServerError";
}

/** The class for each status that has its own. Any other status below 500 is a plain `APIStatusError`. */
const STATUS_ERRORS: Readonly<Record<number, typeof APIStatusError>> = {
  400: BadRequestError,
  401: AuthenticationError,
  403: PermissionDeniedError,
  404: NotFoundError,
  409: ConflictError,
  422: UnprocessableEntityError,
  429: RateLimitError,
};

/**
 * Whether `err`, or one of the first five errors in its `cause` chain, has a
 * Node.js error `code` in `codes`, such as `ECONNRESET`.
 */
export function hasErrorCode(err: unknown, codes: ReadonlySet<string>): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && codes.has(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Node.js error codes that mean the other side closed a connection that was open. */
const RESET_CODES: ReadonlySet<string> = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);

/** What the connection was doing when it failed: sending the request, or reading a streamed body or a download. */
export type ConnectionPhase = "request" | "stream" | "download";

const CONNECTION_MESSAGES: Record<ConnectionPhase, { failed: string; reset: string }> = {
  request: { failed: "Connection failed.", reset: "Connection reset." },
  stream: { failed: "The stream connection failed.", reset: "The stream connection was reset." },
  download: { failed: "The download failed.", reset: "The download connection was reset." },
};

/**
 * No response came back: the connection failed or was cut. The message is
 * fixed by kind: "Connection failed.", "Connection reset." or, for a
 * timeout, "Request timed out.". It never holds text from the failure. The
 * error from `fetch` can carry request details, so it is not the standard
 * `cause`, which `util.inspect` prints. Read it with `rawCause()`.
 */
export class APIConnectionError extends APIError {
  override name = "APIConnectionError";
  readonly #raw: unknown;

  /**
   * @param raw - The failure from `fetch` or the body read, kept behind `rawCause()`.
   * @param phase - What the connection was doing, which picks the message.
   */
  constructor(raw?: unknown, phase: ConnectionPhase = "request") {
    const messages = CONNECTION_MESSAGES[phase];
    super(hasErrorCode(raw, RESET_CODES) ? messages.reset : messages.failed);
    this.#raw = raw;
  }

  /** The raw error from `fetch` or the body read. Not sanitized: it can hold request details. */
  rawCause(): unknown {
    return this.#raw;
  }
}

/**
 * The call took longer than its `timeout`. The timeout covers the whole call:
 * every attempt, the waits between them and the body read. Raise `timeout` on
 * the client or on the call.
 */
export class APITimeoutError extends APIConnectionError {
  override name = "APITimeoutError";

  /** @param raw - The failure the timeout caused, kept behind `rawCause()`. */
  constructor(raw?: unknown) {
    super(raw);
    this.message = "Request timed out.";
  }
}

/**
 * The SDK could not read the body you passed, such as a `Blob` whose file
 * went away. Nothing was sent. The message is fixed; the raw failure is
 * behind `rawCause()`.
 */
export class RequestBodyError extends APIError {
  override name = "RequestBodyError";
  readonly #raw: unknown;

  /** @param raw - The read failure, kept behind `rawCause()`. */
  constructor(raw?: unknown) {
    super("The request body could not be read.");
    this.#raw = raw;
  }

  /** The raw read failure. Not sanitized. */
  rawCause(): unknown {
    return this.#raw;
  }
}

/**
 * A successful response was larger than the client's limit, and the
 * connection was closed. For JSON the limit is `maxResponseBytes`; for a file
 * it is `maxDownloadBytes` or the call's `maxBytes`. Raise the limit, or read
 * a large file with `downloadFileStream`.
 */
export class ResponseTooLargeError extends APIError {
  override name = "ResponseTooLargeError";
  /** The limit in bytes. */
  readonly limit: number;

  /** @param limit - The limit in bytes that the response passed. */
  constructor(limit: number) {
    super(`The response is larger than ${limit} bytes, the client's limit.`);
    this.limit = limit;
  }
}

/**
 * A successful response could not be read as the API's JSON. The message
 * never holds the body; `rawCause()` has the parse error. A proxy or a wrong
 * `baseURL` that answers with HTML causes this.
 */
export class InvalidResponseError extends APIError {
  override name = "InvalidResponseError";
  readonly #raw: unknown;

  /** @param raw - The parse error, kept behind `rawCause()`. */
  constructor(raw?: unknown) {
    super("The response could not be read as JSON.");
    this.#raw = raw;
  }

  /** The raw parse error. Not sanitized: its message can quote the body. */
  rawCause(): unknown {
    return this.#raw;
  }
}

/** The caller aborted the request with its own `signal`. The signal's own reason is never thrown. */
export class APIUserAbortError extends APIError {
  override name = "APIUserAbortError";

  /** @param message - The fixed message, "Request was aborted." by default. */
  constructor(message = "Request was aborted.") {
    super(message);
  }
}

/**
 * A stream of server-sent events ended with an `error` event, ended early,
 * or sent a line or an event larger than a stream allows. `ExecStreamError`
 * and `FileWatchError` are the kinds. The fields are sanitized like those
 * of `APIStatusError`.
 */
export class StreamError extends MeadowError {
  override name = "StreamError";
  /** The class of the failure from the `error` event, when it had one. */
  readonly type: string | undefined;
  /** A stable name for the failure from the `error` event, when it had one. */
  readonly code: string | undefined;
  /** Meadow's id for the request. Quote it to support. */
  readonly requestID: string | undefined;

  /**
   * @param message - The server's message, sanitized here.
   * @param details - The `error` event's `type` and `code`, the request id,
   *   and the strings the request sent, which are redacted.
   */
  constructor(message: unknown, details: { type?: unknown; code?: unknown; requestID?: unknown; secrets?: readonly string[] } = {}) {
    const secrets = details.secrets ?? [];
    super(sanitize(message, secrets) || "The stream ended with an error.");
    this.type = sanitizeField(details.type, MAX_FIELD_CHARS, secrets);
    this.code = sanitizeField(details.code, MAX_FIELD_CHARS, secrets);
    this.requestID = sanitizeField(details.requestID, MAX_FIELD_CHARS, secrets);
  }
}

/**
 * A streamed command ended with an `error` event, without its `exit` event,
 * or with a line or an event larger than the stream allows.
 */
export class ExecStreamError extends StreamError {
  override name = "ExecStreamError";
}

/** A file watch (`files.watch`) ended with an `error` event, or without its `end` event. */
export class FileWatchError extends StreamError {
  override name = "FileWatchError";
}

/**
 * A command run with `check: true` exited with a code other than 0, or timed
 * out. The message names only the exit code: it never holds the command or
 * its output. `stdout` and `stderr` are readable fields that printing and
 * serializing the error leave out.
 *
 * @example
 * ```ts
 * try {
 *   await sandbox.exec("make test", { check: true });
 * } catch (err) {
 *   if (err instanceof ExecError) console.error(err.exitCode, err.stderr);
 *   else throw err;
 * }
 * ```
 */
export class ExecError extends MeadowError {
  override name = "ExecError";
  /** The command's exit code. */
  readonly exitCode: number;
  /** True when the command ran past its `timeout_seconds` and was stopped. */
  readonly timedOut: boolean;
  /** Meadow's id for the request that ran the command, or `undefined`. */
  readonly requestID: string | undefined;
  /** What the command wrote to stdout. Not enumerable. */
  declare readonly stdout: string;
  /** What the command wrote to stderr. Not enumerable. */
  declare readonly stderr: string;

  /** The SDK builds this error from the command's result. */
  constructor(result: { exitCode: number; timedOut?: boolean; stdout?: string; stderr?: string; requestID?: string | null }) {
    super(result.timedOut ? `The command timed out (exit code ${result.exitCode}).` : `The command exited with code ${result.exitCode}.`);
    this.exitCode = result.exitCode;
    this.timedOut = result.timedOut === true;
    this.requestID = sanitizeField(result.requestID ?? undefined, MAX_FIELD_CHARS);
    defineHidden(this, "stdout", result.stdout ?? "");
    defineHidden(this, "stderr", result.stderr ?? "");
  }
}

/** One attempt as the error text shows it: `daytona: <detail>`, or the reason or outcome when it has no detail. */
function attemptText(attempt: unknown): string | undefined {
  if (typeof attempt !== "object" || attempt === null) return undefined;
  const a = attempt as Record<string, unknown>;
  if (a["outcome"] === "served") return undefined;
  const provider = typeof a["provider"] === "string" ? a["provider"] : "provider";
  const what = [a["detail"], a["reason"], a["outcome"]].find((v) => typeof v === "string" && v !== "");
  if (what === undefined) return undefined;
  const spend = typeof a["spend_code"] === "string" && a["spend_code"] !== "" ? ` (${a["spend_code"]})` : "";
  return `${provider}: ${what as string}${spend}`;
}

/**
 * A sandbox ended as `failed`, or a copy of a batch create did not start.
 * `sandboxes.create` throws it when the sandbox it returns is `failed`,
 * `sandboxes.waitRunning` when the sandbox becomes `failed`, and
 * `sandboxes.createBatch` when any copy failed or has an `error`.
 *
 * `String(err)` reads `SandboxFailedError: sandbox sbx_... failed:
 * image_pull_failed (request id req_...): daytona: <attempt detail>`.
 * `sandboxId`, `code`, `requestID` and the text are sanitized like the
 * fields of `APIStatusError`: the client's credential, every string of 8 or
 * more characters the create sent (such as `env` values and a registry
 * password) and anything shaped like a key become `[redacted]`. `attempts`,
 * `sandbox` and `items` are the raw values, not sanitized and not
 * enumerable.
 *
 * After a batch create, `startedSandboxIds` lists the copies that did start
 * (any copy not `failed`). They run, and cost money, until they end: delete
 * them when you do not want them.
 *
 * @example
 * ```ts
 * try {
 *   await client.sandboxes.create({ image: "python:3.12-slim", wait: true });
 * } catch (err) {
 *   if (err instanceof SandboxFailedError) console.log(err.code, err.requestID, err.attempts);
 *   else throw err;
 * }
 * ```
 */
export class SandboxFailedError extends MeadowError {
  override name = "SandboxFailedError";
  /** The failed sandbox's `id`, or `undefined` for a batch copy that never got a sandbox. */
  readonly sandboxId: string | undefined;
  /** The sandbox's `failure_reason`, such as `image_pull_failed`, or the batch copy's `error.code`. */
  readonly code: string | undefined;
  /** Meadow's id for the request whose answer showed the failure, from `x-request-id`. Quote it to support. */
  readonly requestID: string | undefined;
  /** For a batch create: the ids of the copies that did start. Delete them when you do not want them. Empty otherwise. */
  readonly startedSandboxIds: string[];
  /**
   * The `spend_code` of the first attempt that has one, such as
   * `key_spend_limit_exceeded` or `budget_exceeded`: a spend limit stopped
   * the start. Sanitized; `undefined` when no attempt carries one.
   */
  readonly spendCode: string | undefined;
  /** Raw and not sanitized: the providers Meadow tried for the failed sandbox. Not enumerable. */
  declare readonly attempts: Attempt[];
  /** Raw: the failed sandbox as the API returned it, when there was one. Not enumerable. */
  declare readonly sandbox: SandboxBody | undefined;
  /** Raw: for a batch create, every copy as the API returned it. Not enumerable. */
  declare readonly items: BatchItem[] | undefined;

  /**
   * @param failure - The failed `sandbox`, or the batch copy's `error`, the
   *   request id, for a batch the copies and the started ids, and `secrets`,
   *   the strings the request sent, redacted from every shown field.
   */
  constructor(failure: {
    sandbox?: SandboxBody | null | undefined;
    error?: { code?: unknown; message?: unknown } | null | undefined;
    index?: number;
    requestID?: string | null | undefined;
    startedSandboxIds?: string[];
    items?: BatchItem[];
    secrets?: readonly string[];
  }) {
    const secrets = failure.secrets ?? [];
    const sandbox = failure.sandbox ?? undefined;
    const sandboxId = sanitizeField(sandbox?.id, MAX_FIELD_CHARS, secrets);
    const code = sanitizeField(sandbox?.failure_reason ?? failure.error?.code, MAX_FIELD_CHARS, secrets);
    const requestID = sanitizeField(failure.requestID ?? undefined, MAX_FIELD_CHARS, secrets);
    const attempts = Array.isArray(sandbox?.attempts) ? sandbox.attempts : [];
    const who = sandboxId ? `sandbox ${sandboxId}` : failure.index !== undefined ? `sandbox copy ${failure.index}` : "sandbox";
    let head = `${who} failed`;
    if (code) head += `: ${code}`;
    if (requestID) head += ` (request id ${requestID})`;
    const detail = attempts.map(attemptText).filter((t): t is string => t !== undefined);
    if (detail.length === 0 && typeof failure.error?.message === "string") detail.push(failure.error.message);
    const tail = sanitize(detail.join("; "), secrets);
    super(tail ? `${head}: ${tail}` : head);
    this.sandboxId = sandboxId;
    this.code = code;
    this.requestID = requestID;
    this.startedSandboxIds = (failure.startedSandboxIds ?? []).map((id) => sanitizeField(id, MAX_FIELD_CHARS, secrets) ?? "");
    const spent = attempts.find((a) => typeof (a as { spend_code?: unknown }).spend_code === "string") as { spend_code?: unknown } | undefined;
    this.spendCode = sanitizeField(spent?.spend_code, MAX_FIELD_CHARS, secrets);
    defineHidden(this, "attempts", attempts);
    defineHidden(this, "sandbox", sandbox);
    defineHidden(this, "items", failure.items);
  }
}

/** What a `SandboxFailedError` is built from. */
export type SandboxFailure = ConstructorParameters<typeof SandboxFailedError>[0];

/** A `SandboxFailedError` for a failed sandbox or batch copy. The constructor sanitizes every shown field. */
export function sandboxFailedError(failure: SandboxFailure): SandboxFailedError {
  return new SandboxFailedError(failure);
}

/** The reason a call's controller is aborted with when its deadline passes. */
export const TIMEOUT_REASON = new MeadowError("The call's deadline passed.");

/** The reason a streamed request is aborted with when its reader cancels the body. */
export const STREAM_CANCELLED = new MeadowError("The stream was cancelled.");

/** The path parameters an id is checked for. */
export type IdParam =
  | "sandboxId"
  | "execId"
  | "imageId"
  | "projectId"
  | "keyId"
  | "provider"
  | "name"
  | "userId"
  | "inviteId"
  | "token"
  | "snapshotId"
  | "volumeId"
  | "agent"
  | "contextId"
  | "recordingId"
  | "sidecarName"
  | "networkId"
  | "webhookId";

/** An id failed the path check. The message names the parameter and never the value. */
export function invalidIdError(param: IdParam): MeadowError {
  return new MeadowError(`${param} must be 1 to 256 characters of letters, digits, ".", "_", ":" and "-", and not "." or "..".`);
}

/** A port failed the path check. The message never repeats the value. */
export function invalidPortError(): MeadowError {
  return new MeadowError("port must be an integer from 1 to 65535.");
}

/** A sandbox stopped before it ran. The status and reason come from the server and are sanitized; the id is never shown. */
export function sandboxStateError(status: unknown, reason: unknown): MeadowError {
  const shownStatus = sanitizeField(status, MAX_FIELD_CHARS) ?? "in an unknown state";
  const shownReason = sanitizeField(reason, MAX_FIELD_CHARS);
  return new MeadowError(`The sandbox is ${shownStatus}${shownReason ? `: ${shownReason}` : ""}.`);
}

/**
 * A wait for a sandbox to run ended before it ran. `status` is the last
 * status a poll read (sanitized), `creating` when no poll answered.
 */
export function sandboxWaitTimeoutError(status: unknown = "creating"): MeadowError {
  const shown = sanitizeField(status, MAX_FIELD_CHARS) || "creating";
  return new MeadowError(`The sandbox was still ${shown} when the wait ended.`);
}

/** A snapshot ended in a status other than `ready`. The status and error come from the server and are sanitized; the id is never shown. */
export function snapshotStateError(status: unknown, error: unknown): MeadowError {
  const shownStatus = sanitizeField(status, MAX_FIELD_CHARS) ?? "in an unknown state";
  const shownError = sanitizeField(error, MAX_FIELD_CHARS);
  return new MeadowError(`The snapshot is ${shownStatus}${shownError ? `: ${shownError}` : ""}.`);
}

/** A wait for a snapshot to be ready ended before it was. `status` is the last status a poll read, sanitized. */
export function snapshotWaitTimeoutError(status: unknown = "creating"): MeadowError {
  const shown = sanitizeField(status, MAX_FIELD_CHARS) || "creating";
  return new MeadowError(`The snapshot was still ${shown} when the wait ended.`);
}

/** The options that add headers to a request. */
export type HeaderOption = "defaultHeaders" | "headers";

/** `defaultHeaders` or a call's `headers` tried to set `Authorization`. Nothing was sent. */
export function authorizationHeaderError(option: HeaderOption): MeadowError {
  return new MeadowError(`The ${option} option cannot set Authorization: the client sends its own key or session token.`);
}

/** A header in the `option` option has a name or value that cannot be sent. The message names the header, never its value. */
export function unsendableHeaderError(option: HeaderOption, name: string): MeadowError {
  const shown = sanitizeField(name, MAX_FIELD_CHARS) ?? "";
  return new MeadowError(`The ${option} option has a header, "${shown}", whose name or value cannot be sent. A value cannot hold a line break or NUL.`);
}

/** Where the client read its credential from, for `unsendableCredentialError`. */
export type CredentialSource = "apiKey option" | "sessionToken option" | "MEADOW_API_KEY environment variable";

/** The credential holds a character a header cannot carry. The message never holds the credential. */
export function unsendableCredentialError(source: CredentialSource): MeadowError {
  return new MeadowError(
    `The ${source} holds a line break, NUL or other character that cannot be sent in a header. Check it for a trailing newline.`,
  );
}

/** Which value `invalidTimeoutError` is about. */
export type TimeoutOption =
  | "timeout option"
  | "call's timeout"
  | "waitRunning timeout"
  | "waitRunning interval"
  | "waitReady timeout"
  | "waitReady interval";

const TIMEOUT_WHERE: Record<TimeoutOption, string> = {
  "timeout option": "The timeout option",
  "call's timeout": "The call's timeout, set on the call or taken from a server wait such as timeout_seconds,",
  "waitRunning timeout": "The timeout of waitRunning",
  "waitRunning interval": "The interval of waitRunning",
  "waitReady timeout": "The timeout of waitReady",
  "waitReady interval": "The interval of waitReady",
};

/** A timeout or interval a timer cannot run: not a finite number, not above 0, or above 2147483647 ms. */
export function invalidTimeoutError(what: TimeoutOption): MeadowError {
  return new MeadowError(`${TIMEOUT_WHERE[what]} must be a number of milliseconds above 0 and at most 2147483647 (about 24.8 days).`);
}

/** `getNextPage` was called on the last page. */
export function noNextPageError(): MeadowError {
  return new MeadowError("No next page: check hasNextPage() first.");
}

/** The error class for a status, as the OpenAI SDKs map them. `secrets` are removed from the shown fields. */
export function errorFor(status: number, body: unknown, headers: Headers, secrets: readonly string[] = []): APIStatusError {
  const code = isErrorBody(body) ? (body.error as { code?: unknown }).code : undefined;
  if (status === 403 && code === "feature_disabled") return new FeatureDisabledError(status, body, headers, { secrets });
  const ErrorClass = STATUS_ERRORS[status] ?? (status >= 500 ? InternalServerError : APIStatusError);
  return new ErrorClass(status, body, headers, { secrets });
}

/**
 * Where a redirect pointed, safe to show: the origin (scheme, host and port)
 * of `Location`, "no location" without the header, or "an unreadable
 * location" when it does not parse or has no host.
 */
function redirectTarget(location: string | null): string {
  if (location === null) return "no location";
  try {
    const url = new URL(location);
    if (url.origin !== "null" && url.host !== "") return url.origin;
  } catch {
    // Falls through: a Location that does not parse is shown as unreadable.
  }
  return "an unreadable location";
}

/**
 * A 3xx answer. The SDK never follows a redirect, because the request carries
 * your key. The message names only the scheme, host and port of `Location`,
 * and the whole message is sanitized like an error field and cut at 500
 * characters.
 */
export function redirectError(status: number, headers: Headers, body: unknown, secrets: readonly string[] = []): APIStatusError {
  const target = redirectTarget(headers.get("location"));
  const message = sanitize(`Meadow answered with a redirect (${status}) to ${target}; redirects are not followed`, secrets);
  return new APIStatusError(status, body, headers, { message, secrets });
}
