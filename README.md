# Meadow Node.js SDK

The Node.js SDK for the [Meadow API](https://docs.usemeadow.ai): machines, snapshots, volumes, networks, egress secrets, machine secrets, providers, images, projects, keys, provider keys, agent sign-ins, usage, budgets, the audit log, and the people and invites of an account. The [API reference](#api-reference) lists every method. It is written in TypeScript and works from ES modules and CommonJS.

Model calls do not need this SDK. Meadow speaks the OpenAI and Anthropic formats, so keep the official `openai` and `@anthropic-ai/sdk` packages and set their base URL to Meadow. See [Use your existing tools](https://docs.usemeadow.ai/models/use-your-existing-tools).

Documentation: https://docs.usemeadow.ai. Cookbooks: https://docs.usemeadow.ai/cookbooks/overview. API reference: https://docs.usemeadow.ai/reference/api-reference.

## Install

```bash
npm install meadow-node@0.4.7
```

Needs Node.js 22 or newer. See [Supported versions](#supported-versions). To try changes on `main` before they are released, install from GitHub; npm builds the package on install, which takes a minute:

```bash
npm install github:polymath-ai-labs/meadow-node
```

## Quickstart

Set your key. The project needs a machine provider key stored first: see [Provider keys](https://docs.usemeadow.ai/dashboard/provider-keys).

```bash
export MEADOW_API_KEY="mdw_..."
```

Save this as `quickstart.mts` in the project where you installed `meadow-node`:

```ts
import Meadow from "meadow-node";

const client = new Meadow(); // reads MEADOW_API_KEY

await using machine = await client.machines.create({ name: "my-first-machine", image: "python:3.12-slim", wait: true });
const result = await machine.exec("python --version && echo hello from the machine");
console.log(result.exit_code, result.stdout);

await machine.uploadFile("/tmp/hello.txt", "hello from my machine\n");
console.log(new TextDecoder().decode(await machine.downloadFile("/tmp/hello.txt")));
// `await using` deletes the machine when this module ends.
```

Run it:

```bash
node quickstart.mts                                # Node.js 24 or newer
npx --yes tsx@4.23.15 quickstart.mts               # Node.js 22
```

It prints `0`, the Python version and `hello from the machine`, then `hello from my machine`, then deletes the machine. When the machine fails to start, `create` throws `MachineFailedError`, whose `code`, `requestID` and `attempts` say why (see [Errors](#errors)). Node.js 24 runs TypeScript files and `await using` itself; early 24 releases print an "experimental" warning for type stripping, which you can ignore. Node.js 22 needs a TypeScript runner such as `tsx`. Without `await using` (plain JavaScript on Node.js 22), call `await machine.delete()` in a `finally` block.

From CommonJS:

```js
const { Meadow } = require("meadow-node");

const client = new Meadow();
```

`examples/quickstart.ts` is a longer version that sets the machine size and checks its status.

## Authentication

The client sends one credential as `Authorization: Bearer`, and never prints it.

- An API key, from `MEADOW_API_KEY` or the `apiKey` option. See [Authentication](https://docs.usemeadow.ai/reference/authentication).
- A signed-in person's session token, from the `sessionToken` option. No environment variable sets it. With it set, `MEADOW_API_KEY` is not read.

The client takes one of the two, not both, and throws `MeadowError` when it has neither.

The `members`, `invites` (except `getLink`), `me` and `agentLogins` calls act for a signed-in person, so they need a session token. An API key gets 403 `scope_missing` there.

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
const machines = await client.machines.list({ limit: 10 }, { timeout: 5_000, maxRetries: 0 });
console.log(machines.data.length);
```

A call's `headers` replace `defaultHeaders`, which replace the SDK's own `User-Agent` and `Accept`. Neither may set `Authorization`: the client throws `MeadowError` before it sends anything when one of them tries. `idempotencyKey` wins over an `Idempotency-Key` header.

The base URL, from the option or `MEADOW_BASE_URL`, must use `https`. Plain `http` is allowed only for `localhost`, `127.0.0.0/8` and `::1`, or with `allowInsecureHttp: true`. It may have a path, and no user name, password, query or fragment. A rejected base URL is never repeated in the error, which names only the rule. A custom HTTPS base URL receives your key: set it only to a host you trust.

A proxy or other dispatcher you install with undici's `setGlobalDispatcher`, such as `ProxyAgent` or `EnvHttpProxyAgent`, carries every call. The client only sets each request's header and body time limits on it, from the call's `timeout`. You can also pass `fetch` to send requests through your own `fetch`. A `fetch` you pass keeps its own time limits: Node.js's stops waiting for headers after 300 seconds.

## Machines

`client.machines.create` returns a `Machine`: the API object's fields plus `exec`, `execBackground`, `execStream`, `runCode`, `uploadFile`, `downloadFile`, `downloadFileStream`, `listFiles`, `statFile`, `deleteFile`, `moveFile`, `makeDirectory`, `pause`, `resume`, `recover`, `fork`, `snapshot`, `logs`, `metrics`, `reloadVolumes`, `publishPort`, `unpublishPort`, `revokeSSHAccess`, `attachAgentSignIn`, `getDesktopScreen`, `getDesktopStream`, `sendDesktopInput`, `desktopActions`, `refresh`, `update`, `waitRunning` and `delete`. A machine id starts with `mch_`. See [Create a machine](https://docs.usemeadow.ai/machines/create-a-machine) and [Run a command](https://docs.usemeadow.ai/machines/run-a-command).

- A string command runs through `sh -c`. An array runs as given: `machine.exec(["python", "/work/run.py"], { cwd: "/work" })`.
- `exec` waits for the command to exit and gives it `timeout_seconds` (default 600) plus 30 seconds. A non-zero exit code is not an error.
- `execBackground` returns at once with an exec id. Read the output with `client.machines.getExec(machine.id, exec.id, { stdout_offset, stderr_offset, wait_seconds })`.
- `create` without `wait: true` returns the machine in `creating`. `machine.waitRunning()` polls until it runs. A status the SDK does not know is polled like `creating`, since the API can add statuses.
- `create` with no `image`, `image_id` or `snapshot_id` starts each provider's default image (`daytonaio/sandbox:0.11.0` on Daytona, `python:3.12-slim` on Modal). The machine's `image` says which one it got.
- `create` throws `MachineFailedError` when the machine in the answer is `failed`, and `waitRunning` when it becomes `failed`.
- `create` takes the routing filters `capabilities` (such as `["pause"]`, `["desktop"]` or `["docker"]`), `isolation` (`host`, `container`, `gvisor` or `vm`), `os`, a top-level `gpu` (`"H100"` or `{ type, count }`), and `provider` with `order`, `only`, `ignore` and `options`. When they leave no provider, it throws `BadRequestError` with `code` `no_eligible_provider` and `details.excluded`. `previewRoute` takes the same body and shows the route without creating anything.
- `capabilities: ["always_on"]` with no `timeout_seconds` makes a machine with no end time, which costs money until you delete it. A project allows them with `max_always_on_machines`. The machine shows `always_on`, `status_reason` and `always_on_window`.
- A machine shows the data it sent and received in `network_usage`, and `cost.egress_cost`. `max_egress_gb` on a key or a project caps egress. `providers.list()` shows each provider's `egress` price, and `usage.get()` the totals.
- `os: "macos"` routes to enabled per-second macOS providers without lease consent. Pass `allow_reserved_lease: true` or `reservation: { accept_minimum_charge: true }` to opt in to 24-hour reserved Mac leases on Daytona or InstaBox. A failed start that a spend limit stopped carries `spendCode` on `MachineFailedError`.
- `isolation: "host"` alone does not automatically select enrolled BYOC hosts and can still route to paid cloud providers. To target only your enrolled BYOC Mac or Linux server, pin `provider: { only: ["byoc"] }` with `isolation: "host"` (for one-shot nodes, pass a startup `command` without `workdir`; interactive attached hosts are Preview and require `byoc-attach` and no startup `command`). Paid cloud fallback requires an ordered `provider.order` list starting with `"byoc"` and `provider.options.byoc.mode: "owned_first"`.
- `create` takes `agents`, a list of one to three coding agents (`codex`, `claude-code`, `antigravity`), each with an optional stored `sign_in`. The older `agent` and `agent_sign_in` still sign in one agent. `attachAgentSignIn` adds one more to a running machine. See [Agent sign-ins](#agent-sign-ins).
- `update` changes one category on a machine per call: `network`, `timeout_seconds`, `extend_by_seconds`, `idle_timeout_seconds` (an integer in seconds, or `null` to turn the idle timeout off), `labels`, `env`, `resources` or `provider_secrets`. `machine.update(...)` updates the handle in place. Each successful `extend_by_seconds` call adds time again. Use `timeout_seconds` for a fixed total you can safely retry.
- `delete` returns `null` when the machine is gone, or the machine in `terminating` when the provider is slow.
- `downloadFile` reads the whole file into memory. `downloadFileStream` returns a web `ReadableStream` that is not buffered:

```ts
import { createWriteStream } from "node:fs";
import { Writable } from "node:stream";

const stream = await machine.downloadFileStream("/work", { archive: "tar" });
await stream.pipeTo(Writable.toWeb(createWriteStream("work.tar")));
```

### Streaming

`execStream` returns the output of a command as it is written:

```ts
const stream = await machine.execStream("make test");
for await (const event of stream) {
  if (event.event === "stdout") process.stdout.write(event.data);
  else if (event.event === "stderr") process.stderr.write(event.data);
  else console.log("exit code", event.exit_code);
}
```

The last event is `exit`, with `exit_code` and `timed_out`. A stream that ends with an `error` event, or without `exit`, throws `ExecStreamError`. A stream is never sent again once it started. Leaving the loop early, `stream.abort()` and your own `signal` close the connection.

### Pause and resume

A machine created with `capabilities: ["pause"]` on a provider that can pause, such as Daytona, can stop and keep its files. Its processes end. A paused machine still counts toward `max_machines` and still ends at `expires_at`. A command, a file transfer, a port or SSH on a paused machine throws `ConflictError`. Any other machine throws `BadRequestError` with `code` `unsupported`.

```ts
const paused = await client.machines.pause(machineId);
console.log(paused.status, paused.paused_at); // "paused", a time
const resumed = await client.machines.resume(machineId);
console.log(resumed.status); // "running"
```

`machine.pause()` and `machine.resume()` do the same and update the machine's fields. `waitRunning` throws `MeadowError` "The machine is paused." on a paused machine, since it does not start again on its own.

### Snapshots and copies

`machines.snapshot` saves a running machine's files as a snapshot, and with `memory: true` also its memory and processes where the provider can. `snapshots.waitReady` polls until it is `ready`. Then start machines from it with `snapshot_id`, one with `create` or up to 20 at once with `createBatch`. A machine from a snapshot runs on the snapshot's provider and key.

```ts
const snapshot = await machine.snapshot({ name: "after-setup", ttl_seconds: 86_400 });
await client.snapshots.waitReady(snapshot.id);

const copies = await client.machines.createBatch({ snapshot_id: snapshot.id, count: 3, wait: true });
try {
  for (const copy of copies) console.log(copy.id, (await copy.exec("ls /work")).stdout);
} finally {
  for (const copy of copies) await copy.delete();
  await client.snapshots.delete(snapshot.id);
}
```

- `createBatch` returns one `Machine` per copy, in order. The caps and dollar limits are checked for the whole batch, and one `Idempotency-Key` covers it.
- `createBatch` throws `MachineFailedError` when any copy failed or has an `error`. It does not delete the copies that started: their ids are in `err.startedMachineIds`, so delete them when you do not want them.
- `waitReady` throws `MeadowError` when the snapshot becomes `failed`, `deleting` or `deleted`, and keeps polling on a status it does not know.
- `snapshots.list({ machine_id })`, `snapshots.get(id)` and `snapshots.delete(id)` read and delete snapshots. `delete` returns `null` when the provider copy is gone, or the snapshot (`deleting`, or with `vendor_copies_may_remain`).

See [Snapshots and forks](https://docs.usemeadow.ai/machines/snapshots-and-forks).

### Files, ports, logs and code

```ts
await machine.makeDirectory("/work/out");
for await (const entry of machine.listFiles("/work")) console.log(entry.type, entry.path, entry.size);
const info = await machine.statFile("/work/run.py");
await machine.moveFile("/work/run.py", "/work/out/run.py");
await machine.deleteFile("/work/out", { recursive: true });

const port = await machine.publishPort(8080, { ttl_seconds: 600 }); // port.url needs no header
await machine.unpublishPort(8080);

for await (const line of machine.logs({ tail: true, limit: 100 })) console.log(line.message);
const usage = await machine.metrics();
console.log(info.size, usage.cpu, port.expires_at);

const run = await machine.runCode({ language: "python", code: "x = 21 * 2\nprint(x)", new_context: true });
console.log(run.stdout, run.context_id);
```

- The file calls act on one path at a time, and never follow a link. They are behind the `sandbox-file-ops` feature flag.
- `publishPort` makes a port listed in `ports` public. The project needs `allow_public_ports: true`. `getPortAccess` still returns a private link.
- `logs` reads the provider's log on each call. A line can hold anything the machine printed.
- `runCode` needs `capabilities: ["code_interpreter"]`. Code that raises still returns, with `error` set.
- `fork({ count })` copies a running machine on Modal or E2B into new machines, and returns them like `createBatch`.
- `recover`, `reloadVolumes` and `revokeSSHAccess` throw `BadRequestError` with `code` `unsupported` where the provider cannot do them.

### Networks and egress secrets

`networks.create` makes a private network on one provider. A machine joins it with `private_network_id` on `create`. `egressSecrets.set` stores a header value (or a JSON body field on Blaxel) that the provider adds to the machine's requests to the `hosts` you name, so the machine never holds it. A create names them in `egress_secrets`.

```ts
const network = await client.networks.create({ name: "workers", provider: "daytona" });
await client.egressSecrets.set("github", {
  value: `Bearer ${process.env.GITHUB_TOKEN}`,
  header: "Authorization",
  hosts: ["api.github.com"],
  keys_may_use: true,
});
await using worker = await client.machines.create({ private_network_id: network.id, egress_secrets: ["github"], wait: true });
```

### Machine secrets

`machineSecrets.set` stores a secret once and Meadow writes it into machines as an environment variable (`kind: "env"`) or a mode 0600 file under `$HOME` (`kind: "file"`). Name stored secrets in `machine_secrets` on `machines.create`, or attach one to a running machine with `machineSecrets.attach`. Using a machine secret from an API key needs the `machines` and `machine_secrets` scopes (`KeyScope`) and `keys_may_use: true` on the secret. No call returns a stored value. See [Machine secrets](https://docs.usemeadow.ai/machines/machine-secrets).

```ts
await client.machineSecrets.set("github", {
  value: process.env.GH_TOKEN!,
  kind: "env",
  target: "GH_TOKEN",
  keys_may_use: true,
});
await using box = await client.machines.create({ image: "python:3.12-slim", machine_secrets: ["github"], wait: true });
await client.machineSecrets.attach(box.id, { name: "buildkite-config" });
```

### Volumes

A volume is named storage that outlives a machine. Create one with `volumes.create`, and mount it with `volumes` on `create`, `createBatch` or `previewRoute`: up to 8 entries of `{ id, path, read_only }`.

```ts
const volume = await client.volumes.create({ name: "pip-cache" });
await using writer = await client.machines.create({ volumes: [{ id: volume.id, path: "/data" }], wait: true });
await writer.exec("echo hello > /data/hello.txt");
```

- The first create that mounts a volume binds it to one provider and one provider key. Every later create that mounts it runs only there, with no fallback to another provider. A create that rules that provider out throws `BadRequestError` with `code` `no_eligible_provider`.
- `read_only: true` works on Modal only, so it leaves Daytona out of the route.
- A snapshot does not include the machine's volumes.
- `volumes.list()`, `volumes.get(id)` and `volumes.delete(id)`. `delete` returns `null` when the volume is gone, or the volume in `deleting` while the provider still deletes it. It throws `ConflictError` while a machine that has not ended, `paused` included, mounts the volume: delete the machine first.

### Desktop

Supported desktop-capable providers (such as Daytona Linux and macOS, InstaBox Firecracker Linux, E2B, Blaxel, Boat, Agent 37, Kernel, and Munito) expose a desktop. Create the machine with `capabilities: ["desktop"]`; container images such as Daytona's need the desktop packages, which the default image includes. `getDesktopScreen` returns a PNG of the display, and `sendDesktopInput` sends one `click`, `drag`, `scroll`, `text` or `key` input. `desktopActions` sends up to 20 inputs in one call and can return a screenshot in the same answer.

```ts
import { writeFile } from "node:fs/promises";

await writeFile("screen.png", await client.machines.getDesktopScreen(machineId));
await client.machines.sendDesktopInput(machineId, { type: "click", x: 512, y: 384 });
await client.machines.sendDesktopInput(machineId, { type: "key", keys: ["ctrl", "c"] });
await client.machines.desktopActions(machineId, {
  actions: [{ type: "click", x: 512, y: 384 }, { type: "text", text: "hello" }],
  screenshot_after: true,
});
```

`getDesktopStream(machineId, { ttl_seconds, view_only })` returns a short-lived link to watch the live desktop in a browser, and take it over unless `view_only`. `kind` is `meadow_proxy` (`url` opens Meadow's viewer page, while `websocket_url` and the single-use `ticket` serve your own VNC client), `novnc_page` (a page in `url`) or `vnc_websocket` (only `websocket_url`). The link and ticket are bearer credentials: `url`, `websocket_url` and `ticket` are readable fields that never print. While the `desktop-stream` feature is off for the account, it throws `FeatureDisabledError`.

```ts
const link = await client.machines.getDesktopStream(machineId, { view_only: true, ttl_seconds: 600 });
console.log(link.kind, link.expires_at); // open link.url in a browser; do not log it
```

A machine without a desktop throws `BadRequestError` with `code` `unsupported`; `err.details.missing` names the packages an image lacks. `sendDesktopInput` is sent once on a 5xx, since the input may have reached the desktop. See [Desktop](https://docs.usemeadow.ai/machines/desktop).

### Providers

`providers.list()` returns each machine provider with the ways it can run a machine (`configurations`: isolation, operating systems, GPU types, capabilities) and `access`, which is `direct` when the project has a usable key for it. It also returns the meaning of each capability name. `providers.get("daytona")` returns one.

```ts
const { providers, capabilities } = await client.providers.list();
for (const p of providers) console.log(p.id, p.access, p.configurations.map((c) => c.capabilities));
console.log(capabilities.map((c) => c.name));
```

## Agent sign-ins

A project can store a Codex sign-in and up to 20 Claude Code sign-ins. A machine created with `agent: "codex"` or `agent: "claude-code"` starts signed in, so the agent runs on that plan. `agent_sign_in` picks a Claude Code sign-in by name. The calls need the `admin` scope. No call returns a stored sign-in; `last4` shows its last four characters.

```ts
await client.agentCredentials.put("claude-code", { credential: process.env.CLAUDE_CODE_TOKEN!, name: "experts" });
for await (const signIn of client.agentCredentials.list()) console.log(signIn.agent, signIn.name, signIn.last4);
await using agentBox = await client.machines.create({ agent: "claude-code", agent_sign_in: "experts", wait: true });
await client.agentCredentials.delete("claude-code", { name: "experts" });
```

`put` and `delete` without `name` act on the sign-in named `default`, the only name a `codex` sign-in takes. A machine created with `agent` cannot be snapshotted. See [Agent sign-ins](https://docs.usemeadow.ai/machines/agent-sign-ins).

## Images

`images.create` builds an image from a Dockerfile on each provider. `images.register` registers an image that already exists at a provider: a Daytona snapshot name or id, a Modal image id or an E2B template. Its builds are `ready` at once with `registered: true`, and a machine from it runs only on the providers it names. Deleting a registered image deletes only Meadow's record.

```ts
const image = await client.images.register({ name: "base", builds: [{ provider: "modal", provider_image_ref: "im-0000000000000000000000" }] });
await using fromImage = await client.machines.create({ image_id: image.id, wait: true });
```

## Provider keys

Meadow calls providers with credentials you store. A provider key belongs to one project, and a project holds up to 10 keys of each provider, tried in `position` order. A new project starts with no provider key. A new key belongs to the project in context: the API key's own project, or for a session token the project in the `x-meadow-project` header, which every provider key call but `list` needs (set it in `defaultHeaders` or a call's `headers`). `project_id` is optional; when sent, it must name that same project. `project_ids`, a list of one, is the older form and is deprecated. A machine or image keeps the key that made it. `providerKeys.list()` returns one entry per key, sorted by provider and then by `position`, without the credentials.

- `set`, `verify` and `delete` act on a provider's first key (position 1). `set` names the key `default` when it creates it.
- `setKey(provider, name, body)` adds a key or replaces its credential. Meadow checks the credential with the provider first.
- `updateKey(provider, name, body)` renames a key, switches it off with `disabled`, or changes `allowed_models` or `position`. The credential stays. A key cannot move to another project.
- `verifyKey(provider, name)` checks one key with the provider again. `deleteKey(provider, name)` removes it, and the keys after it move up. A `daytona` or `modal` key with machines still on it throws `ConflictError` with `code` `provider_key_in_use`: disable it with `updateKey` and delete it once they have ended.
- `reorder(provider, names)` takes every key name of the provider, once each, in the order to try them.
- `provider` is one of 44 names: 29 model providers and 18 machine providers, with `munito`, `sail` and `openrelay` in both.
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
for await (const machine of client.machines.list({ status: "running" })) {
  console.log(machine.id);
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

Lists the API returns in one page (`networks.list`, `busChannels.list`, `busChannels.listMessages`, `egressSecrets.list`, `machineSecrets.list`, `projects.list`, `providerKeys.list`, `providerKeys.listModalEnvironments`, `agentCredentials.list`, `agentProfiles.list`, `userAPIKeys.list`, `members.list`, `invites.list`, `projects.listMembers`) work the same way.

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

Each carries `status`, `type`, `code`, `param`, `message`, `requestID`, `details`, `attempts`, `headers` and `body`. Branch on `status` and `code`. `message` is the server's message alone. `String(err)` gives the class, the status, the code, the server's message and the request id, the same text the Python and Go SDKs give after the class name: `NotFoundError: 404 machine_not_found: no such machine (request_id: req_123)`. The code or the request id is left out when the answer had none, and an empty message reads `(no message)`. When the error has `details`, such as `excluded` on a 400 `no_eligible_provider`, the text shows them as JSON before the request id: `BadRequestError: 400 no_eligible_provider: no provider in the route can serve this request: ... details: {"excluded":[...]} (request_id: req_123)`. The first line of `err.stack`, and so of `console.log(err)` and an uncaught error, shows the same text. The codes are listed in [Errors](https://docs.usemeadow.ai/reference/errors).

```ts
import { ConflictError } from "meadow-node";

try {
  await machine.exec("true");
} catch (err) {
  if (err instanceof ConflictError && err.code === "machine_not_running") {
    console.log("the machine ended", err.requestID);
  } else {
    throw err;
  }
}
```

A machine that ends as `failed` throws `MachineFailedError`, from `create`, `createBatch` and `waitRunning`. It extends `MeadowError` and carries `machineId`, `code` (the machine's `failure_reason`), `requestID` (the `x-request-id` of the answer that showed the failure) and `attempts`. After `createBatch` it also carries `startedMachineIds`, the copies that did start, which you should delete when you do not want them. `String(err)` reads `MachineFailedError: machine mch_... failed: image_pull_failed (request id req_...): daytona: <attempt detail>`.

```ts
import { MachineFailedError } from "meadow-node";

try {
  await client.machines.create({ image: "python:3.12-slim", wait: true });
} catch (err) {
  if (err instanceof MachineFailedError) console.log(err.code, err.requestID, err.attempts);
  else throw err;
}
```

A 403 with `code` `feature_disabled` is a `FeatureDisabledError`, a subclass of `PermissionDeniedError`. Its `feature` is the key of the flag that is off for the account or project, such as `provider-blaxel` or `sandbox-always-on`. `client.keys.getCurrent()` returns every flag in `features`, so you can check one first.

When no response came back the error is `APIConnectionError`, or `APITimeoutError` for a timeout. Aborting your `signal` throws `APIUserAbortError`. A body that is not valid JSON throws `InvalidResponseError`, and a response over its size limit `ResponseTooLargeError`. Every error the SDK throws extends `MeadowError`.

## Retries

- Every call is sent at most 3 times: the first send and 2 retries. `maxRetries` changes it.
- A 429 is retried for every call, after the `retry-after` the server sent, or with exponential backoff and jitter (0.5 seconds doubled per try, at most 60). A `retry-after` above 60 seconds is not waited for: the error is thrown.
- A 5xx, a timeout or a lost connection is retried for calls that are safe to repeat. Running a command, writing stdin, a desktop input, taking a snapshot, creating or registering an image, creating a project, rotating a project's webhook secret, minting a key, rotating a key, creating or accepting an invite and an access request are sent once.
- A 503 with `error.code` `server_restarting` or `database_unavailable` and `x-should-retry: true` is retried for every call.
- A connection that could not be opened is retried for every call.
- Machine, volume, snapshot, image, project and key creates, key rotations and background commands carry an `Idempotency-Key`: a random UUID unless you pass `idempotencyKey`. The same value goes with each retry, so a retry cannot start a second machine. An `Idempotency-Key` in a call's `headers` counts as yours: no UUID replaces it, and the call is retried as with `idempotencyKey`. A client with a session token sends one only when you pass one.

## Timeouts

A call may take 60 seconds unless you set `timeout`, on the client or on the call. One deadline covers the whole call: every attempt, the waits between them and the body read. A blocking `exec` waits its `timeout_seconds` (600 by default) plus 30 seconds, and a create with `wait` its `wait_timeout_seconds` plus 30. File transfers wait 10 minutes. Once a stream's headers arrived, its deadline ends: an `execStream` body may then pause for its `timeout_seconds` plus 30 seconds between chunks, and a download stream for the runtime's own limit, 300 seconds on Node.js. A call past its deadline throws `APITimeoutError`. A `timeout` must be from 1 to 2147483647 milliseconds (about 24.8 days), the longest a timer runs. Anything else, such as `0`, `Infinity` or a server wait that adds up to more, throws `MeadowError` before a request.

`waitRunning({ timeout, interval, signal })` polls every `interval` (1 second) for at most `timeout` (5 minutes). Each poll may take only the time left, and the pause before the next poll is cut to the time left. When the time runs out it throws `MeadowError` "The machine was still creating when the wait ended." (naming the last status it read), and never reports a machine as running after that. `snapshots.waitReady` works the same way, for at most 10 minutes by default. A snapshot with `wait: true` waits its `wait_timeout_seconds` (600 by default) plus 30 seconds.

## Request IDs

Every object a call returns carries `_request_id`: Meadow's id for that request, from the `x-request-id` header, or `null` when the answer had none. A list page has it (`page._request_id`), and so does a `Machine`, updated by `refresh`, `waitRunning`, `pause` and `resume`. The array `createBatch` returns has it too, and so does each copy in it. A streamed command has it too (`stream._request_id`). An error carries the same id as `requestID`. Quote the id to support. It is not enumerable, so `JSON.stringify` and `console.log` leave it out.

```ts
const key = await client.keys.getCurrent();
console.log(key._request_id); // "req_..."
```

Calls that return nothing (`delete` on a key, `uploadFile`, `sendDesktopInput`), bytes (`downloadFile`, `getDesktopScreen`) or a stream (`downloadFileStream`) have no object to carry it.

## Security

- Redirects are never followed, because every request carries your key. A 3xx answer throws `APIStatusError`. Its message names only the scheme, host and port of `Location`, or says the location is unreadable, and it is sanitized like the error fields below.
- `console.log(client)`, `util.inspect(client)` and `JSON.stringify(client)` show the key or session token as `[redacted]` and only the origin (scheme, host and port) of the base URL. Stream objects hold no key.
- Every response passes one boundary that protects it at any depth, machine labels and pages included. Fields that carry a credential are readable (`key.secret`) and left out of `JSON.stringify`, `console.log` and `util.inspect`, which show `[redacted]`:
  - `secret` on `keys.create` and `keys.rotate`, typed `CreatedKey` and `RotatedKey`
  - `webhook_secret` on projects
  - `username` and `private_key` on `machines.createSSHAccess`
  - `url` and `headers` on `machines.getPortAccess` and `machines.publishPort`
  - `url`, `websocket_url` and `ticket` on `machines.getDesktopStream`
  - `secret`, `webhook_secret`, `private_key`, `password`, `credentials` and `ticket` at any depth of any response
  - `stdout` and `stderr` of a command, and the `data` of a streamed `stdout` or `stderr` event, which print as their length.

  Copy a field out explicitly to store it. The response holds the secret: do not log what you copy.
- An error's `message`, `type`, `code`, `param` and `requestID` are sanitized. Anything that is not a string is dropped. Your key or session token, every string of 8 or more characters the request sent, and anything shaped like a key or a private key become `[redacted]`. The strings a request sent are its JSON body fields at any depth (provider credentials, registry passwords, env values, commands), its header values other than `Accept` and `Content-Type`, and its query values. A secret the request did not send is caught only when it has one of those shapes. Control characters are escaped as `\uXXXX`. The server's message is cut at 500 characters before it goes into `message`, and the other fields at 128. `error.body`, `error.headers` and `error.attempts` are raw and not sanitized. They are not enumerable, so printing the error leaves them out. A `MachineFailedError`'s text, `machineId`, `code` and `requestID` are sanitized the same way, with the strings its create sent; its `attempts`, `machine` and `items` are raw and not enumerable.
- A connection error or a timeout (`APIConnectionError`, `APITimeoutError`) has a fixed message by kind: "Connection failed.", "Connection reset." or "Request timed out." ("The stream connection failed." and "The download failed." for a body read). It never holds text from the failure. The error from `fetch`, which can carry request details, is not the standard `cause`: read it with `error.rawCause()`. A request body the SDK cannot read, such as a `Blob` whose file went away, throws `RequestBodyError` before anything is sent, with the raw failure behind `rawCause()`. Aborting your `signal`, also during `waitRunning`'s wait between polls, throws `APIUserAbortError`, never your signal's own reason. A body that is not valid JSON throws `InvalidResponseError`, which does not quote the body.
- A JSON response larger than `maxResponseBytes` (32 MiB), counted after decompression while reading, and a file larger than `maxDownloadBytes` (2 GiB), throw `ResponseTooLargeError` and close the connection. A download or stream read that fails is an `APIConnectionError`, with the raw failure behind `rawCause()`.
- Ids that go into a URL path must be 1 to 256 characters of letters, digits, `.`, `_`, `:` and `-`, and not `.` or `..`, and a port must be an integer from 1 to 65535. Anything else throws `MeadowError` before a request is sent. The error names the parameter and never repeats the value. A wait that runs out of time says "the machine" without its id; `MachineFailedError` names the id the server sent, sanitized. Each id is checked as given, then percent-encoded once.
- A streamed command ends with `ExecStreamError` when the server sends a line over 1 MiB, an event over 4 MiB, or an `exit` event without an integer `exit_code` from 0 to 255. An error answer is read up to 1 MiB.

## API reference

| Group | Methods |
| --- | --- |
| `client.machines` | `create`, `createBatch`, `previewRoute`, `list`, `get`, `status`, `update`, `delete`, `pause`, `resume`, `recover`, `fork`, `snapshot`, `exec`, `execBackground`, `execStream`, `getExec`, `killExec`, `writeStdin`, `runCode`, `uploadFile`, `downloadFile`, `downloadFileStream`, `listFiles`, `statFile`, `deleteFile`, `moveFile`, `makeDirectory`, `getPortAccess`, `publishPort`, `unpublishPort`, `createSSHAccess`, `revokeSSHAccess`, `attachAgentSignIn`, `logs`, `metrics`, `reloadVolumes`, `getDesktopScreen`, `getDesktopStream`, `sendDesktopInput`, `desktopActions`, `waitRunning` |
| `client.snapshots` | `list`, `get`, `delete`, `waitReady` |
| `client.volumes` | `create`, `list`, `get`, `delete` |
| `client.networks` | `create`, `list`, `get`, `delete` |
| `client.busChannels` | `create`, `list`, `delete`, `postMessage`, `listMessages` |
| `client.egressSecrets` | `list`, `set`, `delete` |
| `client.machineSecrets` | `list`, `set`, `delete`, `attach` |
| `client.providers` | `list`, `get` |
| `client.images` | `create`, `register`, `list`, `get`, `delete`, `createBuildContext` |
| `client.projects` | `create`, `list`, `get`, `update`, `delete`, `listMembers`, `addMember`, `removeMember` |
| `client.keys` | `create`, `list`, `get`, `getCurrent`, `update`, `rotate`, `revoke`. `limit` caps all spend; `model_limit` and `machine_limit` cap each kind inside it |
| `client.providerKeys` | `list`, `set`, `verify`, `delete` for a provider's first key; `setKey`, `updateKey`, `verifyKey`, `deleteKey` for one key by name; `reorder`; `listModalEnvironments` |
| `client.agentCredentials` | `list`, `put`, `rename`, `delete` |
| `client.agentProfiles` | `list`, `create`, `get`, `update`, `delete` |
| `client.userAPIKeys` | `list`, `set`, `delete` |
| `client.agentLogins` | `start`, `get`, `cancel`, `submitCode` (session token) |
| `client.usage` | `get`, `listRequests`, `getGeneration`, `getPricing`, `getRetention` |
| `client.budgets` | `get`, `set`, `delete` for the account budget; `getProject`, `setProject`, `deleteProject` for a project's |
| `client.auditLogs` | `list` |
| `client.members` | `list`, `update`, `remove` (session token) |
| `client.invites` | `list`, `create`, `resend`, `revoke`, `accept` (session token); `getLink` (no key) |
| `client.me` | `get`, `getPreferences`, `setPreferences` (session token) |
| `client.accessRequests` | `create` (no key) |

Every method has TSDoc, which your editor shows. `machines.previewRoute(body)` takes the body of `create` and shows the providers a create would try, in order, without creating anything or calling a provider. `providerKeys.verify(provider)` checks a stored provider credential again. The method names are the same in the Python and Go SDKs, in each language's casing: `client.machines.createSSHAccess` here is `client.machines.create_ssh_access` in Python and `client.Machines.CreateSSHAccess` in Go.

The API has more operations than these, such as sidecars, desktop recordings, file search and provider tools. `test/coverage.test.ts` lists the ones this SDK does not wrap yet.

Request and response objects use the API's field names, such as `timeout_seconds` and `exit_code`. Their types come from the OpenAPI spec and are exported: `MachineData`, `MachineCreate`, `ExecResult`, `Image`, `Key` and the rest. The full set is the `components` type.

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
