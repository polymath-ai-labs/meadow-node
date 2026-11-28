import { textChunks } from "./body.js";
import { ExecStreamError } from "./errors.js";

/** One server-sent event. */
export interface ServerSentEvent {
  event: string;
  data: string;
}

/** The longest line a stream may send: 1 MiB. */
export const MAX_LINE_CHARS = 1 << 20;
/** The largest event a stream may send: 4 MiB of data. */
export const MAX_EVENT_CHARS = 4 << 20;

/**
 * Reads server-sent events from a response body (the WHATWG event stream
 * format). A line over 1 MiB or an event over 4 MiB throws
 * `ExecStreamError`. When the reader stops early (a break, a return, a
 * thrown error) the body is cancelled, which closes the connection.
 */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerSentEvent> {
  let buffer = "";
  let event = "";
  let data: string[] = [];
  let size = 0;

  function* drain(done: boolean): Generator<ServerSentEvent> {
    for (;;) {
      const end = lineEnd(buffer, done);
      if (end < 0) break;
      if (end > MAX_LINE_CHARS) throw new ExecStreamError("The stream sent a line longer than 1 MiB.");
      const line = buffer.slice(0, end);
      const skip = buffer[end] === "\r" && buffer[end + 1] === "\n" ? 2 : 1;
      buffer = buffer.slice(end + skip);
      if (line === "") {
        if (data.length > 0) yield { event: event || "message", data: data.join("\n") };
        event = "";
        data = [];
        size = 0;
        continue;
      }
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") event = value;
      else if (field === "data") {
        size += value.length + 1;
        if (size > MAX_EVENT_CHARS) throw new ExecStreamError("The stream sent an event larger than 4 MiB.");
        data.push(value);
      }
    }
    if (buffer.length > MAX_LINE_CHARS) throw new ExecStreamError("The stream sent a line longer than 1 MiB.");
  }

  for await (const text of textChunks(body)) {
    buffer += text;
    yield* drain(false);
  }
  yield* drain(true);
}

function lineEnd(buffer: string, done: boolean): number {
  const n = buffer.indexOf("\n");
  const r = buffer.indexOf("\r");
  if (r >= 0 && (n < 0 || r < n)) {
    if (r === buffer.length - 1 && !done) return -1;
    return r;
  }
  return n;
}
