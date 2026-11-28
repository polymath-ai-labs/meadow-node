import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CursorPage } from "../src/index.js";
import { client, json, reply, scripted } from "./helpers.js";

const sandbox = json("sandbox-running.json") as Record<string, unknown>;

function page(ids: string[], next: string | null) {
  return reply(200, { object: "list", data: ids.map((id) => ({ ...sandbox, id })), has_more: next !== null, next_cursor: next });
}

describe("pagination", () => {
  it("iterates every item across pages", async () => {
    const { fetch, seen } = scripted(page(["sbx_0000000000000000000000a1", "sbx_0000000000000000000000a2"], "cursor_0000000000000001"), page(["sbx_0000000000000000000000a3"], null));
    const ids: string[] = [];
    for await (const s of client(fetch).sandboxes.list({ limit: 2, status: "running" })) ids.push(s.id);
    assert.deepEqual(ids, ["sbx_0000000000000000000000a1", "sbx_0000000000000000000000a2", "sbx_0000000000000000000000a3"]);
    assert.equal(seen[0]!.url.searchParams.get("limit"), "2");
    assert.equal(seen[0]!.url.searchParams.get("status"), "running");
    assert.equal(seen[0]!.url.searchParams.get("cursor"), null);
    assert.equal(seen[1]!.url.searchParams.get("cursor"), "cursor_0000000000000001");
    assert.equal(seen[1]!.url.searchParams.get("limit"), "2");
  });

  it("exposes one page when awaited", async () => {
    const { fetch, seen } = scripted(page(["sbx_0000000000000000000000a1"], "cursor_0000000000000001"), page(["sbx_0000000000000000000000a2"], null));
    const first = await client(fetch).sandboxes.list();
    assert.ok(first instanceof CursorPage);
    assert.equal(first.data.length, 1);
    assert.equal(first.has_more, true);
    assert.equal(first.next_cursor, "cursor_0000000000000001");
    assert.ok(first.hasNextPage());
    const second = await first.getNextPage();
    assert.equal(second.hasNextPage(), false);
    assert.equal(seen.length, 2);
  });

  it("sends nothing until the list is used", async () => {
    const { fetch, seen } = scripted();
    client(fetch).keys.list();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(seen.length, 0);
  });

  it("lists that are one page say has_more false", async () => {
    const { fetch } = scripted(reply(200, { object: "list", data: [{ id: "prj_0000000000000000000000p1", name: "default", created_at: "2026-01-01T00:00:00Z" }], has_more: false }));
    const all = [];
    for await (const p of client(fetch).projects.list()) all.push(p.id);
    assert.deepEqual(all, ["prj_0000000000000000000000p1"]);
  });
});
