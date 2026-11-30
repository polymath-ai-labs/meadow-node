/**
 * The transport under every call: options, credentials, headers, the
 * deadline, retries and the response boundary. The resource classes describe
 * each operation and hand it to `Core`, which sends it.
 */
import createClient, { type Client } from "openapi-fetch";
import { guardStream, readAll, readErrorText, requestBytes } from "./body.js";
import {
  APIConnectionError,
  APITimeoutError,
  APIUserAbortError,
  InvalidResponseError,
  MeadowError,
  ResponseTooLargeError,
  STREAM_CANCELLED,
  TIMEOUT_REASON,
  type CredentialSource,
  type HeaderOption,
  authorizationHeaderError,
  errorFor,
  hasErrorCode,
  redirectError,
  unsendableCredentialError,
  unsendableHeaderError,
  type TimeoutOption,
  invalidTimeoutError,
} from "./errors.js";
import type { paths } from "./generated/schema.js";
import { type RequestLimits, fetchWithDeadline } from "./dispatcher.js";
import { protect } from "./protect.js";
import { sentJSON, sentValues } from "./sent.js";
import { DEFAULT_MAX_RETRIES, MAX_DELAY_MS, backoff, neverConnected, parseRetryAfter, retriesStatus, sleep } from "./retry.js";
import { VERSION } from "./version.js";

/** The hosted Meadow API. The client uses it when neither `baseURL` nor `MEADOW_BASE_URL` is set. */
export const DEFAULT_BASE_URL = "https://api.usemeadow.ai";
/** How long a call may take in total unless `timeout` is set: 60 seconds. */
export const DEFAULT_TIMEOUT_MS = 60_000;
/** The largest JSON response the client reads by default: 32 MiB, counted after decompression. */
export const DEFAULT_MAX_RESPONSE_BYTES = 32 << 20;
/** The largest file `downloadFile` reads by default: 2 GiB. */
export const DEFAULT_MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * A `fetch` the client sends every request with. It gets one `Request` and
 * returns its `Response`. Pass one to route requests through a proxy or to
 * record them in a test.
 */
export type Fetch = (input: Request) => Promise<Response>;

/**
 * The options of `new Meadow(options)`. Every option is optional: with none,
 * the client reads `MEADOW_API_KEY` and `MEADOW_BASE_URL`.
 *
 * @example
 * ```ts
 * const client = new Meadow({ timeout: 20_000, maxRetries: 4 });
 * ```
 */
export interface ClientOptions {
  /**
   * Defaults to `process.env.MEADOW_API_KEY`. The client needs this or
   * `sessionToken`, not both. Spaces, tabs and line breaks at either end are
   * dropped, so a key read from a file with its trailing newline works. A key
   * with a line break or NUL inside throws `MeadowError` when the client is
   * built.
   */
  apiKey?: string | undefined;
  /**
   * A signed-in person's session token, sent as `Authorization: Bearer` in
   * place of an API key. The People calls (`members`, `invites`, `me`) need
   * one: an API key gets 403 `scope_missing` there. With it set,
   * `MEADOW_API_KEY` is not read. No environment variable sets it. Spaces,
   * tabs and line breaks at either end are dropped, as for `apiKey`.
   */
  sessionToken?: string | undefined;
  /**
   * Defaults to `process.env.MEADOW_BASE_URL`, then `https://api.usemeadow.ai`.
   * It must use `https`. Plain `http` is allowed for a loopback host
   * (`localhost`, `127.0.0.0/8`, `::1`) or with `allowInsecureHttp`. It may
   * have a path, and no user info, query or fragment. The host receives your
   * key: set it only to a host you trust.
   */
  baseURL?: string | undefined;
  /** Allows a plain `http` base URL on a host that is not loopback. The key then travels unencrypted. */
  allowInsecureHttp?: boolean | undefined;
  /**
   * Milliseconds a call may take in total, body included, 60 seconds by
   * default. From 1 to 2147483647 (about 24.8 days); anything else, such as
   * 0 or `Infinity`, throws `MeadowError` when the client is built.
   */
  timeout?: number | undefined;
  /** Retries after the first send, 2 by default. */
  maxRetries?: number | undefined;
  /** The largest JSON response to read, in bytes after decompression. 32 MiB by default. */
  maxResponseBytes?: number | undefined;
  /** The largest file `downloadFile` and `downloadFileStream` read, in bytes. 2 GiB by default. */
  maxDownloadBytes?: number | undefined;
  /**
   * A `fetch` to send requests with. Defaults to the global `fetch`, through
   * the runtime's global dispatcher (a proxy installed with
   * `setGlobalDispatcher` applies), with each request's header and body
   * limits taken from the call's `timeout` (see `dispatcher.ts`). A `fetch`
   * passed here keeps its own limits: Node.js's stops waiting for headers
   * after 300 seconds, which ends calls that wait longer, such as `exec` with
   * a long `timeout_seconds`.
   */
  fetch?: Fetch | undefined;
  /**
   * Headers sent on every request. They replace the SDK's own `User-Agent`
   * and `Accept`, and a call's `headers` replace them. They cannot set
   * `Authorization`: the client throws when they do.
   */
  defaultHeaders?: Record<string, string> | undefined;
}

/**
 * Options for one call, passed last to every method. Each one replaces the
 * client's setting for that call only.
 *
 * @example
 * ```ts
 * await client.sandboxes.get(id, { timeout: 5_000, maxRetries: 0 });
 * ```
 */
export interface RequestOptions {
  /** Milliseconds this call may take in total, from 1 to 2147483647. Anything else rejects with `MeadowError` before a request. */
  timeout?: number | undefined;
  /** Retries after the first send, for this call. */
  maxRetries?: number | undefined;
  /** Sent as `Idempotency-Key`. A random UUID is used on creates when you pass none. */
  idempotencyKey?: string | undefined;
  /** Aborts the call, also while a body is read. The call then throws `APIUserAbortError`. */
  signal?: AbortSignal | undefined;
  /**
   * Extra headers for this call. They replace the client's `defaultHeaders`
   * and the SDK's own. They cannot set `Authorization`: the call throws
   * before it sends anything. `idempotencyKey` wins over an
   * `Idempotency-Key` header.
   */
  headers?: Record<string, string> | undefined;
}

/** What a resource method tells `Core.send` about one operation, on top of the caller's options. */
export interface SendOptions extends RequestOptions {
  /** True when sending the call twice cannot do its work twice. */
  safe: boolean;
  /** The body is a stream: the deadline ends once the headers arrive, and nothing is retried after that. */
  stream?: boolean;
  /** The most bytes of a successful body. Defaults to the client's `maxResponseBytes`, and to no limit for a stream. */
  maxBytes?: number;
  /** For a stream: what the body is, which picks the fixed message a read failure gets. */
  phase?: "stream" | "download";
  /** For a stream: the longest pause between body chunks, in milliseconds. Left out, the dispatcher's own limit applies. */
  streamPause?: number;
  /** The operation needs no credential: the call sends no `Authorization` header. */
  noCredential?: boolean;
}

type Method = "GET" | "PUT" | "POST" | "DELETE" | "PATCH";
const METHODS: readonly Method[] = ["GET", "PUT", "POST", "DELETE", "PATCH"];

/**
 * The one boundary every openapi-fetch call passes: the parsed body is
 * protected at any depth, and a body that is not valid JSON becomes an
 * `InvalidResponseError` that does not print the body.
 */
function protectedClient(client: Client<paths>): Client<paths> {
  const out: Record<string, unknown> = { ...client };
  for (const method of METHODS) {
    const call = client[method] as (...args: unknown[]) => Promise<{ data?: unknown }>;
    out[method] = async (...args: unknown[]) => {
      let result: { data?: unknown };
      try {
        result = await call(...args);
      } catch (err) {
        if (err instanceof MeadowError) throw err;
        throw new InvalidResponseError(err);
      }
      if (result.data !== undefined) {
        protect(result.data);
        setRequestID(result.data, (result as { response?: Response }).response);
      }
      return result;
    };
  }
  return out as unknown as Client<paths>;
}

/** What every object a call returns carries: Meadow's id for the request. */
export type WithRequestID<T> = T & {
  /**
   * Meadow's id for the request that returned this object, from the
   * `x-request-id` header, or `null` when the answer had none. Quote it to
   * support. It is not enumerable, so `JSON.stringify` and `console.log`
   * leave it out.
   */
  readonly _request_id: string | null;
};

/** Sets `_request_id` on `value` from `response`, not enumerable. */
export function setRequestID(value: unknown, response: Response | undefined | null): void {
  if (typeof value !== "object" || value === null) return;
  const id = response?.headers.get("x-request-id") ?? null;
  Object.defineProperty(value, "_request_id", { value: id, enumerable: false, writable: false, configurable: true });
}

/** `value` typed as carrying `_request_id`, which is set to `null` when the call left none. */
export function withRequestID<T>(value: T): WithRequestID<T> {
  if (typeof value === "object" && value !== null && !Object.prototype.hasOwnProperty.call(value, "_request_id")) {
    setRequestID(value, null);
  }
  return value as WithRequestID<T>;
}

/** The `_request_id` a returned object carries, or `null`. */
export function requestIDOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const id = (value as { _request_id?: unknown })._request_id;
  return typeof id === "string" ? id : null;
}

/**
 * The User-Agent: the SDK version, then the runtime, its version, the OS and
 * the CPU architecture, such as `meadow-node/0.1.0 (node 22.12.0; linux x64)`.
 */
function userAgent(): string {
  const proc = typeof process !== "undefined" ? process : undefined;
  const versions = (proc?.versions ?? {}) as Record<string, string | undefined>;
  const runtime = versions["bun"]
    ? `bun ${versions["bun"]}`
    : versions["deno"]
      ? `deno ${versions["deno"]}`
      : versions["node"]
        ? `node ${versions["node"]}`
        : "unknown";
  const platform = proc?.platform && proc?.arch ? `; ${proc.platform} ${proc.arch}` : "";
  return `meadow-node/${VERSION} (${runtime}${platform})`;
}

/** True when `name: value` can be sent as a header. A CR, LF or NUL anywhere in the value never can. */
function sendable(name: string, value: string): boolean {
  if (/[\r\n\0]/.test(value)) return false;
  try {
    new Headers([[name, value]]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Throws when `headers` sets `Authorization`, which only the client sets, or
 * holds a header that cannot be sent. `where` names the option for the
 * message, which names the header and never shows its value.
 */
function checkHeaderOption(headers: Record<string, string> | undefined, where: HeaderOption): void {
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (name.trim().toLowerCase() === "authorization") {
      throw authorizationHeaderError(where);
    }
    if (!sendable(name, value)) throw unsendableHeaderError(where, name);
  }
}

/** ASCII whitespace at either end of a credential: space, tab, LF, VT, FF and CR. */
const CREDENTIAL_ENDS = /^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g;

/**
 * Drops ASCII whitespace from both ends of a credential, such as the
 * newline at the end of a key read from a file. `undefined` stays
 * `undefined`. Whitespace inside the value is kept, for `checkCredential`.
 */
function trimCredential(value: string | undefined): string | undefined {
  return value?.replace(CREDENTIAL_ENDS, "");
}

/** Returns `value` when it can be sent as a bearer token, else throws an error that names `source` and never shows the value. */
function checkCredential(value: string, source: CredentialSource): string {
  if (!sendable("Authorization", `Bearer ${value}`)) throw unsendableCredentialError(source);
  return value;
}

/**
 * The credential a client sends, from its options and the environment.
 * A session token passed in code, even an empty one, means the client never
 * falls back to an API key. Throws `MeadowError` when the credential is
 * missing or empty, when both are passed, or when the credential holds a
 * character a header cannot carry, such as a line break inside it. Every
 * credential is trimmed first (`trimCredential`), so a value of only
 * whitespace counts as empty.
 */
function resolveCredential(options: ClientOptions, env: Record<string, string | undefined>): { credential: string; session: boolean } {
  const sessionToken = trimCredential(options.sessionToken);
  const optionKey = trimCredential(options.apiKey);
  if (optionKey && sessionToken) {
    throw new MeadowError("Pass apiKey or sessionToken to the client, not both.");
  }
  if (sessionToken !== undefined) {
    if (!sessionToken) throw new MeadowError("The sessionToken option is empty. Pass apiKey or sessionToken with a value.");
    return { credential: checkCredential(sessionToken, "sessionToken option"), session: true };
  }
  if (optionKey === "") {
    throw new MeadowError(
      "The apiKey option is empty. Pass apiKey or sessionToken with a value, or leave apiKey out to read MEADOW_API_KEY.",
    );
  }
  const source: CredentialSource = optionKey === undefined ? "MEADOW_API_KEY environment variable" : "apiKey option";
  const apiKey = optionKey ?? trimCredential(env["MEADOW_API_KEY"]);
  if (!apiKey) {
    throw new MeadowError(
      "The MEADOW_API_KEY environment variable is missing or empty. Set it, or pass apiKey or sessionToken to the client.",
    );
  }
  return { credential: checkCredential(apiKey, source), session: false };
}

/**
 * Sends the requests of one client. Every resource method goes through
 * `send`, either directly or through `api` (openapi-fetch with `fetchFor`).
 * Code that uses the SDK never builds one: `new Meadow()` does.
 */
export class Core {
  /** The API key or session token. Never printed: `Meadow` shows `[redacted]`. */
  readonly #credential: string;
  /** True when the credential is a session token, not an API key. */
  readonly session: boolean;
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly maxResponseBytes: number;
  readonly maxDownloadBytes: number;
  readonly api: Client<paths>;
  /** Sends one attempt: the `fetch` option as it is, else `fetchWithDeadline`. */
  readonly #fetch: (request: Request, limits: RequestLimits) => Promise<Response>;
  readonly #headers: Record<string, string>;

  constructor(options: ClientOptions = {}) {
    const env = typeof process !== "undefined" ? process.env : {};
    const { credential, session } = resolveCredential(options, env);
    checkHeaderOption(options.defaultHeaders, "defaultHeaders");
    this.#credential = credential;
    this.session = session;
    this.baseURL = checkBaseURL(options.baseURL ?? (env["MEADOW_BASE_URL"] || DEFAULT_BASE_URL), options.allowInsecureHttp ?? false);
    this.timeout = options.timeout === undefined ? DEFAULT_TIMEOUT_MS : checkTimeout(options.timeout, "timeout option");
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.maxDownloadBytes = options.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES;
    const userFetch = options.fetch;
    this.#fetch = userFetch ? (req) => userFetch(req) : fetchWithDeadline;
    this.#headers = {
      "User-Agent": userAgent(),
      ...options.defaultHeaders,
    };
    this.api = protectedClient(createClient<paths>({ baseUrl: this.baseURL, fetch: (req) => this.#fetch(req, { timeLeft: this.timeout, stream: false }) }));
  }

  /**
   * The strings an error about this call removes: the client's key and every
   * value of 8 or more characters the call sends (see `sentValues`). For a
   * caller that reads the answer itself, such as a streamed command.
   */
  sentSecrets(url: string, json: unknown, options: RequestOptions = {}): string[] {
    return this.#secretsOf(url, this.#headersFor(new Headers(), options), json);
  }

  /** The client's credential and every value of 8 or more characters in the URL, the headers and the JSON body. */
  #secretsOf(url: string, headers: Headers, json: unknown): string[] {
    return [this.#credential, ...sentValues({ url, headers, json })];
  }

  /** A `fetch` for openapi-fetch that applies the headers, the timeout and the retry rules of one call. */
  fetchFor(options: SendOptions): Fetch {
    return (req) => this.send(req, options);
  }

  /**
   * A request for a path on this client's base URL, for the calls that do not
   * go through openapi-fetch (file transfers and streams). Query values that
   * are `undefined` are left out.
   */
  request(method: string, path: string, init: { query?: Record<string, string | number | boolean | undefined>; body?: BodyInit; contentType?: string } = {}): Request {
    const url = new URL(this.baseURL + path);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = {};
    if (init.contentType) headers["Content-Type"] = init.contentType;
    return new Request(url, { method, headers, body: init.body ?? null });
  }

  /**
   * Sends a request with retries under one deadline: `timeout` covers the
   * copy of the request body, every attempt, every wait between attempts and
   * every body read, error bodies included. Returns a 2xx response, or throws
   * the error class for the status, `APIConnectionError`,
   * `APITimeoutError`, `APIUserAbortError`, `RequestBodyError` or
   * `ResponseTooLargeError`. An error built from an answer redacts what the
   * request sent (see `sentValues`). The caller's abort listener is removed
   * when the call ends, and for a stream when the body ends, fails or is
   * cancelled.
   *
   * Each attempt runs these steps:
   *
   * 1. Send. A failure is retried when the call is safe or never connected.
   * 2. A 3xx is never followed: it throws.
   * 3. A 2xx stream is returned with its body guarded; a 2xx JSON body is
   *    read under the size limit. A failed read is retried when safe.
   * 4. Any other status is read, then retried by the rules in `retry.ts` or thrown.
   */
  async send(original: Request, options: SendOptions): Promise<Response> {
    const maxRetries = options.maxRetries ?? this.maxRetries;
    const timeout = options.timeout === undefined ? this.timeout : checkTimeout(options.timeout, "call's timeout");
    const deadline = Date.now() + timeout;
    const timeLeft = () => deadline - Date.now();
    const maxBytes = options.maxBytes ?? (options.stream ? Number.POSITIVE_INFINITY : this.maxResponseBytes);
    // The deadline covers the copy of the request body too.
    const headers = this.#headersFor(original.headers, options);
    const bytes = await requestBytes(original, { deadline, signal: options.signal });
    const base = new Request(original.url, { method: original.method, headers, body: bytes, redirect: "manual" });
    const secrets = this.#secretsOf(base.url, headers, sentJSON(bytes, headers.get("content-type")));

    /** Waits before a retry. A wait that would pass the deadline waits out the time left, then throws `APITimeoutError`. */
    const pause = async (ms: number) => {
      const left = timeLeft();
      await sleep(Math.max(0, Math.min(ms, left)), options.signal);
      if (ms >= left) throw new APITimeoutError();
    };

    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) throw new APIUserAbortError();
      if (timeLeft() <= 0) throw new APITimeoutError();
      const canRetry = attempt < maxRetries;
      const current = startAttempt(timeLeft(), options.signal);
      const connectionError = (err: unknown) =>
        current.timedOut || fetchTimedOut(err) ? new APITimeoutError(err) : new APIConnectionError(err);

      // 1. Send.
      let response: Response;
      try {
        current.request = new Request(base.clone(), { signal: current.controller.signal, redirect: "manual" });
        response = await this.#fetch(current.request, {
          timeLeft: timeLeft(),
          stream: options.stream === true,
          streamPause: options.streamPause,
        });
      } catch (err) {
        current.end();
        if (options.signal?.aborted) throw new APIUserAbortError();
        if (current.timedOut) throw new APITimeoutError(err);
        if (canRetry && (options.safe || neverConnected(err))) {
          await pause(backoff(attempt));
          continue;
        }
        throw connectionError(err);
      }

      // 2. A redirect is never followed.
      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
        const text = await readErrorText(response, () => current.controller.abort(STREAM_CANCELLED));
        current.end();
        if (current.timedOut) throw new APITimeoutError();
        throw redirectError(response.status, response.headers, parseBody(text), secrets);
      }

      // 3. A success: a stream, or a body read whole.
      if (response.ok) {
        if (options.stream) return streamedResponse(response, current, maxBytes, options);
        try {
          const body = await readAll(response, maxBytes);
          return new Response(response.status === 204 ? null : body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        } catch (err) {
          if (err instanceof ResponseTooLargeError) {
            // Cancelling the reader is not enough on every Node.js version:
            // the undici in Node.js 22.0 keeps reading a chunked body after
            // it. Aborting the request closes the connection.
            current.controller.abort(STREAM_CANCELLED);
            throw err;
          }
          if (options.signal?.aborted) throw new APIUserAbortError();
          if (current.timedOut) throw new APITimeoutError(err);
          if (canRetry && options.safe) {
            current.end();
            await pause(backoff(attempt));
            continue;
          }
          throw connectionError(err);
        } finally {
          current.end();
        }
      }

      // 4. An error status: retried by the rules in retry.ts, else thrown.
      const text = await readErrorText(response, () => current.controller.abort(STREAM_CANCELLED));
      current.end();
      if (options.signal?.aborted) throw new APIUserAbortError();
      if (current.timedOut) throw new APITimeoutError();
      const body = parseBody(text);
      const code = errorCode(body);
      if (canRetry && retriesStatus(response.status, options.safe, code, response.headers.get("x-should-retry"))) {
        const asked = parseRetryAfter(response.headers.get("retry-after"));
        if (asked === undefined || asked <= MAX_DELAY_MS) {
          await pause(asked ?? backoff(attempt));
          continue;
        }
      }
      throw errorFor(response.status, body, response.headers, secrets);
    }
  }

  /**
   * The `Idempotency-Key` a create sends: the caller's `idempotencyKey`, else
   * an `Idempotency-Key` in the call's `headers`, else a new UUID. A session
   * token gets none of its own, because the API refuses the header on a
   * session (400 `header_invalid`).
   */
  idempotencyKeyFor(options: RequestOptions): string | undefined {
    if (options.idempotencyKey !== undefined) return options.idempotencyKey;
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (name.trim().toLowerCase() === "idempotency-key") return value;
    }
    return this.session ? undefined : newIdempotencyKey();
  }

  #headersFor(base: Headers, options: RequestOptions & { stream?: boolean; noCredential?: boolean }): Headers {
    checkHeaderOption(options.headers, "headers");
    try {
      const headers = new Headers(base);
      for (const [key, value] of Object.entries(this.#headers)) headers.set(key, value);
      for (const [key, value] of Object.entries(options.headers ?? {})) headers.set(key, value);
      if (!options.noCredential) headers.set("Authorization", `Bearer ${this.#credential}`);
      if (options.idempotencyKey !== undefined) headers.set("Idempotency-Key", options.idempotencyKey);
      if (!headers.has("Accept")) headers.set("Accept", options.stream ? "text/event-stream" : "application/json");
      return headers;
    } catch {
      // The checks above should leave nothing to fail here. If something
      // does, its error can repeat a header value, the key included, so it
      // is not kept.
      throw new MeadowError("The request headers could not be built. Check the idempotencyKey and headers options.");
    }
  }
}

/** The longest delay a timer runs: 2147483647 ms, about 24.8 days. A longer one runs after 1 ms. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Returns `value` when a timer can run it: a finite number of milliseconds
 * above 0 and at most 2147483647. Else throws `MeadowError` naming `what`.
 */
export function checkTimeout(value: unknown, what: TimeoutOption): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > MAX_TIMEOUT_MS) {
    throw invalidTimeoutError(what);
  }
  return value;
}

/** One send of a request: its abort controller, its deadline timer and the caller's abort listener. */
interface AttemptState {
  /** Aborts this attempt's `fetch` and body. */
  readonly controller: AbortController;
  /**
   * The request this attempt sent, held until the attempt ends (for a stream,
   * until its body ends). The runtime's fetch follows the request's signal
   * through a weak reference, so a request nothing holds can be collected
   * mid-call, and then aborting no longer reaches the connection.
   */
  request: Request | undefined;
  /** True once the deadline timer fired. */
  readonly timedOut: boolean;
  /** Stops the deadline timer and leaves the caller's listener in place, for a streamed body. */
  stopTimer(): void;
  /** Stops the timer and removes the caller's listener. Safe to call more than once. */
  end(): void;
}

/**
 * Starts one attempt: a controller that the caller's `signal` and a timer of
 * `timeLeft` milliseconds both abort.
 */
/** undici's own header or body timeout, which ends a call as a timeout, not a failed connection. */
function fetchTimedOut(err: unknown): boolean {
  return hasErrorCode(err, FETCH_TIMEOUT_CODES);
}

const FETCH_TIMEOUT_CODES: ReadonlySet<string> = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

function startAttempt(timeLeft: number, signal: AbortSignal | undefined): AttemptState {
  const controller = new AbortController();
  const onUserAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onUserAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(TIMEOUT_REASON);
  }, timeLeft);
  let ended = false;
  const state: AttemptState = {
    controller,
    request: undefined,
    get timedOut() {
      return timedOut;
    },
    stopTimer: () => clearTimeout(timer),
    end: () => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onUserAbort);
      state.request = undefined;
    },
  };
  return state;
}

/**
 * A 2xx response whose body streams. The deadline ends here, once the headers
 * arrived. The caller's signal stays connected while the body is read, so
 * aborting it later still closes the body. The listener is removed when the
 * body ends, fails or is cancelled.
 */
function streamedResponse(response: Response, attempt: AttemptState, maxBytes: number, options: SendOptions): Response {
  attempt.stopTimer();
  if (response.body === null) {
    attempt.end();
    return response;
  }
  const body = guardStream(response.body, {
    limit: maxBytes,
    onEnd: attempt.end,
    onCancel: () => attempt.controller.abort(STREAM_CANCELLED),
    signal: options.signal,
    phase: options.phase ?? "stream",
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

const LOOPBACK_HOSTS = new Set(["localhost", "[::1]"]);

function isLoopback(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}

/**
 * The base URL with no trailing `/`, or an error naming the rule it breaks.
 * The same rules apply to `MEADOW_BASE_URL`. The error never repeats the
 * value, which may hold a credential.
 */
function checkBaseURL(raw: string, allowInsecureHttp = false): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MeadowError("The base URL is not a valid URL.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new MeadowError("The base URL must not include a user name or password.");
  }
  if (raw.includes("?")) throw new MeadowError("The base URL must not include a query.");
  if (raw.includes("#")) throw new MeadowError("The base URL must not include a fragment.");
  if (url.protocol === "http:") {
    if (!isLoopback(url.hostname) && !allowInsecureHttp) {
      throw new MeadowError(
        "The base URL must use https. Plain http is allowed only for localhost, 127.0.0.0/8 and ::1, or with allowInsecureHttp: true.",
      );
    }
  } else if (url.protocol !== "https:") {
    throw new MeadowError("The base URL must use https.");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function parseBody(text: string): unknown {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorCode(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const err = (body as { error?: { code?: unknown } }).error;
  return typeof err?.code === "string" ? err.code : undefined;
}

function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}
