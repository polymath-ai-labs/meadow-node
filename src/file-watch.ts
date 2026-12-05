/** The changes to a sandbox directory, read from the server-sent events of `files.watch`. */
import { APIConnectionError, APIUserAbortError, FileWatchError, MeadowError } from "./errors.js";
import { protect } from "./protect.js";
import { readEvents } from "./streaming.js";
import type { FileEntry, FileWatchEvent } from "./types.js";

const CHANGE_EVENTS: ReadonlySet<string> = new Set(["created", "modified", "deleted"]);

/**
 * The changes to one sandbox directory. Iterate it with `for await`: it
 * yields `ready`, then a `created`, `modified` or `deleted` event per changed
 * entry, then one `end` event with its `reason` (`idle_timeout`,
 * `max_duration` or `sandbox_stopped`). A stream that ends with an `error`
 * event, or without `end`, throws `FileWatchError`. Leaving the loop early,
 * calling `abort()` or aborting your signal closes the connection.
 *
 * A watch can be iterated once.
 *
 * @example
 * ```ts
 * const watch = await sandbox.files.watch("/work");
 * for await (const event of watch) {
 *   if (event.event === "created") console.log("new file", event.entry.path);
 * }
 * ```
 */
export class FileWatch implements AsyncIterable<FileWatchEvent> {
  readonly #response: Response;
  readonly #controller: AbortController;
  readonly #signal: AbortSignal;
  readonly #secrets: readonly string[];

  /** `files.watch` builds watches; code that uses the SDK only reads them. */
  constructor(response: Response, controller: AbortController, secrets: readonly string[], signal: AbortSignal) {
    this.#response = response;
    this.#controller = controller;
    this.#secrets = secrets;
    this.#signal = signal;
  }

  /** The HTTP response, for its headers. */
  get response(): Response {
    return this.#response;
  }

  /** Meadow's id for the request, from the `x-request-id` header, or `null`. */
  get _request_id(): string | null {
    return this.#response.headers.get("x-request-id") ?? null;
  }

  /** Stops reading and closes the connection, which ends the watch. */
  abort(): void {
    this.#controller.abort();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<FileWatchEvent> {
    const secrets = this.#secrets;
    const requestID = this._request_id ?? undefined;
    let ended = false;
    try {
      if (this.#response.body === null) throw new FileWatchError("The stream has no body.", { requestID, secrets });
      for await (const sse of readEvents(this.#response.body)) {
        const data = parseJSON(sse.data);
        const fields = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
        if (sse.event === "ready") {
          yield { event: "ready", path: String(fields["path"] ?? ""), entries: Number(fields["entries"] ?? 0) };
        } else if (CHANGE_EVENTS.has(sse.event)) {
          yield { event: sse.event as "created" | "modified" | "deleted", entry: protect(fields) as unknown as FileEntry };
        } else if (sse.event === "end") {
          ended = true;
          yield { event: "end", reason: String(fields["reason"] ?? "") };
          return;
        } else if (sse.event === "error") {
          const err = typeof fields["error"] === "object" && fields["error"] !== null ? (fields["error"] as Record<string, unknown>) : undefined;
          throw new FileWatchError(err ? err["message"] : sse.data, {
            type: err?.["type"],
            code: err?.["code"],
            requestID: fields["request_id"] ?? requestID,
            secrets,
          });
        }
      }
      throw new FileWatchError("The watch ended without an end event.", { requestID, secrets });
    } catch (err) {
      if (this.#signal.aborted) throw new APIUserAbortError("The stream was aborted.");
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
