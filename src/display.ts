/**
 * The one place that decides how SDK objects print and serialize. Every
 * `toJSON` and `util.inspect` form the SDK adds goes through `installView`,
 * and a URL that is shown goes through `displayOrigin`.
 */

/** The symbol `util.inspect` and `console.log` call. */
export const INSPECT = Symbol.for("nodejs.util.inspect.custom");

type Inspect = (value: unknown, options?: unknown) => string;

export interface ViewOptions {
  /** Also define `toJSON`, so `JSON.stringify` prints the view. Off for API objects a caller may send back. */
  json?: boolean;
}

/**
 * Makes `util.inspect` (and `console.log`) of `target` print `view()`, and
 * with `json: true` makes `JSON.stringify` print it too. Both are
 * non-enumerable, so they never become fields.
 */
export function installView(target: object, view: () => unknown, options: ViewOptions = {}): void {
  Object.defineProperty(target, INSPECT, {
    enumerable: false,
    configurable: true,
    value(_depth: number, inspectOptions: unknown, inspect?: Inspect) {
      const shown = view();
      return inspect ? inspect(shown, inspectOptions) : shown;
    },
  });
  if (options.json) {
    Object.defineProperty(target, "toJSON", { enumerable: false, configurable: true, value: view });
  }
}

/**
 * The scheme, host and port of a URL, and nothing else: no path, user name,
 * password, query or fragment, any of which can hold a credential.
 */
export function displayOrigin(url: string): string {
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? "[unreadable URL]" : origin;
  } catch {
    return "[unreadable URL]";
  }
}
