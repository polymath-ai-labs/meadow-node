/** The time limits the resource methods give their calls when the caller sets no `timeout`. */

/**
 * Added to the time the server may hold a call open (a blocking `exec`, a
 * create with `wait`, `getExec` with `wait_seconds`), so the client does not
 * give up before the server answers: 30 seconds.
 */
export const SERVER_WAIT_GRACE_MS = 30_000;

/** The timeout of a file upload or download and of a build context upload: 10 minutes. */
export const FILE_TRANSFER_TIMEOUT_MS = 600_000;

/** The timeout, in milliseconds, of a call the server holds open for `seconds`. */
export function serverWaitTimeout(seconds: number): number {
  return seconds * 1000 + SERVER_WAIT_GRACE_MS;
}
