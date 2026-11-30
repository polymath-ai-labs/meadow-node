/**
 * Cursor pagination. A `list` method returns a `PagePromise`: await it for
 * the first page, or iterate it with `for await` for every item.
 */
import { requestIDOf } from "./core.js";
import { noNextPageError } from "./errors.js";

/** The list envelope Meadow returns: `object`, `data`, `has_more` and `next_cursor`. */
export interface ListEnvelope<T> {
  /** Always `"list"`. */
  object?: "list";
  /** The items of this page. */
  data?: T[];
  /** True when more items follow this page. */
  has_more?: boolean;
  /** The cursor of the next page, or `null` on the last page. */
  next_cursor?: string | null;
  /** Meadow's id for the request that returned this page. */
  _request_id?: string | null;
}

/**
 * One page of a list. Iterate it with `for await` to get every item from this
 * page on: the next page is fetched when this one runs out.
 *
 * @example
 * ```ts
 * let page = await client.images.list({ limit: 20 });
 * for (;;) {
 *   for (const image of page.data) console.log(image.id);
 *   if (!page.hasNextPage()) break;
 *   page = await page.getNextPage();
 * }
 * ```
 */
export class CursorPage<T> implements AsyncIterable<T> {
  /** The items of this page. */
  readonly data: T[];
  /** True when more items follow this page. */
  readonly has_more: boolean;
  /** The cursor of the next page, or `null` on the last page. */
  readonly next_cursor: string | null;
  /** Meadow's id for the request that returned this page, or `null`. Not enumerable. */
  declare readonly _request_id: string | null;
  readonly #fetchPage: (cursor: string) => Promise<CursorPage<T>>;

  /**
   * The list methods build pages; code that uses the SDK only reads them.
   *
   * @param body - The list envelope of this page.
   * @param fetchPage - Fetches the page at a cursor, with the same filters.
   */
  constructor(body: ListEnvelope<T>, fetchPage: (cursor: string) => Promise<CursorPage<T>>) {
    this.data = body.data ?? [];
    this.has_more = body.has_more ?? false;
    this.next_cursor = body.next_cursor ?? null;
    Object.defineProperty(this, "_request_id", { value: requestIDOf(body), enumerable: false, writable: false, configurable: true });
    this.#fetchPage = fetchPage;
  }

  /** True when the server says more items follow and sent the cursor to fetch them. */
  hasNextPage(): boolean {
    return this.has_more && this.next_cursor !== null;
  }

  /**
   * Fetches the next page with the same filters.
   *
   * @throws {MeadowError} When this is the last page. Check `hasNextPage()` first.
   */
  async getNextPage(): Promise<CursorPage<T>> {
    if (!this.hasNextPage() || this.next_cursor === null) {
      throw noNextPageError();
    }
    return this.#fetchPage(this.next_cursor);
  }

  /** Yields this page, then each next page, fetching each one when the loop reaches it. */
  async *iterPages(): AsyncGenerator<CursorPage<T>> {
    yield this;
    let next = this.hasNextPage() ? await this.getNextPage() : undefined;
    while (next !== undefined) {
      yield next;
      next = next.hasNextPage() ? await next.getNextPage() : undefined;
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for await (const page of this.iterPages()) {
      yield* page.data;
    }
  }
}

/**
 * What a `list` method returns. Nothing is sent until it is awaited or
 * iterated. Await it for the first `CursorPage`, or iterate it with
 * `for await` for every item across pages.
 *
 * @example
 * ```ts
 * for await (const sandbox of client.sandboxes.list({ status: "running" })) {
 *   console.log(sandbox.id);
 * }
 * const firstPage = await client.sandboxes.list({ limit: 10 });
 * ```
 */
export class PagePromise<T> implements PromiseLike<CursorPage<T>>, AsyncIterable<T> {
  readonly #load: () => Promise<CursorPage<T>>;
  #page: Promise<CursorPage<T>> | undefined;

  /** @param load - Fetches the first page. It runs once, on the first await or iteration. */
  constructor(load: () => Promise<CursorPage<T>>) {
    this.#load = load;
  }

  #first(): Promise<CursorPage<T>> {
    this.#page ??= this.#load();
    return this.#page;
  }

  then<A = CursorPage<T>, B = never>(
    onfulfilled?: ((value: CursorPage<T>) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return this.#first().then(onfulfilled, onrejected);
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    yield* await this.#first();
  }
}

/**
 * A `PagePromise` over a list with a cursor. `fetchEnvelope(cursor)` sends
 * one list call; the first page uses `firstCursor`, each next page the
 * `next_cursor` of the page before.
 */
export function cursorList<T>(
  firstCursor: string | undefined,
  fetchEnvelope: (cursor: string | undefined) => Promise<ListEnvelope<T>>,
): PagePromise<T> {
  const fetchPage = async (cursor?: string): Promise<CursorPage<T>> => new CursorPage(await fetchEnvelope(cursor), fetchPage);
  return new PagePromise(() => fetchPage(firstCursor));
}

/** A `PagePromise` over a list the API returns in one page, with `has_more: false`. */
export function onePageList<T>(fetchEnvelope: () => Promise<ListEnvelope<T>>): PagePromise<T> {
  return cursorList<T>(undefined, () => fetchEnvelope());
}

/** The list filters with `cursor` set to the page's cursor, or left as the caller gave it on the first page. */
export function withCursor<P extends object>(params: P, cursor: string | undefined): P {
  return { ...params, ...(cursor !== undefined && { cursor }) };
}
