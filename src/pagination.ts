import { requestIDOf } from "./core.js";
import { noNextPageError } from "./errors.js";

/** The list envelope Meadow returns: `object`, `data`, `has_more` and `next_cursor`. */
export interface ListEnvelope<T> {
  object?: "list";
  data?: T[];
  has_more?: boolean;
  next_cursor?: string | null;
  _request_id?: string | null;
}

/**
 * One page of a list. Iterate it with `for await` to get every item across
 * pages: the next page is fetched when this one runs out.
 */
export class CursorPage<T> implements AsyncIterable<T> {
  readonly data: T[];
  readonly has_more: boolean;
  readonly next_cursor: string | null;
  /** Meadow's id for the request that returned this page, or `null`. Not enumerable. */
  declare readonly _request_id: string | null;
  readonly #fetchPage: (cursor: string) => Promise<CursorPage<T>>;

  constructor(body: ListEnvelope<T>, fetchPage: (cursor: string) => Promise<CursorPage<T>>) {
    this.data = body.data ?? [];
    this.has_more = body.has_more ?? false;
    this.next_cursor = body.next_cursor ?? null;
    Object.defineProperty(this, "_request_id", { value: requestIDOf(body), enumerable: false, writable: false, configurable: true });
    this.#fetchPage = fetchPage;
  }

  hasNextPage(): boolean {
    return this.has_more && this.next_cursor !== null;
  }

  async getNextPage(): Promise<CursorPage<T>> {
    if (!this.hasNextPage() || this.next_cursor === null) {
      throw noNextPageError();
    }
    return this.#fetchPage(this.next_cursor);
  }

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

/** What a `list` call returns: await it for the first page, or iterate it with `for await` for every item. */
export class PagePromise<T> implements PromiseLike<CursorPage<T>>, AsyncIterable<T> {
  readonly #load: () => Promise<CursorPage<T>>;
  #page: Promise<CursorPage<T>> | undefined;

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
