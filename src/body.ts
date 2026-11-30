/**
 * The one place that reads a body. Every response body, success, error,
 * stream or download, and the request body the client copies, is read
 * here: with a size limit, and with read failures turned into SDK errors
 * that keep the raw failure behind `rawCause()`.
 */
import {
  APIConnectionError,
  APITimeoutError,
  APIUserAbortError,
  type ConnectionPhase,
  InvalidResponseError,
  MeadowError,
  RequestBodyError,
  ResponseTooLargeError,
} from "./errors.js";

/** The most of an error body the client reads: 1 MiB. */
export const MAX_ERROR_BODY_BYTES = 1 << 20;

function concat(chunks: Uint8Array[], size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The whole body, read with a limit counted on the bytes as they arrive
 * (after decompression). Over the limit the body is cancelled and
 * `ResponseTooLargeError` is thrown. A `content-length` over the limit fails
 * before reading. A read failure throws the raw error for the caller to
 * translate, because only the caller knows whether a deadline passed. The
 * cancel is not awaited, so a cancel that fails or never settles cannot
 * replace or hold back the error.
 */
export async function readAll(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(response.headers.get("content-length"));
  if (response.body === null) return new Uint8Array(0);
  if (Number.isFinite(declared) && declared > limit && !response.headers.has("content-encoding")) {
    response.body.cancel().catch(() => undefined);
    throw new ResponseTooLargeError(limit);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      reader.cancel().catch(() => undefined);
      throw new ResponseTooLargeError(limit);
    }
    chunks.push(value);
  }
  return concat(chunks, size);
}

/**
 * An error body as text: at most 1 MiB, the rest cancelled. A cut read gives
 * what arrived and never throws. `onCut` runs when the body is longer than
 * 1 MiB, so the caller can abort the request: cancelling the reader alone
 * does not close the connection on every Node.js version.
 */
export async function readErrorText(response: Response, onCut?: () => void): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const room = MAX_ERROR_BODY_BYTES - size;
      chunks.push(value.byteLength > room ? value.subarray(0, room) : value);
      size += Math.min(value.byteLength, room);
      if (size >= MAX_ERROR_BODY_BYTES) {
        onCut?.();
        reader.cancel().catch(() => undefined);
        break;
      }
    }
  } catch {
    // A body cut mid-read still gives what arrived.
  }
  return new TextDecoder().decode(concat(chunks, size));
}

/** The bytes of a response the client has already read into memory. */
export async function bufferedBytes(response: Response): Promise<Uint8Array> {
  return new Uint8Array(await response.arrayBuffer());
}

/** The JSON of a response already in memory. A body that is not JSON throws `InvalidResponseError`, which never quotes it. */
export async function bufferedJSON(response: Response): Promise<unknown> {
  const text = new TextDecoder().decode(await response.arrayBuffer());
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new InvalidResponseError(err);
  }
}

/** The limits a request body is read under: the call's deadline and the caller's signal. */
export interface RequestBodyBound {
  /** `Date.now()` value at which the call times out. */
  deadline: number;
  signal?: AbortSignal | undefined;
}

/**
 * The body of a request the client copies so it can send it again, read
 * under the call's deadline. Past the deadline it throws
 * `APITimeoutError`, after the caller aborts `APIUserAbortError`,
 * and on a read failure `RequestBodyError` (raw failure behind
 * `rawCause()`). On any of these the body is cancelled without waiting, so a
 * cancel that fails cannot replace the error.
 */
export async function requestBytes(request: Request, bound: RequestBodyBound): Promise<Uint8Array<ArrayBuffer> | null> {
  if (request.body === null) return null;
  if (bound.signal?.aborted) throw new APIUserAbortError();
  if (bound.deadline - Date.now() <= 0) throw new APITimeoutError();
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new APITimeoutError()), Math.max(0, bound.deadline - Date.now()));
    onAbort = () => reject(new APIUserAbortError());
    bound.signal?.addEventListener("abort", onAbort, { once: true });
  });
  stopped.catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await Promise.race([reader.read(), stopped]);
      } catch (err) {
        reader.cancel().catch(() => undefined);
        if (err instanceof MeadowError) throw err;
        throw new RequestBodyError(err);
      }
      if (chunk.done) break;
      chunks.push(chunk.value);
      size += chunk.value.byteLength;
    }
    return concat(chunks, size);
  } finally {
    clearTimeout(timer);
    if (onAbort) bound.signal?.removeEventListener("abort", onAbort);
  }
}

export interface GuardOptions {
  /** The most bytes to pass through. Past it the stream errors with `ResponseTooLargeError`. */
  limit: number;
  /** Called once, when the body ends, errors or is cancelled. */
  onEnd?: () => void;
  /** Called before `onEnd` when the reader cancels the stream or the body passes `limit`: it aborts the request. */
  onCancel?: () => void;
  /** The caller's signal: a failure after it aborted is `APIUserAbortError`. */
  signal?: AbortSignal | undefined;
  /** What the body is, for the fixed message of the `APIConnectionError` a read failure becomes. */
  phase: ConnectionPhase;
}

/**
 * A body that streams without buffering. It passes chunks through up to
 * `limit` bytes, turns a read failure into `APIConnectionError` (raw failure
 * behind `rawCause()`), or `APIUserAbortError` after the caller aborted, and
 * calls `onEnd` once on every way the stream can stop.
 */
export function guardStream(body: ReadableStream<Uint8Array>, options: GuardOptions): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let size = 0;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    options.onEnd?.();
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        end();
        controller.error(options.signal?.aborted ? new APIUserAbortError() : new APIConnectionError(err, options.phase));
        return;
      }
      if (chunk.done) {
        end();
        controller.close();
        return;
      }
      size += chunk.value.byteLength;
      if (size > options.limit) {
        // Cancelling the reader does not close the connection on every
        // Node.js version, so the request is aborted too.
        options.onCancel?.();
        end();
        controller.error(new ResponseTooLargeError(options.limit));
        reader.cancel().catch(() => undefined);
        return;
      }
      controller.enqueue(chunk.value);
    },
    async cancel(reason) {
      options.onCancel?.();
      end();
      await reader.cancel(reason).catch(() => undefined);
    },
  });
}

/**
 * The body as decoded text chunks, for the event stream reader. Stopping
 * early cancels the body. A read failure that is not already an SDK error
 * becomes `APIConnectionError`. After a read failure the cancel is not
 * awaited, so it cannot replace or hold back that error.
 */
export async function* textChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let finished = false;
  let failed = false;
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        failed = true;
        if (err instanceof MeadowError) throw err;
        throw new APIConnectionError(err, "stream");
      }
      if (chunk.done) {
        finished = true;
        const tail = decoder.decode();
        if (tail !== "") yield tail;
        return;
      }
      yield decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    if (finished) reader.releaseLock();
    else if (failed) reader.cancel().catch(() => undefined);
    else await reader.cancel().catch(() => undefined);
  }
}
