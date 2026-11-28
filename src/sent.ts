/** The shortest string a request sent that an error removes. */
export const MIN_SENT_SECRET = 8;

/** Headers whose values the SDK picks from a fixed set. */
const SKIPPED_HEADERS = new Set(["accept", "content-type"]);

/** What a request sent, as `sentValues` reads it. */
export interface SentRequest {
  url: string;
  headers: Headers;
  /** The JSON body, already parsed. Left out for a body that is not JSON, such as a file upload. */
  json?: unknown;
}

/**
 * Every string of 8 or more characters a request sent: JSON body fields at
 * any depth (provider credentials, registry passwords, env values,
 * commands), header values other than `Accept` and `Content-Type`, and query
 * values. An error built from the answer redacts each of them, because a
 * server may echo what it was sent.
 */
export function sentValues(request: SentRequest): string[] {
  const found = new Set<string>();
  const add = (value: string) => {
    if (value.length >= MIN_SENT_SECRET) found.add(value);
  };
  const walk = (node: unknown, depth: number) => {
    if (depth > 64) return;
    if (typeof node === "string") add(node);
    else if (Array.isArray(node)) for (const item of node) walk(item, depth + 1);
    else if (typeof node === "object" && node !== null) for (const item of Object.values(node)) walk(item, depth + 1);
  };
  walk(request.json, 0);
  request.headers.forEach((value, name) => {
    if (!SKIPPED_HEADERS.has(name.toLowerCase())) add(value);
  });
  try {
    new URL(request.url).searchParams.forEach((value) => add(value));
  } catch {
    // A URL that does not parse sent no query.
  }
  return [...found];
}

/** The JSON a request body holds, or `undefined` when it is not JSON. */
export function sentJSON(bytes: Uint8Array | null, contentType: string | null): unknown {
  if (bytes === null || !(contentType ?? "").toLowerCase().includes("json")) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}
