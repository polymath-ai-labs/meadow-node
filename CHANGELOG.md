# Changelog

All notable changes to this package are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- An empty `apiKey` or `sessionToken` option now throws a `MeadowError` that names that option. Before, both said that `MEADOW_API_KEY` was missing, even when it was set.

### Fixed

- An API key or session token with a line break, a NUL or another character a header cannot carry now throws a `MeadowError` when the client is built. The message names where the key came from and never holds it. Before, the first call failed with an error that held the key: a `TypeError` on file transfers and streams, and an `InvalidResponseError` whose `rawCause()` held it on other calls.
- A trailing newline now counts as a line break. Before, the request quietly dropped it. Trim a key you read from a file.
- A `defaultHeaders` or per-call `headers` value that cannot be sent now throws a `MeadowError` that names the header and not its value, before any request.
- A call that waits more than 5 minutes for its answer no longer fails at 300 seconds with `APIConnectionError`. Examples are `images.create({ wait: true })`, which waits up to 630 seconds by default, `exec` with a long `timeout_seconds`, and a sandbox create with a long wait. Node.js's `fetch` stops waiting for headers, or for the next body chunk, after 300 seconds. The client now sends through an undici Agent that sets both limits from the call's own `timeout`, and a streamed body has no limit. A `fetch` passed in the client options keeps its own limits.
- A call that waits more than 5 minutes for its answer no longer fails at 300 seconds with `APIConnectionError`. Examples are `images.create({ wait: true })`, which waits up to 630 seconds by default, `exec` with a long `timeout_seconds`, and a sandbox create with a long wait. Node.js's `fetch` stops waiting for headers, or for the next body chunk, after 300 seconds. Each request now sets both limits from the call's own `timeout`, plus a second, on the runtime's global dispatcher, so a proxy or other dispatcher installed with `setGlobalDispatcher` still carries every call. An `execStream` body may pause for its `timeout_seconds`; a download stream keeps the dispatcher's own limit. A `fetch` passed in the client options keeps its own limits.
- undici's own header or body timeout now ends a call as `APITimeoutError`, not `APIConnectionError`.
- `ExecStream.abort()`, or aborting a call's `signal`, now always ends the call and closes its connection. Before, a garbage collection while the call was open could cut the abort off: a stream then waited for the server, and a call waiting for headers waited until its timeout.
- A `timeout` of `Infinity`, `NaN`, 0 or less, or above 2147483647 ms, on the client or on a call, now throws a `MeadowError` that gives the valid range. Before, Node.js ran such a timer after 1 ms, so every call failed at once with `APITimeoutError`. The same check covers a timeout taken from a server wait, such as `timeout_seconds`, and the `timeout` and `interval` of `waitRunning`. An `interval` of 0 used to poll the API every millisecond. `waitRunning({ timeout: 0 })`, which ended the wait before any poll, now throws too.
- `images.createBuildContext` now returns the request's `_request_id`. It was always `null`.
- A download stream that passes `maxBytes`, and an error body cut at 1 MiB, now abort their request, so the connection closes. Before, only the reader was cancelled, and on Node.js 22.0 the connection kept reading the body.

## [0.1.0] - 2026-11-29

The first preview. Generated from the Meadow API spec at commit `dbceaeff887ccff0b3a421f200caecee9851d2a4`. It covers every operation of that spec outside the model calls, which keep the official OpenAI and Anthropic SDKs.

### Added

- A `Meadow` client with these groups: `sandboxes`, `images`, `projects`, `keys`, `providerKeys`, `usage`, `budgets`, `auditLogs`, `members`, `invites`, `me` and `accessRequests`. The types come from the OpenAPI spec through openapi-typescript, and requests go through openapi-fetch.
- The same method name for each operation as the Python and Go SDKs, in each language's casing, such as `sandboxes.createSshAccess`, `images.createBuildContext`, `keys.getCurrent`, `sandboxes.route`, `providerKeys.verify`, `usage.getPricing`, `projects.listMembers` and `invites.getLink`. A project's budget has its own methods (`budgets.getProject`, `putProject`, `deleteProject`); `budgets.get`, `put` and `delete` act on the account.
- An API key (`apiKey` or `MEADOW_API_KEY`) or a signed-in person's session token (`sessionToken`), not both. The People calls need a session token. `usage.getPricing`, `invites.getLink` and `accessRequests.create` send no credential.
- `defaultHeaders` and per-call `headers`, which may not set `Authorization`.
- ES module and CommonJS builds, each with its own type declarations. Source maps hold their sources.
- `_request_id` on every object a call returns, on list pages, on a streamed command and on `Sandbox`, from the `x-request-id` header.
- Status errors named as in the OpenAI SDK. `message` is the server's message; `String(err)` and the first line of `err.stack` read `NotFoundError: 404 sandbox_not_found: no such sandbox (request_id: req_123)`, the same text as the Python and Go SDKs. A timeout is `APITimeoutError`. The package exports its error classes and types, not internal helpers.
- Retries (429 always, a 5xx or lost connection only for calls that are safe to repeat), one timeout per call that covers every attempt and body read, an `Idempotency-Key` on creates, key rotations and background commands (a random one under an API key, none of its own under a session token, and the caller's own when it passes `idempotencyKey` or an `Idempotency-Key` header), cursor pagination, and a `Sandbox` object that `await using` deletes. `waitRunning` waits 5 minutes and polls every second by default, and bounds every poll and pause by its own `timeout`.
- Streamed command output as `{ event: "stdout", data }`, `{ event: "stderr", data }` and `{ event: "exit", exit_code, timed_out }`, the API's field names.
- Redirects are never followed, the base URL must use https (http only for loopback or with `allowInsecureHttp`), the client never prints its key or session token, and error fields are cut and have key-shaped text and the values the request sent redacted.
- Response fields that carry a credential (`secret`, `webhook_secret`, the SSH `username` and `private_key`, port access `url` and `headers`) are readable but never printed or serialized, and command output prints as its length. Path ids are checked before a request. Streams are bounded and close when the loop ends early.
- JSON responses and downloads have size limits (`maxResponseBytes`, `maxDownloadBytes`); a JSON answer over the limit aborts the request. `downloadFileStream` streams a file without buffering. Connection errors keep the raw `fetch` error behind `rawCause()`.
- A User-Agent that names the SDK version, the runtime and its version, the OS and the architecture.
- Node.js 22 or newer, and TypeScript 5.7 or newer for the declarations.
