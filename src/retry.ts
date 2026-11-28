import { APIUserAbortError } from "./errors.js";

export const DEFAULT_MAX_RETRIES = 2;
export const BASE_DELAY_MS = 500;
export const MAX_DELAY_MS = 60_000;

const SEND_AGAIN_CODES = new Set(["server_restarting", "database_unavailable"]);

const NEVER_CONNECTED = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * Whether a response with this status is sent again. `safe` says the call
 * can be repeated without doing its work twice. A 429 is retried for every
 * call. A 5xx is retried for a safe call, and for any call when it is a 503
 * `server_restarting` or `database_unavailable` with `x-should-retry: true`.
 */
export function retriesStatus(status: number, safe: boolean, code: string | undefined, shouldRetry: string | null): boolean {
  if (status === 429) return true;
  if (status < 500) return false;
  if (safe) return true;
  return (
    status === 503 && (shouldRetry ?? "").toLowerCase() === "true" && code !== undefined && SEND_AGAIN_CODES.has(code)
  );
}

/** True when the error shows the connection was never opened, so Meadow never saw the request. */
export function neverConnected(err: unknown): boolean {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && NEVER_CONNECTED.has(code)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/** The wait a `retry-after` header asks for, in milliseconds: seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds < 0 ? undefined : seconds * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}

/** Exponential backoff with jitter: 0.5 s doubled per try, at most 60 s, then a random point in its upper half. */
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
