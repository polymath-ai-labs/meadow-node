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
  type HeaderOption,
  authorizationHeaderError,
  errorFor,
  redirectError,
} from "./errors.js";
import type { paths } from "./generated/schema.js";
import { protect } from "./protect.js";
import { sentJSON, sentValues } from "./sent.js";
import { DEFAULT_MAX_RETRIES, MAX_DELAY_MS, backoff, neverConnected, parseRetryAfter, retriesStatus, sleep } from "./retry.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.usemeadow.ai";
export const DEFAULT_TIMEOUT_MS = 60_000;
/** The largest JSON response the client reads by default: 32 MiB, counted after decompression. */
export const DEFAULT_MAX_RESPONSE_BYTES = 32 << 20;
/** The largest file `downloadFile` reads by default: 2 GiB. */
export const DEFAULT_MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;
export { MAX_ERROR_BODY_BYTES } from "./body.js";

export type Fetch = (input: Request) => Promise<Response>;

export interface ClientOptions {
  /**
   * Defaults to `process.env.MEADOW_API_KEY`. The client needs this or
   * `sessionToken`, not both.
   */
  apiKey?: string | undefined;
  /**
   * A signed-in person's session token, sent as `Authorization: Bearer` in
   * place of an API key. The People calls (`members`, `invites`, `me`) need
   * one: an API key gets 403 `scope_missing` there. With it set,
   * `MEADOW_API_KEY` is not read. No environment variable sets it.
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
  /** Milliseconds a call may take in total, body included, 60 seconds by default. */
  timeout?: number | undefined;
  /** Retries after the first send, 2 by default. */
  maxRetries?: number | undefined;
  /** The largest JSON response to read, in bytes after decompression. 32 MiB by default. */
  maxResponseBytes?: number | undefined;
  /** The largest file `downloadFile` and `downloadFileStream` read, in bytes. 2 GiB by default. */
  maxDownloadBytes?: number | undefined;
  /** A `fetch` to send requests with, such as one with a proxy. Defaults to the global `fetch`. */
  fetch?: Fetch | undefined;
  /**
   * Headers sent on every request. They replace the SDK's own `User-Agent`
   * and `Accept`, and a call's `headers` replace them. They cannot set
   * `Authorization`: the client throws when they do.
   */
  defaultHeaders?: Record<string, string> | undefined;
}

export interface RequestOptions {
  /** Milliseconds this call may take in total. */
  timeout?: number | undefined;
  /** Retries after the first send, for this call. */
  maxRetries?: number | undefined;
  /** Sent as `Idempotency-Key`. A random UUID is used on creates when you pass none. */
  idempotencyKey?: string | undefined;
  /** Aborts the call. */
  signal?: AbortSignal | undefined;
  /**
   * Extra headers for this call. They replace the client's `defaultHeaders`
   * and the SDK's own. They cannot set `Authorization`: the call throws
   * before it sends anything. `idempotencyKey` wins over an
   * `Idempotency-Key` header.
   */
  headers?: Record<string, string> | undefined;
}

export interface SendOptions extends RequestOptions {
  /** True when sending the call twice cannot do its work twice. */
  safe: boolean;
  /** The body is a stream: the deadline ends once the headers arrive, and nothing is retried after that. */
  stream?: boolean;
  /** The most bytes of a successful body. Defaults to the client's `maxResponseBytes`, and to no limit for a stream. */
  maxBytes?: number;
  /** For a stream: what the body is, which picks the fixed message a read failure gets. */
  phase?: "stream" | "download";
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
export function userAgent(): string {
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

/** A header name the client sets itself and no option may set. */
function refuseAuthorization(headers: Record<string, string> | undefined, where: HeaderOption): void {
  for (const name of Object.keys(headers ?? {})) {
    if (name.trim().toLowerCase() === "authorization") {
      throw authorizationHeaderError(where);
    }
  }
}

export class Core {
  readonly #apiKey: string;
  /** True when the credential is a session token, not an API key. */
  readonly session: boolean;
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly maxResponseBytes: number;
  readonly maxDownloadBytes: number;
  readonly api: Client<paths>;
  readonly #fetch: Fetch;
  readonly #headers: Record<string, string>;

  constructor(options: ClientOptions = {}) {
    const env = typeof process !== "undefined" ? process.env : {};
    if (options.apiKey && options.sessionToken) {
      throw new MeadowError("Pass apiKey or sessionToken to the client, not both.");
    }
    // A session token passed in code, even an empty one, means the client
    // never falls back to an API key.
    const session = options.sessionToken !== undefined;
    const credential = session ? options.sessionToken : (options.apiKey ?? env["MEADOW_API_KEY"]);
    if (!credential) {
      throw new MeadowError(
        "The MEADOW_API_KEY environment variable is missing or empty. Set it, or pass apiKey or sessionToken to the client.",
      );
    }
    refuseAuthorization(options.defaultHeaders, "defaultHeaders");
    this.#apiKey = credential;
    this.session = session;
    this.baseURL = checkBaseURL(options.baseURL ?? (env["MEADOW_BASE_URL"] || DEFAULT_BASE_URL), options.allowInsecureHttp ?? false);
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.maxDownloadBytes = options.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES;
    this.#fetch = options.fetch ?? ((req) => globalThis.fetch(req));
    this.#headers = {
      "User-Agent": userAgent(),
      ...options.defaultHeaders,
    };
    this.api = protectedClient(createClient<paths>({ baseUrl: this.baseURL, fetch: (req) => this.#fetch(req) }));
  }

  /**
   * The strings an error about this call removes: the client's key and every
   * value of 8 or more characters the call sends (see `sentValues`). For a
   * caller that reads the answer itself, such as a streamed command.
   */
  sentSecrets(url: string, json: unknown, options: RequestOptions = {}): string[] {
    const headers = this.#headersFor(new Headers(), options);
    return [this.#apiKey, ...sentValues({ url, headers, json })];
  }

  /** A `fetch` for openapi-fetch that applies the headers, the timeout and the retry rules of one call. */
  fetchFor(options: SendOptions): Fetch {
    return (req) => this.send(req, options);
  }

  /** A request built from a path and query on this client's base URL. */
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
   * `APITimeoutError`, `RequestBodyError` or
   * `ResponseTooLargeError`. An error built from an answer redacts what the
   * request sent (see `sentValues`). The caller's abort listener is removed
   * when the call ends, and for a stream when the body ends, fails or is
   * cancelled.
   */
  async send(original: Request, options: SendOptions): Promise<Response> {
    const maxRetries = options.maxRetries ?? this.maxRetries;
    const deadline = Date.now() + (options.timeout ?? this.timeout);
    const timeLeft = () => deadline - Date.now();
    const maxBytes = options.maxBytes ?? (options.stream ? Number.POSITIVE_INFINITY : this.maxResponseBytes);
    // The deadline covers the copy of the request body too.
    const headers = this.#headersFor(original.headers, options);
    const bytes = await requestBytes(original, { deadline, signal: options.signal });
    const base = new Request(original.url, { method: original.method, headers, body: bytes, redirect: "manual" });
    const secrets = [this.#apiKey, ...sentValues({ url: base.url, headers, json: sentJSON(bytes, headers.get("content-type")) })];

    const pause = async (ms: number) => {
      const left = timeLeft();
      await sleep(Math.max(0, Math.min(ms, left)), options.signal);
      if (ms >= left) throw new APITimeoutError();
    };

    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) throw new APIUserAbortError();
      if (timeLeft() <= 0) throw new APITimeoutError();
      const canRetry = attempt < maxRetries;
      const controller = new AbortController();
      const onUserAbort = () => controller.abort(options.signal?.reason);
      options.signal?.addEventListener("abort", onUserAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(TIMEOUT_REASON);
      }, timeLeft());
      let detached = false;
      const done = () => {
        if (detached) return;
        detached = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onUserAbort);
      };
      const connectionError = (err: unknown) =>
        timedOut ? new APITimeoutError(err) : new APIConnectionError(err);

      let response: Response;
      try {
        response = await this.#fetch(new Request(base.clone(), { signal: controller.signal, redirect: "manual" }));
      } catch (err) {
        done();
        if (options.signal?.aborted) throw new APIUserAbortError();
        if (timedOut) throw new APITimeoutError(err);
        if (canRetry && (options.safe || neverConnected(err))) {
          await pause(backoff(attempt));
          continue;
        }
        throw connectionError(err);
      }

      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
        const text = await readErrorText(response);
        done();
        if (timedOut) throw new APITimeoutError();
        throw redirectError(response.status, response.headers, parseBody(text), secrets);
      }

      if (response.ok) {
        if (options.stream) {
          // The caller's signal stays connected while the body is read, so
          // aborting it after the headers arrived still closes the body.
          // The listener is removed when the body ends, fails or is cancelled.
          clearTimeout(timer);
          if (response.body === null) {
            done();
            return response;
          }
          const body = guardStream(response.body, {
            limit: maxBytes,
            onEnd: done,
            onCancel: () => controller.abort(STREAM_CANCELLED),
            signal: options.signal,
            phase: options.phase ?? "stream",
          });
          return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
        }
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
            controller.abort(STREAM_CANCELLED);
            throw err;
          }
          if (options.signal?.aborted) throw new APIUserAbortError();
          if (timedOut) throw new APITimeoutError(err);
          if (canRetry && options.safe) {
            done();
            await pause(backoff(attempt));
            continue;
          }
          throw connectionError(err);
        } finally {
          done();
        }
      }

      const text = await readErrorText(response);
      done();
      if (options.signal?.aborted) throw new APIUserAbortError();
      if (timedOut) throw new APITimeoutError();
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
    refuseAuthorization(options.headers, "headers");
    const headers = new Headers(base);
    for (const [key, value] of Object.entries(this.#headers)) headers.set(key, value);
    for (const [key, value] of Object.entries(options.headers ?? {})) headers.set(key, value);
    if (!options.noCredential) headers.set("Authorization", `Bearer ${this.#apiKey}`);
    if (options.idempotencyKey !== undefined) headers.set("Idempotency-Key", options.idempotencyKey);
    if (!headers.has("Accept")) headers.set("Accept", options.stream ? "text/event-stream" : "application/json");
    return headers;
  }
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
export function checkBaseURL(raw: string, allowInsecureHttp = false): string {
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

export function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}
