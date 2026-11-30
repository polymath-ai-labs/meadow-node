/**
 * The `fetch` the client uses when no `fetch` option is passed.
 *
 * Node.js's `fetch` stops waiting for response headers after 300 seconds,
 * and for the next body chunk after 300 seconds. Some calls wait longer on
 * purpose: `images.create({ wait: true })` (630 seconds by default), `exec`
 * with a long `timeout_seconds`, a sandbox create with a long wait. So each
 * request goes through an undici Agent with both limits taken from the time
 * left in its call, plus a second, so the client's own timer ends the call
 * first and the error is `APITimeoutError`. A streamed body has no body
 * limit: a command can print nothing for a long time.
 *
 * A `fetch` passed in the client options is called as it is, with its own
 * limits.
 */
import type { Dispatcher } from "undici";
// Only undici's Agent module is loaded. The package root, `undici`, makes
// itself the process-wide dispatcher of the runtime's fetch when it loads,
// which would change every other fetch in the program.
import Agent from "undici/lib/dispatcher/agent.js";

/** How long undici waits past the call's deadline, so the client's timer fires first. */
const MARGIN_MS = 1000;
/** The longest delay a timer takes. */
const MAX_TIMER_MS = 2_147_483_647;

let shared: InstanceType<typeof Agent> | undefined;

/** One Agent for every client, made on the first request. Its own limits are off: each request sets them. */
function sharedAgent(): InstanceType<typeof Agent> {
  shared ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 });
  return shared;
}

/**
 * Sends `request` with the runtime's `fetch`. The wait for headers, and for
 * each body chunk unless `stream`, may last `timeLeft` milliseconds plus a
 * second.
 *
 * @param agent - The dispatcher to send through. Tests pass their own.
 */
export function fetchWithDeadline(request: Request, timeLeft: number, stream: boolean, agent: Dispatcher = sharedAgent()): Promise<Response> {
  const limit = Math.min(Math.max(0, timeLeft) + MARGIN_MS, MAX_TIMER_MS);
  const dispatcher = agent.compose(
    (dispatch) => (options, handler) => dispatch({ ...options, headersTimeout: limit, bodyTimeout: stream ? 0 : limit }, handler),
  );
  // `dispatcher` is an undici option of Node.js's fetch that the DOM RequestInit type does not list.
  return globalThis.fetch(request, { dispatcher } as RequestInit);
}
