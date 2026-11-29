import { APIConnectionError, APIUserAbortError, ExecStreamError, MeadowError } from "./errors.js";
import { installView } from "./display.js";
import { readEvents } from "./streaming.js";
import type { ExecEvent } from "./types.js";

/** The highest exit code a command can report. */
export const MAX_EXIT_CODE = 255;

/**
 * A `stdout` or `stderr` event. `data` is readable, and printing or
 * serializing the event shows only its length.
 */
function outputEvent(type: "stdout" | "stderr", data: string): ExecEvent {
  const event = { type } as { type: "stdout" | "stderr"; data: string };
  Object.defineProperty(event, "data", { value: data, enumerable: false, writable: false, configurable: true });
  installView(event, () => ({ type, data: `[${data.length} characters]` }), { json: true });
  return event;
}

/**
 * The output of a streamed command. Iterate it with `for await`: it yields
 * `stdout` and `stderr` chunks, then one `exit` event. A stream that ends
 * with an `error` event, without `exit`, or with an `exit` event that has no
 * valid exit code throws `ExecStreamError`. Leaving the loop early, calling
 * `abort()` or aborting your signal closes the connection.
 */
export class ExecStream implements AsyncIterable<ExecEvent> {
  readonly #response: Response;
  readonly #controller: AbortController | undefined;
  readonly #signal: AbortSignal | undefined;
  readonly #secrets: readonly string[];

  constructor(response: Response, controller?: AbortController, secrets: readonly string[] = [], signal?: AbortSignal) {
    this.#response = response;
    this.#controller = controller;
    this.#secrets = secrets;
    this.#signal = signal ?? controller?.signal;
  }

  /** The HTTP response, for its headers. */
  get response(): Response {
    return this.#response;
  }

  /** Meadow's id for the request. */
  get requestID(): string | undefined {
    return this.#response.headers.get("x-request-id") ?? undefined;
  }

  /** The same as `requestID`, under the name every other returned object uses. */
  get _request_id(): string | null {
    return this.requestID ?? null;
  }

  /** Stops reading and closes the connection. The command keeps running until its timeout. */
  abort(): void {
    this.#controller?.abort();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<ExecEvent> {
    const secrets = this.#secrets;
    const requestID = this.requestID;
    let ended = false;
    try {
      if (this.#response.body === null) throw new ExecStreamError("The stream has no body.", { requestID, secrets });
      for await (const sse of readEvents(this.#response.body)) {
        if (sse.event === "stdout" || sse.event === "stderr") {
          yield outputEvent(sse.event, parseText(sse.data));
        } else if (sse.event === "exit") {
          const exit = parseJSON(sse.data);
          const code = typeof exit === "object" && exit !== null ? (exit as { exit_code?: unknown }).exit_code : undefined;
          if (typeof code !== "number" || !Number.isInteger(code) || code < 0 || code > MAX_EXIT_CODE) {
            throw new ExecStreamError("The stream sent an exit event without an integer exit_code from 0 to 255.", { requestID, secrets });
          }
          ended = true;
          yield { type: "exit", exit_code: code, timed_out: (exit as { timed_out?: unknown }).timed_out === true };
          return;
        } else if (sse.event === "error") {
          const detail = parseJSON(sse.data) as { error?: Record<string, unknown>; request_id?: unknown } | undefined;
          const err = typeof detail?.error === "object" && detail.error !== null ? detail.error : undefined;
          throw new ExecStreamError(err ? err["message"] : sse.data, {
            type: err?.["type"],
            code: err?.["code"],
            requestID: detail?.request_id ?? requestID,
            secrets,
          });
        }
      }
      throw new ExecStreamError("The stream ended without an exit event, so the outcome is unknown.", { requestID, secrets });
    } catch (err) {
      if (this.#signal?.aborted) throw new APIUserAbortError("The stream was aborted.");
      if (err instanceof MeadowError) throw err;
      throw new APIConnectionError(err, "stream");
    } finally {
      if (!ended) this.abort();
    }
  }
}

function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseText(text: string): string {
  const value = parseJSON(text);
  if (typeof value !== "string") throw new ExecStreamError("The stream sent output that is not a JSON string.");
  return value;
}
