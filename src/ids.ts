/**
 * The one place that checks an id or a port and builds a path segment from
 * it. An invalid value throws before any request, and the error names the
 * parameter, never the value.
 */
import { type IdParam, invalidIdError, invalidPortError } from "./errors.js";

const ID_CHARS = /^[A-Za-z0-9._:-]+$/;

/**
 * An id or slug checked before it goes into a URL path: 1 to 256 characters
 * of letters, digits, `.`, `_`, `:` and `-`, and not `.` or `..`. The check
 * covers the whole string, a trailing newline included.
 */
export function pathId(value: unknown, param: IdParam): string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 256 ||
    value === "." ||
    value === ".." ||
    !ID_CHARS.test(value) ||
    value.includes("\n")
  ) {
    throw invalidIdError(param);
  }
  return value;
}

/** A checked id, percent-encoded once, for a path the client builds itself. */
export function pathSegment(value: unknown, param: IdParam): string {
  return encodeURIComponent(pathId(value, param));
}

/** A port checked before it goes into a URL path: an integer from 1 to 65535. */
export function pathPort(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65535) {
    throw invalidPortError();
  }
  return value;
}
