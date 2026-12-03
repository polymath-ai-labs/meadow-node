import { type Core, type RequestOptions, checkTimeout } from "../core.js";
import { APITimeoutError, type TimeoutOption } from "../errors.js";
import { sleep } from "../retry.js";

/** Options of `sandboxes.waitRunning` and `snapshots.waitReady`. */
export interface WaitOptions {
  /** Milliseconds to wait in total before giving up. From 1 to 2147483647. The method names its default. */
  timeout?: number;
  /** Milliseconds between polls, 1 second by default. From 1 to 2147483647. */
  interval?: number;
  /** Aborts the wait, also during the pause between polls. The wait then throws `APIUserAbortError`. */
  signal?: AbortSignal;
}

/** What `poll` needs: how to read the object, when it is done, and the errors to throw. */
export interface Poll<T> {
  core: Core;
  options: WaitOptions;
  defaultTimeout: number;
  defaultInterval: number;
  names: { timeout: TimeoutOption; interval: TimeoutOption };
  /** Reads the object once, with these per-call options. */
  read: (options: RequestOptions) => Promise<T>;
  /**
   * `true` when the wait is over and `value` is the answer. Throws to end the
   * wait with an error. `false` polls again: the object is still on its way,
   * or in a state this SDK does not know, which may still lead to the answer.
   */
  done: (value: T) => boolean;
  /** The error for a wait that ran out of time; `last` is the last object a poll read. */
  timedOut: (last: T | undefined) => Error;
}

/**
 * Polls until `done` says so. `timeout` bounds the whole wait: each poll may
 * take only the time left (and at most the client's `timeout`), and the
 * pause between polls is cut to the time left. No poll runs after the time
 * is up, so an object that gets there later is never reported as done.
 */
export async function poll<T>(p: Poll<T>): Promise<T> {
  const { options } = p;
  const timeout = options.timeout === undefined ? p.defaultTimeout : checkTimeout(options.timeout, p.names.timeout);
  const interval = options.interval === undefined ? p.defaultInterval : checkTimeout(options.interval, p.names.interval);
  const deadline = Date.now() + timeout;
  const signal = options.signal;
  let last: T | undefined;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw p.timedOut(last);
    // The poll gets the time left when that is shorter than the client's
    // timeout, and then its timeout is the end of the wait.
    const endsTheWait = left <= p.core.timeout;
    try {
      last = await p.read({ timeout: Math.min(left, p.core.timeout), ...(signal && { signal }) });
    } catch (err) {
      if (err instanceof APITimeoutError && endsTheWait) throw p.timedOut(last);
      throw err;
    }
    if (p.done(last)) return last;
    const rest = deadline - Date.now();
    if (rest <= 0) throw p.timedOut(last);
    if (interval >= rest) {
      // The pause runs to the end of the wait: no poll after it.
      await sleep(rest, signal);
      throw p.timedOut(last);
    }
    await sleep(interval, signal);
  }
}
