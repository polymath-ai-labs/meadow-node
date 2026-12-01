# Meadow Node.js SDK

The Node.js SDK for the [Meadow API](https://docs.usemeadow.ai): sandboxes, images, projects, keys, provider keys, usage, budgets, the audit log, and the people and invites of an account. It covers every operation of the API outside the model calls. It is written in TypeScript and works from ES modules and CommonJS.

Model calls do not need this SDK. Meadow speaks the OpenAI and Anthropic formats, so keep the official `openai` and `@anthropic-ai/sdk` packages and set their base URL to Meadow. See [Use your existing tools](https://docs.usemeadow.ai/call-models/use-your-existing-tools).

Documentation: https://docs.usemeadow.ai. API reference: https://docs.usemeadow.ai/reference/api-reference.

## Install

```bash
npm install meadow-node
```

Needs Node.js 22 or newer. See [Supported versions](#supported-versions).

## Quickstart

Set your key. The account needs a sandbox vendor key stored first: see [Provider keys](https://docs.usemeadow.ai/set-up-your-account/provider-keys).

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

await sandbox.uploadFile("/tmp/hello.txt", "hello from my machine\n");
console.log(new TextDecoder().decode(await sandbox.downloadFile("/tmp/hello.txt")));
// `await using` deletes the sandbox when this module ends.
```

Run it:

```bash
node quickstart.mts                                # Node.js 24 or newer
npx --yes tsx@4.23.15 quickstart.mts               # Node.js 22
```

It prints `0`, the Python version and `hello from the sandbox`, then `hello from my machine`, then deletes the sandbox. When the sandbox fails to start, `exec` throws `ConflictError`, and `sandbox.status` and `sandbox.failure_reason` say why. Node.js 24 runs TypeScript files and `await using` itself; early 24 releases print an "experimental" warning for type stripping, which you can ignore. Node.js 22 needs a TypeScript runner such as `tsx`. Without `await using` (plain JavaScript on Node.js 22), call `await sandbox.delete()` in a `finally` block.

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

`client.sandboxes.create` returns a `Sandbox`: the API object's fields plus `exec`, `execBackground`, `execStream`, `uploadFile`, `downloadFile`, `downloadFileStream`, `refresh`, `waitRunning` and `delete`. See [Sandboxes](https://docs.usemeadow.ai/run-sandboxes/sandboxes) and [Running commands](https://docs.usemeadow.ai/run-sandboxes/running-commands).

- A string command runs through `sh -c`. An array runs as given: `sandbox.exec(["python", "/work/run.py"], { cwd: "/work" })`.
- `exec` waits for the command to exit and gives it `timeout_seconds` (default 60) plus 30 seconds. A non-zero exit code is not an error.
- `execBackground` returns at once with an exec id. Read the output with `client.sandboxes.getExec(sandbox.id, exec.id, { stdout_offset, stderr_offset, wait_seconds })`.
- `create` without `wait: true` returns the sandbox in `creating`. `sandbox.waitRunning()` polls until it runs.
- `delete` returns `null` when the sandbox is gone, or the sandbox in `terminating` when the vendor is slow.
- `downloadFile` reads the whole file into memory. `downloadFileStream` returns a web `ReadableStream` that is not buffered:

```ts
import { createWriteStream } from "node:fs";
import { Writable } from "node:stream";

const stream = await sandbox.downloadFileStream("/work", { archive: "tar" });
await stream.pipeTo(Writable.toWeb(createWriteStream("work.tar")));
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

## Provider keys

Meadow calls vendors with credentials you store. A provider key belongs to one project, and a project holds up to 10 keys of each provider, tried in `position` order. A new project starts with no provider key. A new key belongs to the project in context: the API key's own project, or for a session token the project in the `x-meadow-project` header, which every provider key call but `list` and `copy` needs (set it in `defaultHeaders` or a call's `headers`). `project_id` may name that same project, and must when there is none. `project_ids`, a list of one, is the older form and is deprecated. A sandbox or image keeps the key that made it. `providerKeys.list()` returns one entry per key, sorted by provider and then by `position`, without the credentials.

- `set`, `verify` and `delete` act on a vendor's first key (position 1). `set` names the key `default` when it creates it.
- `setKey(provider, name, body)` adds a key or replaces its credential. Meadow checks the credential with the vendor first.
- `updateKey(provider, name, body)` renames a key, switches it off with `disabled`, or changes `allowed_models` or `position`. The credential stays. A key cannot move to another project.
- `verifyKey(provider, name)` checks one key with the vendor again. `deleteKey(provider, name)` removes it, and the keys after it move up. A `daytona` or `modal` key with sandboxes still on it throws `ConflictError` with `code` `provider_key_in_use`: disable it with `updateKey` and delete it once they have ended.
- `reorder(provider, names)` takes every key name of the vendor, once each, in the order to try them.
- `copy(projectId, { key_ids })` copies keys of other projects into a project, as new keys of that project. It needs a session token of an `owner` or `admin`.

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

Lists the API returns in one page (`projects.list`, `providerKeys.list`, `members.list`, `invites.list`, `projects.listMembers`) work the same way.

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

Each carries `status`, `type`, `code`, `param`, `message`, `requestID`, `attempts`, `headers` and `body`. Branch on `status` and `code`. `message` is the server's message alone. `String(err)` gives the class, the status, the code, the server's message and the request id, the same text the Python and Go SDKs give after the class name: `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`. The code or the request id is left out when the answer had none, and an empty message reads `(no message)`. The first line of `err.stack`, and so of `console.log(err)` and an uncaught error, shows the same text. The codes are listed in [Errors](https://docs.usemeadow.ai/reference/errors).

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

When no response came back the error is `APIConnectionError`, or `APITimeoutError` for a timeout. Aborting your `signal` throws `APIUserAbortError`. A body that is not valid JSON throws `InvalidResponseError`, and a response over its size limit `ResponseTooLargeError`. Every error the SDK throws extends `MeadowError`.

## Retries

- Every call is sent at most 3 times: the first send and 2 retries. `maxRetries` changes it.
- A 429 is retried for every call, after the `retry-after` the server sent, or with exponential backoff and jitter (0.5 seconds doubled per try, at most 60). A `retry-after` above 60 seconds is not waited for: the error is thrown.
- A 5xx, a timeout or a lost connection is retried for calls that are safe to repeat. Running a command, writing stdin, creating an image, creating a project, rotating a project's webhook secret, minting a key, rotating a key, creating or accepting an invite and an access request are sent once.
- A 503 with `error.code` `server_restarting` or `database_unavailable` and `x-should-retry: true` is retried for every call.
- A connection that could not be opened is retried for every call.
- Sandbox, image, project and key creates, key rotations and background commands carry an `Idempotency-Key`: a random UUID unless you pass `idempotencyKey`. The same value goes with each retry, so a retry cannot start a second sandbox. An `Idempotency-Key` in a call's `headers` counts as yours: no UUID replaces it, and the call is retried as with `idempotencyKey`. A client with a session token sends one only when you pass one.

## Timeouts

A call may take 60 seconds unless you set `timeout`, on the client or on the call. One deadline covers the whole call: every attempt, the waits between them and the body read. A blocking `exec` waits its `timeout_seconds` plus 30 seconds, and a create with `wait` its `wait_timeout_seconds` plus 30. File transfers wait 10 minutes. Once a stream's headers arrived, its deadline ends: an `execStream` body may then pause for its `timeout_seconds` plus 30 seconds between chunks, and a download stream for the runtime's own limit, 300 seconds on Node.js. A call past its deadline throws `APITimeoutError`. A `timeout` must be from 1 to 2147483647 milliseconds (about 24.8 days), the longest a timer runs. Anything else, such as `0`, `Infinity` or a server wait that adds up to more, throws `MeadowError` before a request.

`waitRunning({ timeout, interval, signal })` polls every `interval` (1 second) for at most `timeout` (5 minutes). Each poll may take only the time left, and the pause before the next poll is cut to the time left. When the time runs out it throws `MeadowError` "The sandbox was still creating when the wait ended.", and never reports a sandbox as running after that.

## Request IDs

Every object a call returns carries `_request_id`: Meadow's id for that request, from the `x-request-id` header, or `null` when the answer had none. A list page has it (`page._request_id`), and so does a `Sandbox`, updated by `refresh` and `waitRunning`. A streamed command has it too (`stream._request_id`). An error carries the same id as `requestID`. Quote the id to support. It is not enumerable, so `JSON.stringify` and `console.log` leave it out.

```ts
const key = await client.keys.getCurrent();
console.log(key._request_id); // "req_..."
```

Calls that return nothing (`delete` on a key, `uploadFile`), bytes (`downloadFile`) or a stream (`downloadFileStream`) have no object to carry it.

## Security

- Redirects are never followed, because every request carries your key. A 3xx answer throws `APIStatusError`. Its message names only the scheme, host and port of `Location`, or says the location is unreadable, and it is sanitized like the error fields below.
- `console.log(client)`, `util.inspect(client)` and `JSON.stringify(client)` show the key or session token as `[redacted]` and only the origin (scheme, host and port) of the base URL. Stream objects hold no key.
- Every response passes one boundary that protects it at any depth, sandbox labels and pages included. Fields that carry a credential are readable (`key.secret`) and left out of `JSON.stringify`, `console.log` and `util.inspect`, which show `[redacted]`:
  - `secret` on `keys.create` and `keys.rotate`, typed `CreatedKey` and `RotatedKey`
  - `webhook_secret` on projects
  - `username` and `private_key` on `sandboxes.createSSHAccess`
  - `url` and `headers` on `sandboxes.getPortAccess`
  - `secret`, `webhook_secret`, `private_key`, `password` and `credentials` at any depth of any response
  - `stdout` and `stderr` of a command, and the `data` of a streamed `stdout` or `stderr` event, which print as their length.

  Copy a field out explicitly to store it. The response holds the secret: do not log what you copy.
- An error's `message`, `type`, `code`, `param` and `requestID` are sanitized. Anything that is not a string is dropped. Your key or session token, every string of 8 or more characters the request sent, and anything shaped like a key or a private key become `[redacted]`. The strings a request sent are its JSON body fields at any depth (provider credentials, registry passwords, env values, commands), its header values other than `Accept` and `Content-Type`, and its query values. A secret the request did not send is caught only when it has one of those shapes. Control characters are escaped as `\uXXXX`. The server's message is cut at 500 characters before it goes into `message`, and the other fields at 128. `error.body`, `error.headers` and `error.attempts` are raw and not sanitized. They are not enumerable, so printing the error leaves them out.
- A connection error or a timeout (`APIConnectionError`, `APITimeoutError`) has a fixed message by kind: "Connection failed.", "Connection reset." or "Request timed out." ("The stream connection failed." and "The download failed." for a body read). It never holds text from the failure. The error from `fetch`, which can carry request details, is not the standard `cause`: read it with `error.rawCause()`. A request body the SDK cannot read, such as a `Blob` whose file went away, throws `RequestBodyError` before anything is sent, with the raw failure behind `rawCause()`. Aborting your `signal`, also during `waitRunning`'s wait between polls, throws `APIUserAbortError`, never your signal's own reason. A body that is not valid JSON throws `InvalidResponseError`, which does not quote the body.
- A JSON response larger than `maxResponseBytes` (32 MiB), counted after decompression while reading, and a file larger than `maxDownloadBytes` (2 GiB), throw `ResponseTooLargeError` and close the connection. A download or stream read that fails is an `APIConnectionError`, with the raw failure behind `rawCause()`.
- Ids that go into a URL path must be 1 to 256 characters of letters, digits, `.`, `_`, `:` and `-`, and not `.` or `..`, and a port must be an integer from 1 to 65535. Anything else throws `MeadowError` before a request is sent. The error names the parameter and never repeats the value, and a failed sandbox wait says "the sandbox" without its id. Each id is checked as given, then percent-encoded once.
- A streamed command ends with `ExecStreamError` when the server sends a line over 1 MiB, an event over 4 MiB, or an `exit` event without an integer `exit_code` from 0 to 255. An error answer is read up to 1 MiB.

## API reference

| Group | Methods |
| --- | --- |
| `client.sandboxes` | `create`, `previewRoute`, `list`, `get`, `update`, `delete`, `exec`, `execBackground`, `execStream`, `getExec`, `killExec`, `writeStdin`, `uploadFile`, `downloadFile`, `downloadFileStream`, `getPortAccess`, `createSSHAccess`, `waitRunning` |
| `client.images` | `create`, `list`, `get`, `delete`, `createBuildContext` |
| `client.projects` | `create`, `list`, `get`, `update`, `delete`, `listMembers`, `addMember`, `removeMember` |
| `client.keys` | `create`, `list`, `get`, `getCurrent`, `update`, `rotate`, `revoke` |
| `client.providerKeys` | `list`, `set`, `verify`, `delete` for a vendor's first key; `setKey`, `updateKey`, `verifyKey`, `deleteKey` for one key by name; `reorder`; `copy` (session token) |
| `client.usage` | `get`, `listRequests`, `getGeneration`, `getPricing`, `getRetention` |
| `client.budgets` | `get`, `set`, `delete` for the account budget; `getProject`, `setProject`, `deleteProject` for a project's |
| `client.auditLogs` | `list` |
| `client.members` | `list`, `update`, `remove` (session token) |
| `client.invites` | `list`, `create`, `resend`, `revoke`, `accept` (session token); `getLink` (no key) |
| `client.me` | `get`, `getPreferences`, `setPreferences` (session token) |
| `client.accessRequests` | `create` (no key) |

Every method has TSDoc, which your editor shows. `sandboxes.previewRoute(body)` takes the body of `create` and shows the vendors a create would try, in order, without creating anything or calling a vendor. `providerKeys.verify(provider)` checks a stored vendor credential again. The method names are the same in the Python and Go SDKs, in each language's casing: `client.sandboxes.createSSHAccess` here is `client.sandboxes.create_ssh_access` in Python and `client.Sandboxes.CreateSSHAccess` in Go.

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
