import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APITimeoutError, Meadow, MeadowError } from "../src/index.js";
import { client, reply, scripted } from "./helpers.js";

// A timer takes at most 2147483647 ms. Node.js runs a longer, infinite or NaN
// delay after 1 ms, so such a timeout used to end every call at once.
const MAX_TIMER_MS = 2_147_483_647;
const BAD: [string, unknown][] = [
  ["0", 0],
  ["a negative number", -1],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["one past the timer maximum", MAX_TIMER_MS + 1],
  ["thirty days", 30 * 86_400_000],
  ["a string", "5000"],
];

function invalidTimeout(e: unknown): boolean {
  return e instanceof MeadowError && !(e instanceof APITimeoutError) && /timeout|interval/.test(e.message) && /2147483647/.test(e.message);
}

describe("an invalid timeout", () => {
  for (const [what, value] of BAD) {
    it(`on the client, ${what}, throws when the client is built`, () => {
      assert.throws(() => new Meadow({ apiKey: "mdw_test_0000000000000000", timeout: value as number }), invalidTimeout);
    });

    it(`on a call, ${what}, rejects before a request`, async () => {
      const { fetch, seen } = scripted(reply(200, {}));
      await assert.rejects(client(fetch).usage.getPricing({ timeout: value as number }), invalidTimeout);
      assert.equal(seen.length, 0);
    });
  }

  it("taken from a server wait rejects before a request", async () => {
    const { fetch, seen } = scripted(reply(200, {}));
    await assert.rejects(client(fetch).sandboxes.exec("sbx_0000000000000000000000a1", "true", { timeout_seconds: 3_000_000 }), invalidTimeout);
    assert.equal(seen.length, 0);
  });

  it("or interval of waitRunning rejects before a poll", async () => {
    const { fetch, seen } = scripted(reply(200, {}));
    for (const options of [{ timeout: Number.NaN }, { interval: 0 }, { interval: Number.POSITIVE_INFINITY }]) {
      await assert.rejects(client(fetch).sandboxes.waitRunning("sbx_0000000000000000000000a1", options), invalidTimeout);
    }
    assert.equal(seen.length, 0);
  });
});

describe("a valid timeout", () => {
  it("of 1 ms and of the timer maximum is accepted", async () => {
    for (const timeout of [1, MAX_TIMER_MS]) {
      const { fetch } = scripted(reply(200, { object: "pricing" }));
      const meadow = new Meadow({ apiKey: "mdw_test_0000000000000000", baseURL: "https://meadow.test", fetch, timeout });
      assert.equal(meadow.timeout, timeout);
    }
    const { fetch } = scripted(reply(200, { object: "pricing" }));
    const pricing = await client(fetch).usage.getPricing({ timeout: MAX_TIMER_MS });
    assert.equal((pricing as { object?: string }).object, "pricing");
  });
});
