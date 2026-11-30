/**
 * When a call is sent again, and how long the client waits first. `Core.send`
 * applies these rules; the README's Retries section states them for users.
 */
import { APIUserAbortError, hasErrorCode } from "./errors.js";

/** Retries after the first send, unless the client or the call sets `maxRetries`. */
export const DEFAULT_MAX_RETRIES = 2;
/** The first backoff, before jitter: 0.5 seconds, doubled on each retry. */
export const BASE_DELAY_MS = 500;
/** The longest backoff, and the longest `retry-after` the client waits for: 60 seconds. */
export const MAX_DELAY_MS = 60_000;

/** `error.code` values on a 503 that ask for any call to be sent again, with `x-should-retry: true`. */
const SEND_AGAIN_CODES: ReadonlySet<string> = new Set(["server_restarting", "database_unavailable"]);

/** Node.js error codes that mean the connection was never opened, so Meadow never saw the request. */
const NEVER_CONNECTED_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * Whether a response with this status is sent again.
 *
 * - A 429 is retried for every call.
 * - A 5xx is retried when `safe` is true: sending the call twice cannot do its work twice.
 * - A 503 is retried for any call when its `code` is `server_restarting` or
 *   `database_unavailable` and `x-should-retry` is `true`.
 * - Nothing else is retried.
 *
 * @param status - The HTTP status.
 * @param safe - True when the call is safe to repeat.
 * @param code - The `error.code` of the body, if any.
 * @param shouldRetry - The `x-should-retry` header, if any.
 */
export function retriesStatus(status: number, safe: boolean, code: string | undefined, shouldRetry: string | null): boolean {
  if (status === 429) return true;
  if (status < 500) return false;
  if (safe) return true;
  const serverAsks = (shouldRetry ?? "").toLowerCase() === "true";
  return status === 503 && serverAsks && code !== undefined && SEND_AGAIN_CODES.has(code);
}

/** True when the error shows the connection was never opened, so Meadow never saw the request. */
export function neverConnected(err: unknown): boolean {
  return hasErrorCode(err, NEVER_CONNECTED_CODES);
}

/**
 * The wait a `retry-after` header asks for, in milliseconds. The header is a
 * number of seconds or an HTTP date. Returns `undefined` when it is missing,
 * negative or unreadable.
 */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds < 0 ? undefined : seconds * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

/**
 * The wait before retry number `attempt + 1`, in milliseconds: 0.5 seconds
 * doubled per try, at most 60 seconds, then a random point in its upper half.
 */
export function backoff(attempt: number, random: () => number = Math.random): number {
  const delay = Math.min(BASE_DELAY_MS * 2 ** Math.min(attempt, 16), MAX_DELAY_MS);
  const half = delay / 2;
  return half + random() * half;
}

/**
 * Waits `ms` milliseconds. When `signal` aborts first it rejects with
 * `APIUserAbortError`, never with the signal's own reason, which is the
 * caller's value and may hold anything. The listener is removed either way.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new APIUserAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new APIUserAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
