# Meadow Node.js SDK

The Node.js SDK for the [Meadow API](https://docs.usemeadow.ai): sandboxes and their files and ports, snapshots, volumes, networks, sandbox providers, images, projects, keys, provider keys, secrets, agent sign-ins, the model catalog, usage, budgets, the audit log, and the people and invites of an account. It covers every operation of the API outside the model calls (see [API reference](#api-reference) for the few it leaves out). It is written in TypeScript and works from ES modules and CommonJS.

Model calls do not need this SDK. Meadow speaks the OpenAI, Anthropic and Gemini formats, so keep the official `openai`, `@anthropic-ai/sdk` and `@google/genai` packages and set their base URL to Meadow. `client.models` gives the base URL for each (see [Models](#models)). See [Use your existing tools](https://docs.usemeadow.ai/call-models/use-your-existing-tools).

Documentation: https://docs.usemeadow.ai. API reference: https://docs.usemeadow.ai/reference/api-reference.

## Install

```bash
npm install meadow-node@0.2.0
```

Needs Node.js 22 or newer. See [Supported versions](#supported-versions). To try changes on `main` before they are released, install from GitHub; npm builds the package on install, which takes a minute:

```bash
npm install github:polymath-ai-labs/meadow-node
```

## Quickstart

Set your key. The project needs a sandbox provider key stored first: see [Provider keys](https://docs.usemeadow.ai/set-up-your-account/provider-keys).

```bash
export MEADOW_API_KEY="mdw_..."
```

Save this as `quickstart.mts` in the project where you installed `meadow-node`:

```ts
import Meadow from "meadow-node";

const client = new Meadow(); // reads MEADOW_API_KEY

await using sandbox = await client.sandboxes.create({ name: "my-first-sandbox", image: "python:3.12-slim", wait: true });
const result = await sandbox.exec("python --version && echo hello from the sandbox");
console.log(result.exit_code, result.stdout);

await sandbox.files.write("/tmp/hello.txt", "hello from my machine\n");
console.log(await sandbox.files.readText("/tmp/hello.txt"));
// `await using` deletes the sandbox when this module ends.
```

Run it:

```bash
node quickstart.mts                                # Node.js 24 or newer
npx --yes tsx@4.23.15 quickstart.mts               # Node.js 22
```

It prints `0`, the Python version and `hello from the sandbox`, then `hello from my machine`, then deletes the sandbox. When the sandbox fails to start, `create` throws `SandboxFailedError`, whose `code`, `requestID` and `attempts` say why (see [Errors](#errors)). Node.js 24 runs TypeScript files and `await using` itself; early 24 releases print an "experimental" warning for type stripping, which you can ignore. Node.js 22 needs a TypeScript runner such as `tsx`. Without `await using` (plain JavaScript on Node.js 22), call `await sandbox.delete()` in a `finally` block.

From CommonJS:

```js
const { Meadow } = require("meadow-node");

const client = new Meadow();
```

`examples/quickstart.ts` is a longer version that sets the sandbox size and checks its status.

## Authentication

The client sends one credential as `Authorization: Bearer`, and never prints it.

- An API key, from `MEADOW_API_KEY` or the `apiKey` option. See [Authentication](https://docs.usemeadow.ai/set-up-your-account/authentication).
- A signed-in person's session token, from the `sessionToken` option. No environment variable sets it. With it set, `MEADOW_API_KEY` is not read.

The client takes one of the two, not both, and throws `MeadowError` when it has neither.

The `members`, `invites` (except `getLink`) and `me` calls act for a signed-in person, so they need a session token. An API key gets 403 `scope_missing` there.

```ts
import Meadow from "meadow-node";

const people = new Meadow({ sessionToken });
const me = await people.me.get();
console.log(me);
```

A client with a session token sends no `Idempotency-Key` of its own, because the API refuses the header on a session. A server answers a session token only when its sign-in is turned on.

`usage.getPricing`, `invites.getLink` and `accessRequests.create` need no credential, and the client sends no `Authorization` header on them. The client still needs a key or a session token to start.

## Configuration

```ts
import Meadow from "meadow-node";

const client = new Meadow({
  apiKey: process.env["MEADOW_API_KEY"], // the default; or sessionToken, not both
  baseURL: "https://api.usemeadow.ai", // the default, or MEADOW_BASE_URL
  timeout: 60_000, // milliseconds per call in total, retries, waits and body reads included, the default
  maxRetries: 2, // retries after the first send, the default
  maxResponseBytes: 32 * 1024 * 1024, // the largest JSON response, after decompression, the default
  maxDownloadBytes: 2 * 1024 * 1024 * 1024, // the largest file downloadFile reads, the default
  defaultHeaders: { "X-Team": "data" }, // sent on every call
});
```

Every method also takes `RequestOptions` last: `timeout`, `maxRetries`, `idempotencyKey`, `signal` and `headers`. Each replaces the client's setting for that call.

```ts
const sandboxes = await client.sandboxes.list({ limit: 10 }, { timeout: 5_000, maxRetries: 0 });
console.log(sandboxes.data.length);
```

A call's `headers` replace `defaultHeaders`, which replace the SDK's own `User-Agent` and `Accept`. Neither may set `Authorization`: the client throws `MeadowError` before it sends anything when one of them tries. `idempotencyKey` wins over an `Idempotency-Key` header.

The base URL, from the option or `MEADOW_BASE_URL`, must use `https`. Plain `http` is allowed only for `localhost`, `127.0.0.0/8` and `::1`, or with `allowInsecureHttp: true`. It may have a path, and no user name, password, query or fragment. A rejected base URL is never repeated in the error, which names only the rule. A custom HTTPS base URL receives your key: set it only to a host you trust.

A proxy or other dispatcher you install with undici's `setGlobalDispatcher`, such as `ProxyAgent` or `EnvHttpProxyAgent`, carries every call. The client only sets each request's header and body time limits on it, from the call's `timeout`. You can also pass `fetch` to send requests through your own `fetch`. A `fetch` you pass keeps its own time limits: Node.js's stops waiting for headers after 300 seconds.

## Sandboxes

`client.sandboxes.create` returns a `Sandbox`: the API object's fields plus `files` (see [Files](#files)), `exec`, `execBackground`, `execStream`, `getPort`, `publishPort`, `unpublishPort`, `pause`, `resume`, `snapshot`, `getDesktopScreen`, `getDesktopStream`, `sendDesktopInput`, `refresh`, `waitRunning` and `delete`. `uploadFile`, `downloadFile` and `downloadFileStream` still work: they are the same as `files.write`, `files.read` and `files.readStream`. See [Sandboxes](https://docs.usemeadow.ai/run-sandboxes/sandboxes) and [Running commands](https://docs.usemeadow.ai/run-sandboxes/running-commands).

- A string command runs through `sh -c`. An array runs as given: `sandbox.exec(["python", "/work/run.py"], { cwd: "/work" })`.
- `exec` waits for the command to exit and gives it `timeout_seconds` (default 600) plus 30 seconds. A non-zero exit code is not an error, unless you pass `check: true`: then a non-zero exit or a timeout throws `ExecError`, with `exitCode`, `timedOut`, `stdout` and `stderr`. Its message names only the exit code.
- `execBackground` returns at once with an exec id. Read the output with `client.sandboxes.getExec(sandbox.id, exec.id, { stdout_offset, stderr_offset, wait_seconds })`.
- `create` without `wait: true` returns the sandbox in `creating`. `sandbox.waitRunning()` polls until it runs. A status the SDK does not know is polled like `creating`, since the API can add statuses.
- `create` with no `image`, `image_id` or `snapshot_id` starts each provider's default image (`daytonaio/sandbox:0.11.0` on Daytona, `python:3.12-slim` on Modal). The sandbox's `image` says which one it got.
- `create` throws `SandboxFailedError` when the sandbox in the answer is `failed`, and `waitRunning` when it becomes `failed`.
- `create` takes the routing filters `capabilities` (such as `["pause"]`, `["desktop"]` or `["docker"]`), `isolation` (`container`, `gvisor` or `vm`), `os`, a top-level `gpu` (`"H100"` or `{ type, count }`), and `provider` with `order`, `only`, `ignore` and `options`. When they leave no provider, it throws `BadRequestError` with `code` `no_eligible_provider` and `details.excluded`. `previewRoute` takes the same body and shows the route without creating anything.
- `capabilities: ["always_on"]` with no `timeout_seconds` makes a sandbox with no end time, which costs money until you delete it. A project allows them with `max_always_on_sandboxes`. The sandbox shows `always_on`, `status_reason` and `always_on_window`.
- A sandbox shows the data it sent and received in `network_usage`, and `cost.egress_cost`. `max_egress_gb` on a key or a project caps egress. `providers.list()` shows each provider's `egress` price, and `usage.get()` the totals.
- `os: "macos"` with `reservation: { accept_minimum_charge: true }` buys a Mac on Daytona for 24 hours where the account has macOS turned on. A failed start that a spend limit stopped carries `spendCode` on `SandboxFailedError`.
- `create` takes `agent` (`codex` or `claude-code`) and `agent_sign_in` to sign the sandbox in to a stored agent sign-in. See [Agent sign-ins](#agent-sign-ins).
- `delete` returns `null` when the sandbox is gone, or the sandbox in `terminating` when the provider is slow.

```ts
import { ExecError } from "meadow-node";

try {
  await sandbox.exec("make test", { check: true });
} catch (err) {
  if (err instanceof ExecError) console.error("exit", err.exitCode, err.stderr);
  else throw err;
}
```

### Files

`sandbox.files` holds every file operation of a sandbox, and `client.sandboxes.files` the same with the sandbox id first.

```ts
await sandbox.files.write("/work/hello.txt", "hello\n");
console.log(await sandbox.files.readText("/work/hello.txt"));
console.log((await sandbox.files.stat("/work/hello.txt")).size);
await sandbox.files.mkdir("/work/out");
await sandbox.files.copy("/work/hello.txt", "/work/out/hello.txt");
await sandbox.files.move("/work/out/hello.txt", "/work/out/hi.txt", { overwrite: true });
for await (const entry of sandbox.files.list("/work")) console.log(entry.type, entry.name);
await sandbox.files.delete("/work/out", { recursive: true });
```

- `write` takes text, bytes or a `Blob`. `read` returns bytes, `readText` UTF-8 text, and `readStream` a web `ReadableStream` that is not buffered. With `archive: "tar"`, `write` unpacks a tar archive into a directory and the reads pack a directory.
- `list`, `stat`, `mkdir`, `move`, `copy`, `delete`, `chmod`, `setPermissions`, `symlink`, `search` (by name), `searchContents` and `find` (by text), `replace`, `readMany`, `writeMany`, `signLink`, `revokeLinks` and `watch` are newer. Each sits behind a feature flag that may be off for the account: the method's TSDoc names it, and while it is off the call throws `FeatureDisabledError`.
- `signLink` returns a short-lived link to read or write one file without a key. Its `url`, `ticket` and `header` are bearer credentials that never print.
- `watch` yields `ready`, then a `created`, `modified` or `deleted` event per changed entry of one directory, then `end`. An `error` event, or a stream without `end`, throws `FileWatchError`.

```ts
import { createWriteStream } from "node:fs";
import { Writable } from "node:stream";

const stream = await sandbox.files.readStream("/work", { archive: "tar" });
await stream.pipeTo(Writable.toWeb(createWriteStream("work.tar")));

for await (const event of await sandbox.files.watch("/work", { idle_timeout_seconds: 60 })) {
  if (event.event === "created") console.log("new", event.entry.path);
}
```

### Ports

`sandbox.getPort(8080)` returns the address of a port the sandbox listens on, with the `headers` to send. `publishPort` makes it public for anyone with the address, and `unpublishPort` private again (the `sandbox-public-ports` feature may be off for the account). `client.sandboxes.ports` has the same as `get`, `publish` and `unpublish`, and `listForExec` for the ports a background command listens on. A sandbox's own `ports` field stays the list of ports set at create.

```ts
const access = await sandbox.getPort(8080);
const response = await fetch(access.url, { headers: access.headers });
console.log(response.status);
```

### Streaming

`execStream` returns the output of a command as it is written:

```ts
const stream = await sandbox.execStream("make test");
for await (const event of stream) {
  if (event.event === "stdout") process.stdout.write(event.data);
  else if (event.event === "stderr") process.stderr.write(event.data);
  else console.log("exit code", event.exit_code);
}
```

The last event is `exit`, with `exit_code` and `timed_out`. A stream that ends with an `error` event, or without `exit`, throws `ExecStreamError`. A stream is never sent again once it started. Leaving the loop early, `stream.abort()` and your own `signal` close the connection.

`onStdout` and `onStderr` get each chunk as it arrives, and `stream.wait()` reads the stream to the end and returns the exit. With `check: true`, a non-zero exit or a timeout throws `ExecError` after the `exit` event; the stream then keeps the output in memory for the error.

```ts
const run = await sandbox.execStream("make test", {
  onStdout: (text) => process.stdout.write(text),
  onStderr: (text) => process.stderr.write(text),
  check: true,
});
const { exit_code } = await run.wait();
console.log("exit code", exit_code);
```

### Pause and resume

A sandbox created with `capabilities: ["pause"]` on a provider that can pause, such as Daytona, can stop and keep its files. Its processes end. A paused sandbox still counts toward `max_sandboxes` and still ends at `expires_at`. A command, a file transfer, a port or SSH on a paused sandbox throws `ConflictError`. Any other sandbox throws `BadRequestError` with `code` `unsupported`.

```ts
const paused = await client.sandboxes.pause(sandboxId);
console.log(paused.status, paused.paused_at); // "paused", a time
const resumed = await client.sandboxes.resume(sandboxId);
console.log(resumed.status); // "running"
```

`sandbox.pause()` and `sandbox.resume()` do the same and update the sandbox's fields. `waitRunning` throws `MeadowError` "The sandbox is paused." on a paused sandbox, since it does not start again on its own.

### Snapshots and copies

`sandboxes.snapshot` saves a running sandbox's files as a snapshot, and with `memory: true` also its memory and processes where the provider can. `snapshots.waitReady` polls until it is `ready`. Then start sandboxes from it with `snapshot_id`, one with `create` or up to 20 at once with `createBatch`. A sandbox from a snapshot runs on the snapshot's provider and key.

```ts
const snapshot = await sandbox.snapshot({ name: "after-setup", ttl_seconds: 86_400 });
await client.snapshots.waitReady(snapshot.id);

const copies = await client.sandboxes.createBatch({ snapshot_id: snapshot.id, count: 3, wait: true });
try {
  for (const copy of copies) console.log(copy.id, (await copy.exec("ls /work")).stdout);
} finally {
  for (const copy of copies) await copy.delete();
  await client.snapshots.delete(snapshot.id);
}
```

- `createBatch` returns one `Sandbox` per copy, in order. The caps and dollar limits are checked for the whole batch, and one `Idempotency-Key` covers it.
- `createBatch` throws `SandboxFailedError` when any copy failed or has an `error`. It does not delete the copies that started: their ids are in `err.startedSandboxIds`, so delete them when you do not want them.
- `waitReady` throws `MeadowError` when the snapshot becomes `failed`, `deleting` or `deleted`, and keeps polling on a status it does not know.
- `snapshots.list({ sandbox_id })`, `snapshots.get(id)` and `snapshots.delete(id)` read and delete snapshots. `delete` returns `null` when the provider copy is gone, or the snapshot (`deleting`, or with `vendor_copies_may_remain`).

See [Snapshots and copies](https://docs.usemeadow.ai/run-sandboxes/snapshots-and-copies).

### Volumes

A volume is named storage that outlives a sandbox. Create one with `volumes.create`, and mount it with `volumes` on `create`, `createBatch` or `previewRoute`: up to 8 entries of `{ id, path, read_only }`.

```ts
const volume = await client.volumes.create({ name: "pip-cache" });
await using writer = await client.sandboxes.create({ volumes: [{ id: volume.id, path: "/data" }], wait: true });
await writer.exec("echo hello > /data/hello.txt");
```

- The first create that mounts a volume binds it to one provider and one provider key. Every later create that mounts it runs only there, with no fallback to another provider. A create that rules that provider out throws `BadRequestError` with `code` `no_eligible_provider`.
- `read_only: true` works on Modal only, so it leaves Daytona out of the route.
- A snapshot does not include the sandbox's volumes.
- `volumes.list()`, `volumes.get(id)` and `volumes.delete(id)`. `delete` returns `null` when the volume is gone, or the volume in `deleting` while the provider still deletes it. It throws `ConflictError` while a sandbox that has not ended, `paused` included, mounts the volume: delete the sandbox first.

### Desktop

A Daytona sandbox whose image has the desktop packages, such as the default image, has a desktop. Create it with `capabilities: ["desktop"]`. `getDesktopScreen` returns a 1024 by 768 PNG, and `sendDesktopInput` sends one `click`, `drag`, `scroll`, `text` or `key` input.

```ts
import { writeFile } from "node:fs/promises";

await writeFile("screen.png", await client.sandboxes.getDesktopScreen(sandboxId));
await client.sandboxes.sendDesktopInput(sandboxId, { type: "click", x: 512, y: 384 });
await client.sandboxes.sendDesktopInput(sandboxId, { type: "key", keys: ["ctrl", "c"] });
```

`getDesktopStream(sandboxId, { ttl_seconds, view_only })` returns a short-lived link to watch the live desktop in a browser, and take it over unless `view_only`. `kind` is `novnc_page` (a page in `url`) or `vnc_websocket` (only `websocket_url`). The link is a bearer credential: `url` and `websocket_url` are readable fields that never print. While the `desktop-stream` feature is off for the account, it throws `FeatureDisabledError`.

```ts
const link = await client.sandboxes.getDesktopStream(sandboxId, { view_only: true, ttl_seconds: 600 });
console.log(link.kind, link.expires_at); // open link.url in a browser; do not log it
```

A sandbox without a desktop throws `BadRequestError` with `code` `unsupported`; `err.details.missing` names the packages an image lacks. `sendDesktopInput` is sent once on a 5xx, since the input may have reached the desktop. See [Desktop](https://docs.usemeadow.ai/run-sandboxes/desktop).

### Providers

`providers.list()` returns each sandbox provider with the ways it can run a sandbox (`configurations`: isolation, operating systems, GPU types, capabilities) and `access`, which is `direct` when the project has a usable key for it. It also returns the meaning of each capability name. `providers.get("daytona")` returns one.

```ts
const { providers, capabilities } = await client.providers.list();
for (const p of providers) console.log(p.id, p.access, p.configurations.map((c) => c.capabilities));
console.log(capabilities.map((c) => c.name));
```

## Models

Model calls go through the official SDKs. `client.models` gives the base URL for each, from the client's own base URL, and reads Meadow's model catalog.

```ts
const urls = {
  openai: client.models.openAIBaseURL(), // https://api.usemeadow.ai/v1, for new OpenAI({ baseURL, apiKey })
  anthropic: client.models.anthropicBaseURL(), // https://api.usemeadow.ai, for new Anthropic({ baseURL, apiKey })
  google: client.models.googleBaseURL(), // https://api.usemeadow.ai, for new GoogleGenAI({ apiKey, httpOptions: { baseUrl } })
};
console.log(urls);

const { data } = await client.models.list();
for (const model of data) console.log(model.id, model.providers?.map((p) => p.provider));
```

Use a Meadow key as each SDK's API key. `models.get(id)` reads one model, and `models.listGemini()` and `models.getGemini(id)` read the catalog in the Gemini format. `models.get` and the Gemini reads sit behind the `model-catalog-v2` feature, and the provider model lists in `models.list` behind `provider-model-lists`; either may be off for the account.

## Agent sign-ins

A project can store a Codex sign-in and up to 20 Claude Code sign-ins. A sandbox created with `agent: "codex"` or `agent: "claude-code"` starts signed in, so the agent runs on that plan. `agent_sign_in` picks a Claude Code sign-in by name. The calls need the `admin` scope. No call returns a stored sign-in; `last4` shows its last four characters.

```ts
await client.agentCredentials.put("claude-code", { credential: process.env.CLAUDE_CODE_TOKEN!, name: "experts" });
for await (const signIn of client.agentCredentials.list()) console.log(signIn.agent, signIn.name, signIn.last4);
await using agentBox = await client.sandboxes.create({ agent: "claude-code", agent_sign_in: "experts", wait: true });
await client.agentCredentials.delete("claude-code", { name: "experts" });
```

`put` and `delete` without `name` act on the sign-in named `default`, the only name a `codex` sign-in takes. A sandbox created with `agent` cannot be snapshotted. See [Agent sign-ins](https://docs.usemeadow.ai/run-sandboxes/agent-sign-ins).

## Images

`images.create` builds an image from a Dockerfile on each provider. `images.register` registers an image that already exists at a provider: a Daytona snapshot name or id, a Modal image id or an E2B template. Its builds are `ready` at once with `registered: true`, and a sandbox from it runs only on the providers it names. Deleting a registered image deletes only Meadow's record.

```ts
const image = await client.images.register({ name: "base", builds: [{ provider: "modal", provider_image_ref: "im-0000000000000000000000" }] });
await using fromImage = await client.sandboxes.create({ image_id: image.id, wait: true });
```

## Provider keys

Meadow calls providers with credentials you store. A provider key belongs to one project, and a project holds up to 10 keys of each provider, tried in `position` order. A new project starts with no provider key. A new key belongs to the project in context: the API key's own project, or for a session token the project in the `x-meadow-project` header, which every provider key call but `list` needs (set it in `defaultHeaders` or a call's `headers`). `project_id` is optional; when sent, it must name that same project. `project_ids`, a list of one, is the older form and is deprecated. A sandbox or image keeps the key that made it. `providerKeys.list()` returns one entry per key, sorted by provider and then by `position`, without the credentials.

- `set`, `verify` and `delete` act on a provider's first key (position 1). `set` names the key `default` when it creates it.
- `setKey(provider, name, body)` adds a key or replaces its credential. Meadow checks the credential with the provider first.
- `updateKey(provider, name, body)` renames a key, switches it off with `disabled`, or changes `allowed_models` or `position`. The credential stays. A key cannot move to another project.
- `verifyKey(provider, name)` checks one key with the provider again. `deleteKey(provider, name)` removes it, and the keys after it move up. A `daytona` or `modal` key with sandboxes still on it throws `ConflictError` with `code` `provider_key_in_use`: disable it with `updateKey` and delete it once they have ended.
- `reorder(provider, names)` takes every key name of the provider, once each, in the order to try them.
- `listModalEnvironments({ token_id, token_secret })` asks Modal which environments a Modal token can see, so you can pick a `modal` key's `environment` before you store it. Meadow stores nothing.

```ts
await client.providerKeys.setKey("anthropic", "batch", {
  credentials: { api_key: process.env.ANTHROPIC_BATCH_KEY! },
  allowed_models: ["claude-haiku-4-5"],
  project_id: "prj_0000000000000000000000p1",
});
await client.providerKeys.reorder("anthropic", ["batch", "default"]);
for await (const key of client.providerKeys.list()) console.log(key.provider, key.name, key.position);
```

## Pagination

A `list` method returns a `PagePromise`. Iterate it with `for await` to get every item: the next page is fetched when needed.

```ts
for await (const sandbox of client.sandboxes.list({ status: "running" })) {
  console.log(sandbox.id);
}
```

Await it to get one `CursorPage` with `data`, `has_more`, `next_cursor`, `hasNextPage()` and `getNextPage()`:

```ts
let page = await client.images.list({ limit: 20 });
for (;;) {
  for (const image of page.data) console.log(image.id, image.status);
  if (!page.hasNextPage()) break;
  page = await page.getNextPage();
}
```

Lists the API returns in one page (`projects.list`, `providerKeys.list`, `providerKeys.listModalEnvironments`, `agentCredentials.list`, `members.list`, `invites.list`, `projects.listMembers`) work the same way.

## Errors

A status outside 2xx throws a subclass of `APIStatusError`, named as in the OpenAI SDK:

| Status | Class |
| --- | --- |
| 400 | `BadRequestError` |
| 401 | `AuthenticationError` |
| 403 | `PermissionDeniedError` |
| 404 | `NotFoundError` |
| 409 | `ConflictError` |
| 422 | `UnprocessableEntityError` |
| 429 | `RateLimitError` |
| 5xx | `InternalServerError` |
| Any other, such as 402 | `APIStatusError` |

Each carries `status`, `type`, `code`, `param`, `message`, `requestID`, `hint`, `docsURL`, `details`, `attempts`, `headers` and `body`. Branch on `status` and `code`. `message` is the server's message alone. `String(err)` gives the class, the status, the code, the server's message and the request id, the same text the Python and Go SDKs give after the class name: `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`. The code or the request id is left out when the answer had none, and an empty message reads `(no message)`. When the error has `details`, such as `excluded` on a 400 `no_eligible_provider`, the text shows them as JSON before the request id: `BadRequestError: 400 no_eligible_provider: no provider in the route can serve this request: ... details: {"excluded":[...]} (request_id: req_123)`. When the answer has `hint` (what to do) and `docs_url` (a page about the error), they are `err.hint` and `err.docsURL`, and the text shows them before the request id: `... hint: Drop the gpu filter. docs: https://... (request_id: req_123)`. Both are `undefined` when the answer has none, and a `docs_url` that is not `https` is dropped. The first line of `err.stack`, and so of `console.log(err)` and an uncaught error, shows the same text. The codes are listed in [Errors](https://docs.usemeadow.ai/reference/errors).

```ts
import { ConflictError } from "meadow-node";

try {
  await sandbox.exec("true");
} catch (err) {
  if (err instanceof ConflictError && err.code === "sandbox_not_running") {
    console.log("the sandbox ended", err.requestID);
  } else {
    throw err;
  }
}
```

A sandbox that ends as `failed` throws `SandboxFailedError`, from `create`, `createBatch` and `waitRunning`. It extends `MeadowError` and carries `sandboxId`, `code` (the sandbox's `failure_reason`), `requestID` (the `x-request-id` of the answer that showed the failure) and `attempts`. After `createBatch` it also carries `startedSandboxIds`, the copies that did start, which you should delete when you do not want them. `String(err)` reads `SandboxFailedError: sandbox sbx_... failed: image_pull_failed (request id req_...): daytona: <attempt detail>`.

```ts
import { SandboxFailedError } from "meadow-node";

try {
  await client.sandboxes.create({ image: "python:3.12-slim", wait: true });
} catch (err) {
  if (err instanceof SandboxFailedError) console.log(err.code, err.requestID, err.attempts);
  else throw err;
}
```

A 403 with `code` `feature_disabled` is a `FeatureDisabledError`, a subclass of `PermissionDeniedError`. Its `feature` is the key of the flag that is off for the account or project, such as `provider-blaxel` or `sandbox-always-on`. `client.keys.getCurrent()` returns every flag in `features`, so you can check one first.

`ExecError` comes from `exec` and `execStream` with `check: true`, and `FileWatchError` from `files.watch`. `FileWatchError` and `ExecStreamError` extend `StreamError`.

When no response came back the error is `APIConnectionError`, or `APITimeoutError` for a timeout. Aborting your `signal` throws `APIUserAbortError`. A body that is not valid JSON throws `InvalidResponseError`, and a response over its size limit `ResponseTooLargeError`. Every error the SDK throws extends `MeadowError`.

## Retries

- Every call is sent at most 3 times: the first send and 2 retries. `maxRetries` changes it.
- A 429 is retried for every call, after the `retry-after` the server sent, or with exponential backoff and jitter (0.5 seconds doubled per try, at most 60). A `retry-after` above 60 seconds is not waited for: the error is thrown.
- A 5xx, a timeout or a lost connection is retried for calls that are safe to repeat. Running a command, writing stdin, a desktop input, taking a snapshot, creating or registering an image, creating a project, rotating a project's webhook secret, minting a key, rotating a key, creating or accepting an invite and an access request are sent once.
- A 503 with `error.code` `server_restarting` or `database_unavailable` and `x-should-retry: true` is retried for every call.
- A connection that could not be opened is retried for every call.
- Sandbox, volume, snapshot, image, project and key creates, key rotations and background commands carry an `Idempotency-Key`: a random UUID unless you pass `idempotencyKey`. The same value goes with each retry, so a retry cannot start a second sandbox. An `Idempotency-Key` in a call's `headers` counts as yours: no UUID replaces it, and the call is retried as with `idempotencyKey`. A client with a session token sends one only when you pass one.

## Timeouts

A call may take 60 seconds unless you set `timeout`, on the client or on the call. One deadline covers the whole call: every attempt, the waits between them and the body read. A blocking `exec` waits its `timeout_seconds` (600 by default) plus 30 seconds, and a create with `wait` its `wait_timeout_seconds` plus 30. File transfers wait 10 minutes. Once a stream's headers arrived, its deadline ends: an `execStream` body may then pause for its `timeout_seconds` plus 30 seconds between chunks, and a download stream for the runtime's own limit, 300 seconds on Node.js. A call past its deadline throws `APITimeoutError`. A `timeout` must be from 1 to 2147483647 milliseconds (about 24.8 days), the longest a timer runs. Anything else, such as `0`, `Infinity` or a server wait that adds up to more, throws `MeadowError` before a request.

`waitRunning({ timeout, interval, signal })` polls every `interval` (1 second) for at most `timeout` (5 minutes). Each poll may take only the time left, and the pause before the next poll is cut to the time left. When the time runs out it throws `MeadowError` "The sandbox was still creating when the wait ended." (naming the last status it read), and never reports a sandbox as running after that. `snapshots.waitReady` works the same way, for at most 10 minutes by default. A snapshot with `wait: true` waits its `wait_timeout_seconds` (600 by default) plus 30 seconds.

## Request IDs

Every object a call returns carries `_request_id`: Meadow's id for that request, from the `x-request-id` header, or `null` when the answer had none. A list page has it (`page._request_id`), and so does a `Sandbox`, updated by `refresh`, `waitRunning`, `pause` and `resume`. The array `createBatch` returns has it too, and so does each copy in it. A streamed command has it too (`stream._request_id`). An error carries the same id as `requestID`. Quote the id to support. It is not enumerable, so `JSON.stringify` and `console.log` leave it out.

```ts
const key = await client.keys.getCurrent();
console.log(key._request_id); // "req_..."
```

Calls that return nothing (`delete` on a key, `files.write`, `sendDesktopInput`), bytes (`files.read`, `getDesktopScreen`) or a stream (`files.readStream`, `files.watch`) have no object to carry it.

## Security

- Redirects are never followed, because every request carries your key. A 3xx answer throws `APIStatusError`. Its message names only the scheme, host and port of `Location`, or says the location is unreadable, and it is sanitized like the error fields below.
- `console.log(client)`, `util.inspect(client)` and `JSON.stringify(client)` show the key or session token as `[redacted]` and only the origin (scheme, host and port) of the base URL. Stream objects hold no key.
- Every response passes one boundary that protects it at any depth, sandbox labels and pages included. Fields that carry a credential are readable (`key.secret`) and left out of `JSON.stringify`, `console.log` and `util.inspect`, which show `[redacted]`:
  - `secret` on `keys.create` and `keys.rotate`, typed `CreatedKey` and `RotatedKey`
  - `webhook_secret` on projects
  - `username` and `private_key` on `sandboxes.createSSHAccess`
  - `url` and `headers` on `sandboxes.ports.get` and `publish`
  - `url`, `ticket` and `header` on `files.signLink`; `websocket_url` and `ticket` on `sandboxes.attachExec`; `url` and `token` on `sandboxes.createMCPToken`
  - `secret`, `webhook_secret`, `private_key`, `password` and `credentials` at any depth of any response
  - `stdout` and `stderr` of a command, and the `data` of a streamed `stdout` or `stderr` event, which print as their length.

  Copy a field out explicitly to store it. The response holds the secret: do not log what you copy.
- An error's `message`, `type`, `code`, `param`, `requestID`, `hint` and `docsURL` are sanitized. Anything that is not a string is dropped. Your key or session token, every string of 8 or more characters the request sent, and anything shaped like a key or a private key become `[redacted]`. The strings a request sent are its JSON body fields at any depth (provider credentials, registry passwords, env values, commands), its header values other than `Accept` and `Content-Type`, and its query values. A secret the request did not send is caught only when it has one of those shapes. Control characters are escaped as `\uXXXX`. The server's message is cut at 500 characters before it goes into `message`, and the other fields at 128. `error.body`, `error.headers` and `error.attempts` are raw and not sanitized. They are not enumerable, so printing the error leaves them out. A `SandboxFailedError`'s text, `sandboxId`, `code` and `requestID` are sanitized the same way, with the strings its create sent; its `attempts`, `sandbox` and `items` are raw and not enumerable.
- A connection error or a timeout (`APIConnectionError`, `APITimeoutError`) has a fixed message by kind: "Connection failed.", "Connection reset." or "Request timed out." ("The stream connection failed." and "The download failed." for a body read). It never holds text from the failure. The error from `fetch`, which can carry request details, is not the standard `cause`: read it with `error.rawCause()`. A request body the SDK cannot read, such as a `Blob` whose file went away, throws `RequestBodyError` before anything is sent, with the raw failure behind `rawCause()`. Aborting your `signal`, also during `waitRunning`'s wait between polls, throws `APIUserAbortError`, never your signal's own reason. A body that is not valid JSON throws `InvalidResponseError`, which does not quote the body.
- A JSON response larger than `maxResponseBytes` (32 MiB), counted after decompression while reading, and a file larger than `maxDownloadBytes` (2 GiB), throw `ResponseTooLargeError` and close the connection. A download or stream read that fails is an `APIConnectionError`, with the raw failure behind `rawCause()`.
- Ids that go into a URL path must be 1 to 256 characters of letters, digits, `.`, `_`, `:` and `-`, and not `.` or `..`, and a port must be an integer from 1 to 65535. Anything else throws `MeadowError` before a request is sent. The error names the parameter and never repeats the value. A wait that runs out of time says "the sandbox" without its id; `SandboxFailedError` names the id the server sent, sanitized. Each id is checked as given, then percent-encoded once.
- A streamed command ends with `ExecStreamError` when the server sends a line over 1 MiB, an event over 4 MiB, or an `exit` event without an integer `exit_code` from 0 to 255. An error answer is read up to 1 MiB.

## API reference

| Group | Methods |
| --- | --- |
| `client.sandboxes` | `create`, `createBatch`, `previewRoute`, `list`, `get`, `update`, `delete`, `pause`, `resume`, `recover`, `fork`, `snapshot`, `exec`, `execBackground`, `execStream`, `getExec`, `killExec`, `writeStdin`, `attachExec`, `createSSHAccess`, `revokeSSHAccess`, `getMetrics`, `getLogs`, `reloadVolumes`, `mountSnapshot`, `unmountSnapshot`, `createMCPToken`, `runCode`, `listCodeContexts`, `deleteCodeContext`, `restartCodeContext`, `getDesktopScreen`, `getDesktopStream`, `sendDesktopInput`, `getDesktopInfo`, `listDesktopWindows`, `getDesktopA11yTree`, `findDesktopA11yNodes`, `runDesktopA11yAction`, `listDesktopRecordings`, `startDesktopRecording`, `stopDesktopRecording`, `deleteDesktopRecording`, `downloadDesktopRecording`, `waitRunning`; and `uploadFile`, `downloadFile`, `downloadFileStream`, `getPortAccess`, the same as the `files` and `ports` methods |
| `client.sandboxes.files` | `write`, `read`, `readText`, `readStream`, `list`, `stat`, `mkdir`, `move`, `copy`, `delete`, `chmod`, `setPermissions`, `symlink`, `search`, `searchContents`, `find`, `replace`, `readMany`, `writeMany`, `signLink`, `revokeLinks`, `watch` |
| `client.sandboxes.ports` | `get`, `publish`, `unpublish`, `listForExec` |
| `client.sandboxes.sidecars` | `list`, `start`, `get`, `terminate`, `exec`, `readFile`, `writeFile` |
| `client.snapshots` | `list`, `get`, `delete`, `waitReady` |
| `client.volumes` | `create`, `list`, `get`, `delete`, `fork` |
| `client.networks` | `create`, `list`, `get`, `delete` |
| `client.providers` | `list`, `get`, `getAccount`, `listTemplates`, `cleanupTemplates`, `listTemplateTags`, `assignTemplateTags`, `deleteTemplateTags` |
| `client.providerWebhooks` | `listE2B`, `createE2B`, `deleteE2B` |
| `client.models` | `list`, `get`, `listGemini`, `getGemini`, `openAIBaseURL`, `anthropicBaseURL`, `googleBaseURL` |
| `client.images` | `create`, `register`, `list`, `get`, `delete`, `createBuildContext`, `getBuildLogs` |
| `client.projects` | `create`, `list`, `get`, `update`, `delete`, `listMembers`, `addMember`, `removeMember` |
| `client.keys` | `create`, `list`, `get`, `getCurrent`, `update`, `rotate`, `revoke` |
| `client.providerKeys` | `list`, `set`, `verify`, `delete` for a provider's first key; `setKey`, `updateKey`, `verifyKey`, `deleteKey`, `setZDR`, `deleteZDR` for one key by name; `reorder`; `listModalEnvironments` |
| `client.egressSecrets` | `list`, `set`, `delete` |
| `client.mcpSecrets` | `list`, `set`, `delete` |
| `client.agentCredentials` | `list`, `put`, `delete` |
| `client.usage` | `get`, `listRequests`, `getGeneration`, `getPricing`, `getRetention` |
| `client.budgets` | `get`, `set`, `delete` for the account budget; `getProject`, `setProject`, `deleteProject` for a project's |
| `client.auditLogs` | `list` |
| `client.members` | `list`, `update`, `remove` (session token) |
| `client.invites` | `list`, `create`, `resend`, `revoke`, `accept` (session token); `getLink` (no key) |
| `client.me` | `get`, `getPreferences`, `setPreferences` (session token) |
| `client.accessRequests` | `create` (no key) |

Every method has TSDoc, which your editor shows. A method whose operation sits behind a feature flag says so: the feature may be off for the account, and the call then throws `FeatureDisabledError`. The SDK leaves out the address a provider sends its webhooks to, the browser sign-in for Boat, the dashboard playground key route, and the service probes (`/health`, `/ready`, `/openapi.yaml`); `test/coverage.test.ts` names them. `sandboxes.previewRoute(body)` takes the body of `create` and shows the providers a create would try, in order, without creating anything or calling a provider. `providerKeys.verify(provider)` checks a stored provider credential again. The method names are the same in the Python and Go SDKs, in each language's casing: `client.sandboxes.createSSHAccess` here is `client.sandboxes.create_ssh_access` in Python and `client.Sandboxes.CreateSSHAccess` in Go.

Request and response objects use the API's field names, such as `timeout_seconds` and `exit_code`. Their types come from the OpenAPI spec and are exported: `SandboxData`, `SandboxCreate`, `ExecResult`, `Image`, `Key` and the rest. The full set is the `components` type.

## Examples

`examples/` holds a longer quickstart, a streamed command and pagination. From a clone of this repository, build them, then run one with your key set:

```bash
npm ci
npm run build:examples
node dist-examples/examples/quickstart.js
```

## Supported versions

- Node.js 22 or newer. CI tests 22.0.0 (the lowest), and the latest 22, 24 and 26. Node.js 20 reached its end of life in April 2026 and is not supported.
- ES modules (`import`) and CommonJS (`require`). The package ships both builds, with type declarations for each, and its types resolve under `moduleResolution` `node16`, `nodenext` and `bundler`.
- TypeScript 5.7 or newer to type check against the declarations with `skipLibCheck` off.
- Deno, Bun and browsers are not tested.

A Node.js version is dropped only after its end of life, in a minor release while the version is below 1.0 and in a major release after that, and the changelog says so.

## Versioning

The package follows [Semantic Versioning](https://semver.org). Before 1.0, a minor release (0.2.0) may change the API and a patch release (0.1.1) does not. Each release says in [CHANGELOG.md](CHANGELOG.md) which Meadow API spec it was generated from. `openapi.yaml` in this repository is that spec, and its header names the API commit.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to build, test and regenerate the SDK from a new API spec. Report a security problem as [SECURITY.md](SECURITY.md) says.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
