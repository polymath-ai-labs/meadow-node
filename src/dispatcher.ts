/**
 * The `fetch` the client uses when no `fetch` option is passed.
 *
 * Node.js's `fetch` stops waiting for response headers after 300 seconds,
 * and for the next body chunk after 300 seconds. Some calls wait longer on
 * purpose: `images.create({ wait: true })` (630 seconds by default), `exec`
 * with a long `timeout_seconds`, a machine create with a long wait.
 *
 * Each request goes through the runtime's global dispatcher, the one
 * `setGlobalDispatcher` installs, such as a `ProxyAgent`, so proxies, TLS
 * settings and interceptors still apply. Only its time limits change:
 *
 * - The wait for headers is the time left in the call plus a second, so the
 *   client's own timer ends the call first and the error is
 *   `APITimeoutError`.
 * - The wait for each body chunk is the same for a body read whole, the
 *   given `body` limit for a stream that has one (`execStream`), and the
 *   dispatcher's own limit for any other stream.
 *
 * A `fetch` passed in the client options is called as it is, with its own
 * limits. A runtime without undici's global dispatcher, such as Bun or Deno,
 * gets its plain `fetch`.
 */

/** The part of an undici dispatcher this file uses. */
interface Dispatcher {
  dispatch(options: Record<string, unknown>, handler: unknown): boolean;
}

/** Where Node.js's fetch, and the undici package, keep the global dispatcher. */
const GLOBAL_DISPATCHER = Symbol.for("undici.globalDispatcher.1");
/** How long undici waits past the call's deadline, so the client's timer fires first. */
const MARGIN_MS = 1000;
/** The longest delay a timer takes. */
const MAX_TIMER_MS = 2_147_483_647;

/** The time limits of one request, in milliseconds. */
export interface RequestLimits {
  /** The time left in the call. */
  timeLeft: number;
  /** True when the body streams to the caller. */
  stream: boolean;
  /** For a stream, the longest pause between body chunks. Left out, the dispatcher's own limit applies. */
  streamPause?: number | undefined;
}

function clamp(ms: number): number {
  return Math.min(Math.max(0, ms) + MARGIN_MS, MAX_TIMER_MS);
}

/**
 * The global dispatcher with `limits` set on each request it sends, and
 * every other property its own. Undefined when the runtime has none.
 */
export function withLimits(limits: RequestLimits): unknown {
  const base = (globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER] as Dispatcher | undefined;
  if (typeof base?.dispatch !== "function") return undefined;
  const set: Record<string, number> = { headersTimeout: clamp(limits.timeLeft) };
  if (!limits.stream) set["bodyTimeout"] = clamp(limits.timeLeft);
  else if (limits.streamPause !== undefined) set["bodyTimeout"] = clamp(limits.streamPause);
  return new Proxy(base, {
    get(target, key) {
      if (key === "dispatch") return (options: Record<string, unknown>, handler: unknown) => target.dispatch({ ...options, ...set }, handler);
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Sends `request` with the runtime's `fetch`, through the global dispatcher with `limits`. */
export function fetchWithDeadline(request: Request, limits: RequestLimits): Promise<Response> {
  const dispatcher = withLimits(limits);
  // `dispatcher` is an option of Node.js's fetch that the DOM RequestInit type does not list.
  return dispatcher === undefined ? globalThis.fetch(request) : globalThis.fetch(request, { dispatcher } as RequestInit);
}
