import { type Core, type RequestOptions, type WithRequestID, withRequestID } from "../core.js";
import { pathId } from "../ids.js";
import type { ProviderWebhookCreated, ProviderWebhookList } from "../types.js";

/**
 * `/v1/webhooks/providers`: the addresses a sandbox provider sends its own
 * events to, so Meadow learns of a change at once. Reach it as
 * `client.providerWebhooks`. Only E2B has them today. The address that
 * receives the provider's events is for the provider to call, so the SDK
 * has no method for it.
 */
export class ProviderWebhooks {
  readonly #core: Core;

  /** The client builds this group. Use `client.providerWebhooks`. */
  constructor(core: Core) {
    this.#core = core;
  }

  /** Lists the E2B webhooks of the project. */
  async listE2B(options: RequestOptions = {}): Promise<WithRequestID<ProviderWebhookList>> {
    const { data } = await this.#core.api.GET("/v1/webhooks/providers/e2b", { fetch: this.#core.fetchFor({ ...options, safe: true }) });
    return withRequestID(data!);
  }

  /** Creates an E2B webhook. Its signing secret is a readable field that does not print. Sent once on a 5xx. */
  async createE2B(options: RequestOptions = {}): Promise<WithRequestID<ProviderWebhookCreated>> {
    const { data } = await this.#core.api.POST("/v1/webhooks/providers/e2b", { fetch: this.#core.fetchFor({ ...options, safe: false }) });
    return withRequestID(data!);
  }

  /** Deletes an E2B webhook. Safe to repeat. */
  async deleteE2B(webhookId: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.DELETE("/v1/webhooks/providers/e2b/{webhook_id}", {
      params: { path: { webhook_id: pathId(webhookId, "webhookId") } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }
}
