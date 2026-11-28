import { readFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { Meadow, type ClientOptions } from "../src/index.js";

export function fixture(name: string): string {
  return readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");
}

export function json(name: string): unknown {
  return JSON.parse(fixture(name));
}

export interface Seen {
  method: string;
  url: URL;
  headers: Headers;
  body: string;
}

type Reply = Response | Error | ((req: Request) => Response | Promise<Response>);

/** A fetch that answers from a script of replies and records each request. */
export function scripted(...replies: Reply[]) {
  const seen: Seen[] = [];
  const fetch = async (req: Request): Promise<Response> => {
    seen.push({ method: req.method, url: new URL(req.url), headers: req.headers, body: req.body ? await req.text() : "" });
    const next = replies.shift();
    if (next === undefined) throw new Error(`unexpected request ${req.method} ${req.url}`);
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(req) : next;
  };
  return { fetch, seen };
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  if (body === undefined) return new Response(null, { status, headers });
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { "content-type": "application/json", ...headers } });
}

export function client(fetch: ClientOptions["fetch"], options: ClientOptions = {}): Meadow {
  return new Meadow({ apiKey: "mdw_test_0000000000000000", baseURL: "https://meadow.test", fetch, ...options });
}

export function connectionRefused(): Error {
  return Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
}

export function connectionReset(): Error {
  return Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) });
}

export interface LocalServer {
  url: string;
  /** Sockets the server saw close, in order. */
  closed: number;
  stop(): Promise<void>;
}

/** A plain TCP server on 127.0.0.1 that writes what `onConnection` writes. No network leaves the machine. */
export async function rawServer(onConnection: (socket: Socket) => void): Promise<LocalServer> {
  const sockets = new Set<Socket>();
  const state = { closed: 0 };
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => {
      sockets.delete(socket);
      state.closed += 1;
    });
    socket.on("error", () => undefined);
    socket.once("data", () => onConnection(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    get closed() {
      return state.closed;
    },
    stop: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** Polls `check` every 10 ms until it is true or `ms` pass. */
export async function eventually(check: () => boolean, ms = 2000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return check();
}
