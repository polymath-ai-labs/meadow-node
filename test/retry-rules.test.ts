import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { backoff, parseRetryAfter, retriesStatus } from "../src/retry.js";

describe("retry rules", () => {
  it("parses retry-after in seconds and as a date", () => {
    assert.equal(parseRetryAfter("2"), 2000);
    assert.equal(parseRetryAfter("0.5"), 500);
    assert.equal(parseRetryAfter(null), undefined);
    assert.equal(parseRetryAfter("soon"), undefined);
    const now = Date.parse("2026-01-01T00:00:00Z");
    assert.equal(parseRetryAfter("Thu, 01 Jan 2026 00:00:03 GMT", now), 3000);
  });

  it("backs off from 0.5 seconds, doubling, at most 60, in the upper half", () => {
    assert.equal(backoff(0, () => 0), 250);
    assert.equal(backoff(0, () => 1), 500);
    assert.equal(backoff(1, () => 0), 500);
    assert.equal(backoff(20, () => 1), 60_000);
    assert.equal(backoff(20, () => 0), 30_000);
  });

  it("decides by status, safety and the server's send-again signal", () => {
    assert.equal(retriesStatus(429, false, undefined, null), true);
    assert.equal(retriesStatus(409, true, undefined, null), false);
    assert.equal(retriesStatus(500, true, undefined, null), true);
    assert.equal(retriesStatus(500, false, undefined, null), false);
    assert.equal(retriesStatus(503, false, "database_unavailable", "TRUE"), true);
    assert.equal(retriesStatus(503, false, "database_unavailable", "false"), false);
    assert.equal(retriesStatus(503, false, "unavailable", "true"), false);
  });
});
