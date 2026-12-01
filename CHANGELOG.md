# Changelog

All notable changes to this package are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0] - 2026-12-01

Generated from the Meadow API spec at commit `cf878d5cc4f61e6dcbbc835722b8755e0f63724d`.

### Added

- `providerKeys.copy(projectId, { key_ids })` copies provider keys of other projects into a project, as new keys of that project, and returns the copies. It needs a session token of an `owner` or `admin`. It is sent once on a 5xx or a lost connection, since a repeat is refused.
- `invites.resend(inviteId)` emails an open invite again and returns the invite. It is sent once on a 5xx or a lost connection.
- `Invite` has `email_status`, `email_sent_at` and `email_error`: Meadow now emails an invite when it is made.
- `ProviderKey` has `project_id`, the one project the key belongs to. `set` and `setKey` take `project_id`.
- Project routing has `format_conversion` (`"on"` or `"off"`).
- The `ProviderKeyCopy` type, the body of `providerKeys.copy`.

### Changed

- A provider key belongs to one project. `set`, `setKey`, `updateKey`, `verify`, `verifyKey`, `delete`, `deleteKey` and `reorder` act on the keys of the project in context: the API key's own project, or for a session token the project in the `x-meadow-project` header, which a session token must now send on those calls (in `defaultHeaders` or a call's `headers`).
- `updateKey` no longer changes a key's projects. A key cannot move to another project: copy it with `providerKeys.copy`.
- `delete` and `deleteKey` throw `ConflictError` with `code` `provider_key_in_use` for a `daytona` or `modal` key that still has sandboxes on it.

### Deprecated

- `project_ids` on `ProviderKeyWrite`, `NamedProviderKeyWrite`, `ProviderKeyUpdate` and `ProviderKey`. Send and read `project_id` instead. A write with a list of more than one project is a 400.

## [0.1.0] - 2026-12-01

The first release. Generated from the Meadow API spec at commit `1dd391ad8189694d6c5b2b1a53199040f217a801`. It covers every operation of that spec outside the model calls, which keep the official OpenAI and Anthropic SDKs.

### Added

- A `Meadow` client with these groups: `sandboxes`, `images`, `projects`, `keys`, `providerKeys`, `usage`, `budgets`, `auditLogs`, `members`, `invites`, `me` and `accessRequests`. The types come from the OpenAPI spec through openapi-typescript, and requests go through openapi-fetch.
- The same method name for each operation as the Python and Go SDKs, in each language's casing, such as `sandboxes.createSSHAccess`, `sandboxes.getPortAccess`, `sandboxes.previewRoute`, `images.createBuildContext`, `keys.getCurrent`, `providerKeys.verify`, `usage.getPricing`, `projects.listMembers` and `invites.getLink`. A call that stores a whole resource is `set`, such as `budgets.set`, `providerKeys.set` and `me.setPreferences`. `usage.getGeneration(id)` reads one model call in OpenRouter's generation shape, by Meadow's request id or the provider's answer id, and returns the call itself, as the Python SDK does. A call from `getGeneration` and a record from `usage.listRequests` carry `error_code`, the error code of a refused or failed model call. Every provider holds up to 10 named keys, and a key serves only the projects in its `project_ids`: `providerKeys.setKey`, `updateKey`, `verifyKey` and `deleteKey` act on one key by name, `reorder` sets the order they are tried in, and `list` returns one entry per key. `providerKeys.set`, `verify` and `delete` act on a provider's first key. A project's budget has its own methods (`budgets.getProject`, `setProject`, `deleteProject`); `budgets.get`, `set` and `delete` act on the account.
- An API key (`apiKey` or `MEADOW_API_KEY`) or a signed-in person's session token (`sessionToken`), not both. The People calls need a session token. `usage.getPricing`, `invites.getLink` and `accessRequests.create` send no credential.
- Spaces, tabs and line breaks at either end of the key or session token are dropped, so a key read from a file with its trailing newline works. A key with a line break or a NUL inside it, or another character a header cannot carry, throws a `MeadowError` when the client is built. The message names where the key came from and never holds it. An empty `apiKey` or `sessionToken`, or one of only whitespace, throws a `MeadowError` that names that option.
- `defaultHeaders` and per-call `headers`, which may not set `Authorization`. A value that cannot be sent throws a `MeadowError` that names the header and not its value, before any request.
- ES module and CommonJS builds, each with its own type declarations. Source maps hold their sources.
- `_request_id` on every object a call returns, on list pages, on a streamed command and on `Sandbox`, from the `x-request-id` header.
- Status errors named as in the OpenAI SDK. `message` is the server's message; `String(err)` and the first line of `err.stack` read `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`, the same text as the Python and Go SDKs. A timeout is `APITimeoutError`. The package exports its error classes and types, not internal helpers.
- Retries (429 always, a 5xx or lost connection only for calls that are safe to repeat), one timeout per call that covers every attempt and body read, an `Idempotency-Key` on creates, key rotations and background commands (a random one under an API key, none of its own under a session token, and the caller's own when it passes `idempotencyKey` or an `Idempotency-Key` header), cursor pagination, and a `Sandbox` object that `await using` deletes. `waitRunning` waits 5 minutes and polls every second by default, and bounds every poll and pause by its own `timeout`.
- A `timeout`, on the client or on a call, is from 1 to 2147483647 ms. Anything else, such as `Infinity`, `NaN` or 0, throws a `MeadowError` that gives the range. The same check covers a timeout taken from a server wait, such as `timeout_seconds`, and the `timeout` and `interval` of `waitRunning`.
- A call may wait longer than the 300 seconds Node.js's `fetch` waits for headers or for the next body chunk, such as `images.create({ wait: true })`, which waits up to 630 seconds by default. Each request sets both limits from the call's own `timeout`, plus a second, on the runtime's global dispatcher, so a proxy or other dispatcher installed with `setGlobalDispatcher` still carries every call. An `execStream` body may pause for its `timeout_seconds`; a download stream keeps the dispatcher's own limit. A `fetch` passed in the client options keeps its own limits. undici's own header or body timeout ends a call as `APITimeoutError`.
- `ExecStream.abort()`, or aborting a call's `signal`, ends the call and closes its connection, also after a garbage collection.
- Streamed command output as `{ event: "stdout", data }`, `{ event: "stderr", data }` and `{ event: "exit", exit_code, timed_out }`, the API's field names.
- Redirects are never followed, the base URL must use https (http only for loopback or with `allowInsecureHttp`), the client never prints its key or session token, and error fields are cut and have key-shaped text and the values the request sent redacted.
- Response fields that carry a credential (`secret`, `webhook_secret`, the SSH `username` and `private_key`, port access `url` and `headers`) are readable but never printed or serialized, and command output prints as its length. Path ids are checked before a request. Streams are bounded and close when the loop ends early.
- JSON responses and downloads have size limits (`maxResponseBytes`, `maxDownloadBytes`). A JSON answer or a download stream over its limit, and an error body cut at 1 MiB, abort the request, so the connection closes. `downloadFileStream` streams a file without buffering. Connection errors keep the raw `fetch` error behind `rawCause()`.
- A User-Agent that names the SDK version, the runtime and its version, the OS and the architecture.
- Node.js 22 or newer, and TypeScript 5.7 or newer for the declarations.
