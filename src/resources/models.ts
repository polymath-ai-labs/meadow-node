import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathModel } from "../ids.js";
import type { GeminiModel, GeminiModelList, GeminiModelListParams, Model, ModelList } from "../types.js";

/**
 * Meadow's model catalog, and the base URLs to point the official OpenAI,
 * Anthropic and Google SDKs at Meadow. Reach it as `client.models`. Model
 * calls themselves go through those SDKs, not this one.
 *
 * @example
 * ```ts
 * import OpenAI from "openai";
 *
 * const openai = new OpenAI({ baseURL: client.models.openAIBaseURL(), apiKey: process.env["MEADOW_API_KEY"] });
 * const { data } = await client.models.list();
 * console.log(data.map((m) => m.id));
 * ```
 */
export class Models {
  readonly #core: Core;

  /** The client builds this group. Use `client.models`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /**
   * Lists every model the key can reach now, sorted by id, with the
   * providers that serve each one and the formats each provider takes. Not
   * paged. Safe to repeat.
   *
   * While the `provider-model-lists` feature is on, the list also holds the
   * models each stored provider key lists, and `warnings` names a key whose
   * list could not be read. The feature may be off for the account.
   */
  async list(options: RequestOptions = {}): Promise<WithRequestID<ModelList>> {
    const { data } = await this.#core.api.GET("/v1/models", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /**
   * Reads one model of `list`. An id may hold `/`, which is sent escaped.
   * The `model-catalog-v2` feature may be off for the account: the call then
   * throws `NotFoundError`. Safe to repeat.
   *
   * @throws {NotFoundError} When the key cannot reach the model, or the feature is off.
   */
  async get(model: string, options: RequestOptions = {}): Promise<WithRequestID<Model>> {
    const { data } = await this.#core.api.GET("/v1/models/{model}", {
      params: { path: { model: pathModel(model) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * One page of the models in the Gemini API format (`models/{id}`), as a
   * Google GenAI SDK reads them. Send `nextPageToken` back as `pageToken`.
   * The `model-catalog-v2` feature may be off for the account: the call then
   * throws `NotFoundError`. Safe to repeat.
   */
  async listGemini(params: GeminiModelListParams = {}, options: RequestOptions = {}): Promise<WithRequestID<GeminiModelList>> {
    const { data } = await this.#core.api.GET("/v1beta/models", {
      params: { query: params },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Reads one model in the Gemini API format. Pass the id with or without
   * `models/`. The `model-catalog-v2` feature may be off for the account.
   * Safe to repeat.
   */
  async getGemini(model: string, options: RequestOptions = {}): Promise<WithRequestID<GeminiModel>> {
    const id = model.startsWith("models/") ? model.slice("models/".length) : model;
    const { data } = await this.#core.api.GET("/v1beta/models/{model}", {
      params: { path: { model: pathModel(id) } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * The base URL for the OpenAI SDK (Chat Completions, Responses,
   * embeddings): the client's base URL plus `/v1`. Use a Meadow key as the
   * API key.
   *
   * @example
   * ```ts
   * const openai = new OpenAI({ baseURL: client.models.openAIBaseURL(), apiKey: process.env["MEADOW_API_KEY"] });
   * ```
   */
  openAIBaseURL(): string {
    return `${this.#core.baseURL}/v1`;
  }

  /**
   * The base URL for the Anthropic SDK (Messages): the client's base URL, to
   * which the SDK adds `/v1/messages`. Use a Meadow key as the API key.
   *
   * @example
   * ```ts
   * const anthropic = new Anthropic({ baseURL: client.models.anthropicBaseURL(), apiKey: process.env["MEADOW_API_KEY"] });
   * ```
   */
  anthropicBaseURL(): string {
    return this.#core.baseURL;
  }

  /**
   * The base URL for a Google GenAI SDK (Gemini `generateContent`): the
   * client's base URL, to which the SDK adds `/v1beta/models/...`. Use a
   * Meadow key as the API key. The Gemini paths have no `/api` form, so use
   * a base URL without `/api` here.
   *
   * @example
   * ```ts
   * const google = new GoogleGenAI({ apiKey: process.env["MEADOW_API_KEY"], httpOptions: { baseUrl: client.models.googleBaseURL() } });
   * ```
   */
  googleBaseURL(): string {
    return this.#core.baseURL;
  }
}
