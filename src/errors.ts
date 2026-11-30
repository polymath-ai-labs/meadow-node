import type { components } from "./generated/schema.js";

export type ErrorBody = components["schemas"]["Error"];
export type Attempt = components["schemas"]["Attempt"];

/** The most characters of the server's `error.message` an error carries. */
export const MAX_MESSAGE_CHARS = 500;
/** The most characters of `type`, `code`, `param` and `requestID`. */
export const MAX_FIELD_CHARS = 128;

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

/**
 * A server string made safe to show: `undefined` unless it is a string, then
 * the given secrets (longest first) and anything shaped like a key replaced
 * by `[redacted]`, then control characters escaped as `\uXXXX`, then cut to
 * `limit` characters (ending in `...` when cut).
 */
export function sanitizeField(value: unknown, limit: number, secrets: readonly string[] = []): string | undefined {
  if (typeof value !== "string") return undefined;
  let text = value;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    if (secret) text = text.split(secret).join("[redacted]");
  }
  for (const shape of SECRET_SHAPES) text = text.replace(shape, "[redacted]");
  const pieces = Array.from(text, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) ? `\\u${code.toString(16).padStart(4, "0")}` : ch;
  });
  let out = "";
  let length = 0;
  const total = pieces.reduce((n, p) => n + p.length, 0);
  if (total <= limit) return pieces.join("");
  for (const piece of pieces) {
    if (length + piece.length > limit - 3) break;
    out += piece;
    length += piece.length;
  }
  return `${out}...`;
}

/** `sanitizeField` for a message: at most 500 characters, `""` when it is not a string. */
export function sanitize(text: unknown, secrets: readonly string[] = []): string {
  return sanitizeField(text, MAX_MESSAGE_CHARS, secrets) ?? "";
}

function defineHidden(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, enumerable: false, writable: false, configurable: true });
}

/**
 * The text of a status error, the same in every Meadow SDK:
 * `404 sandbox_not_found: no such sandbox (request_id: req_123)`. The code and
 * the request id are left out when the answer had none, and an empty message
 * reads `(no message)`. Each part is sanitized and cut before it goes in, so
 * the request id is never cut off.
 */
function statusErrorText(status: number, code: string | undefined, message: string, requestID: string | undefined): string {
  let text = code ? `${status} ${code}: ` : `${status}: `;
  text += message || "(no message)";
  if (requestID) text += ` (request_id: ${requestID})`;
  return text;
}

/** The base class of every error this SDK throws. */
export class MeadowError extends Error {
  override name = "MeadowError";
}

/** An error about a request to the Meadow API. */
export class APIError extends MeadowError {
  override name = "APIError";
}

/**
 * Meadow answered with a status outside 2xx. The body is Meadow's error
 * envelope: `{"error": {"type", "code", "message", "param", "attempts"}, "request_id"}`.
 * Branch on `status` and `code`.
 *
 * `message` is the server's message alone, as in the other Meadow SDKs.
 * `String(err)` and `err.toString()` read
 * `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`:
 * the class, then the status, the code, the server's message and the request
 * id, the same text the other Meadow SDKs give. The first line of `err.stack`,
 * and so of `console.log(err)` and an uncaught error, shows that text too.
 *
 * `message`, `type`, `code`, `param` and `requestID` are sanitized: key-shaped
 * text redacted, control characters escaped, and cut to 500 or 128
 * characters. `body`, `headers` and `attempts` are the raw values. They are
 * not enumerable, so printing or serializing the error leaves them out, and
 * they are not sanitized.
 */
export class APIStatusError extends APIError {
  override name = "APIStatusError";
  /** The HTTP status. */
  readonly status: number;
  /** The class of the failure, such as `invalid_request` or `conflict`. */
  readonly type: string | undefined;
  /** A stable name for the failure, such as `scope_missing`. */
  readonly code: string | undefined;
  /** The field, query parameter or header at fault, on validation errors. */
  readonly param: string | undefined;
  /** Meadow's id for the request, the same as the `x-request-id` header. Quote it to support. */
  readonly requestID: string | undefined;
  /** Raw and not sanitized: the vendors Meadow tried, when it tried any. Not enumerable. */
  declare readonly attempts: Attempt[] | undefined;
  /** Raw: the response headers. Not enumerable. */
  declare readonly headers: Headers;
  /** Raw and not sanitized: the parsed body, or the text when it was not JSON. Not enumerable. */
  declare readonly body: unknown;
  readonly #text: string;

  constructor(status: number, body: unknown, headers: Headers, options: { message?: string; secrets?: readonly string[] } = {}) {
    const envelope = isErrorBody(body) ? body : undefined;
    const err = envelope?.error as Record<string, unknown> | undefined;
    const secrets = options.secrets ?? [];
    const fromServer = err !== undefined ? sanitize(err["message"], secrets) : typeof body === "string" ? sanitize(body, secrets) : "";
    const code = sanitizeField(err?.["code"], MAX_FIELD_CHARS, secrets);
    const requestID = sanitizeField(envelope?.request_id ?? headers.get("x-request-id") ?? undefined, MAX_FIELD_CHARS, secrets);
    const message = options.message ?? fromServer;
    const text = statusErrorText(status, code, message, requestID);
    super(text);
    this.message = message;
    this.#text = text;
    showTextInStack(this, text);
    this.status = status;
    this.type = sanitizeField(err?.["type"], MAX_FIELD_CHARS, secrets);
    this.code = code;
    this.param = sanitizeField(err?.["param"], MAX_FIELD_CHARS, secrets);
    this.requestID = requestID;
    defineHidden(this, "attempts", err?.["attempts"]);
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

/** 400 */
export class BadRequestError extends APIStatusError {
  override name = "BadRequestError";
}
/** 401 */
export class AuthenticationError extends APIStatusError {
  override name = "AuthenticationError";
}
/** 403 */
export class PermissionDeniedError extends APIStatusError {
  override name = "PermissionDeniedError";
}
/** 404 */
export class NotFoundError extends APIStatusError {
  override name = "NotFoundError";
}
/** 409 */
export class ConflictError extends APIStatusError {
  override name = "ConflictError";
}
/** 422 */
export class UnprocessableEntityError extends APIStatusError {
  override name = "UnprocessableEntityError";
}
/** 429 */
export class RateLimitError extends APIStatusError {
  override name = "RateLimitError";
}
/** 500 and above */
export class InternalServerError extends APIStatusError {
  override name = "InternalServerError";
}

/** Node error codes that mean the other side closed a connection that was open. */
const RESET_CODES = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);

/** True when the error, or a nested cause, has a code that means the connection was reset. */
function wasReset(err: unknown): boolean {
  let cur: unknown = err;
  for (let i = 0; i < 5 && typeof cur === "object" && cur !== null; i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && RESET_CODES.has(code)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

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

  constructor(raw?: unknown, phase: ConnectionPhase = "request") {
    const messages = CONNECTION_MESSAGES[phase];
    super(wasReset(raw) ? messages.reset : messages.failed);
    this.#raw = raw;
  }

  /** The raw error from `fetch` or the body read. Not sanitized: it can hold request details. */
  rawCause(): unknown {
    return this.#raw;
  }
}

/** The call took longer than its timeout. */
export class APITimeoutError extends APIConnectionError {
  override name = "APITimeoutError";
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
  constructor(raw?: unknown) {
    super("The request body could not be read.");
    this.#raw = raw;
  }

  /** The raw read failure. Not sanitized. */
  rawCause(): unknown {
    return this.#raw;
  }
}

/** A successful response was larger than the client's limit. The body was not read further. */
export class ResponseTooLargeError extends APIError {
  override name = "ResponseTooLargeError";
  /** The limit in bytes. */
  readonly limit: number;
  constructor(limit: number) {
    super(`The response is larger than ${limit} bytes, the client's limit.`);
    this.limit = limit;
  }
}

/** A successful response could not be read as the API's JSON. The message never holds the body. */
export class InvalidResponseError extends APIError {
  override name = "InvalidResponseError";
  readonly #raw: unknown;
  constructor(raw?: unknown) {
    super("The response could not be read as JSON.");
    this.#raw = raw;
  }

  /** The raw parse error. Not sanitized: its message can quote the body. */
  rawCause(): unknown {
    return this.#raw;
  }
}

/** The caller aborted the request with its own `signal`. */
export class APIUserAbortError extends APIError {
  override name = "APIUserAbortError";
  constructor(message = "Request was aborted.") {
    super(message);
  }
}

/**
 * A streamed command ended with an `error` event, without its `exit` event,
 * or with a line or an event larger than the stream allows. The fields are
 * sanitized like those of `APIStatusError`.
 */
export class ExecStreamError extends MeadowError {
  override name = "ExecStreamError";
  readonly type: string | undefined;
  readonly code: string | undefined;
  readonly requestID: string | undefined;
  constructor(message: unknown, details: { type?: unknown; code?: unknown; requestID?: unknown; secrets?: readonly string[] } = {}) {
    const secrets = details.secrets ?? [];
    super(sanitize(message, secrets) || "The stream ended with an error.");
    this.type = sanitizeField(details.type, MAX_FIELD_CHARS, secrets);
    this.code = sanitizeField(details.code, MAX_FIELD_CHARS, secrets);
    this.requestID = sanitizeField(details.requestID, MAX_FIELD_CHARS, secrets);
  }
}

/** The reason a call's controller is aborted with when its deadline passes. */
export const TIMEOUT_REASON = new MeadowError("The call's deadline passed.");

/** The reason a streamed request is aborted with when its reader cancels the body. */
export const STREAM_CANCELLED = new MeadowError("The stream was cancelled.");

/** The path parameters an id is checked for. */
export type IdParam = "sandboxId" | "execId" | "imageId" | "projectId" | "keyId" | "provider" | "userId" | "inviteId" | "token";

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

/** A wait for a sandbox to run ended while it was still creating. */
export function sandboxWaitTimeoutError(): MeadowError {
  return new MeadowError("The sandbox was still creating when the wait ended.");
}

/** The options that add headers to a request. */
export type HeaderOption = "defaultHeaders" | "headers";

/** `defaultHeaders` or a call's `headers` tried to set `Authorization`. Nothing was sent. */
export function authorizationHeaderError(option: HeaderOption): MeadowError {
  return new MeadowError(`The ${option} option cannot set Authorization: the client sends its own key or session token.`);
}

/** `getNextPage` was called on the last page. */
export function noNextPageError(): MeadowError {
  return new MeadowError("No next page: check hasNextPage() first.");
}

function isErrorBody(body: unknown): body is ErrorBody {
  return typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "object" && (body as { error?: unknown }).error !== null;
}

/** The error class for a status, as the OpenAI SDKs map them. `secrets` are removed from the shown fields. */
export function errorFor(status: number, body: unknown, headers: Headers, secrets: readonly string[] = []): APIStatusError {
  const options = { secrets };
  switch (status) {
    case 400:
      return new BadRequestError(status, body, headers, options);
    case 401:
      return new AuthenticationError(status, body, headers, options);
    case 403:
      return new PermissionDeniedError(status, body, headers, options);
    case 404:
      return new NotFoundError(status, body, headers, options);
    case 409:
      return new ConflictError(status, body, headers, options);
    case 422:
      return new UnprocessableEntityError(status, body, headers, options);
    case 429:
      return new RateLimitError(status, body, headers, options);
    default:
      if (status >= 500) return new InternalServerError(status, body, headers, options);
      return new APIStatusError(status, body, headers, options);
  }
}

/**
 * A 3xx answer. The SDK never follows a redirect, because the request carries
 * your key. The message names only the scheme, host and port of `Location`,
 * and the whole message is sanitized like an error field and cut at 500
 * characters. A `Location` that does not parse is "an unreadable location".
 */
export function redirectError(status: number, headers: Headers, body: unknown, secrets: readonly string[] = []): APIStatusError {
  const location = headers.get("location");
  let target = "an unreadable location";
  if (location === null) {
    target = "no location";
  } else if (location !== "") {
    try {
      const url = new URL(location);
      if (url.origin !== "null" && url.host !== "") target = url.origin;
    } catch {
      target = "an unreadable location";
    }
  }
  const message = sanitize(`Meadow answered with a redirect (${status}) to ${target}; redirects are not followed`, secrets);
  return new APIStatusError(status, body, headers, { message, secrets });
}
