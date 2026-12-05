# Changelog

All notable changes to this package are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Generated from the Meadow API spec at commit `6cee86475a80e74a99b2e51672732d5c9bd261ff`.

### Added

- `sandbox.files` and `client.sandboxes.files`: every file operation of a sandbox. `write`, `read`, `readText`, `readStream`, `list` (paged), `stat`, `mkdir`, `move`, `copy`, `delete`, `chmod`, `setPermissions`, `symlink`, `search`, `searchContents`, `find`, `replace`, `readMany`, `writeMany`, `signLink`, `revokeLinks` and `watch`. The operations behind a feature flag say so in their TSDoc. A signed link's `url`, `ticket` and `header` never print.
- `files.watch(path)` returns a `FileWatch` that yields `ready`, `created`, `modified`, `deleted` and `end` events, and throws `FileWatchError` on an `error` event.
- `client.sandboxes.ports`: `get`, `publish`, `unpublish` and `listForExec`. A `Sandbox` has `getPort`, `publishPort` and `unpublishPort`.
- `client.models`: `list`, `get`, `listGemini` and `getGemini`, and `openAIBaseURL()`, `anthropicBaseURL()` and `googleBaseURL()` to point the OpenAI, Anthropic and Google SDKs at Meadow.
- `exec(command, { check: true })` throws `ExecError`, with `exitCode`, `timedOut`, `stdout` and `stderr`, when the command exits with a code other than 0 or times out. Its message names only the exit code.
- `execStream` takes `onStdout`, `onStderr` and `check`. `ExecStream.wait()` reads the stream to the end and returns `{ exit_code, timed_out }`.
- `hint` and `docsURL` on `APIStatusError`, from `error.hint` and `error.docs_url` when the API sends them. The error text shows them. A `docs_url` that is not `https` is dropped.
- `StreamError`, the base class of `ExecStreamError` and `FileWatchError`.
- The other new operations of the spec: `sandboxes.recover`, `fork`, `getMetrics`, `getLogs`, `attachExec`, `revokeSSHAccess`, `reloadVolumes`, `mountSnapshot`, `unmountSnapshot`, `createMCPToken`, `runCode` and the code contexts, the desktop info, windows and accessibility calls, desktop recordings; `client.sandboxes.sidecars`; `volumes.fork`; `providers.getAccount` and the provider template calls; `images.getBuildLogs`; `providerKeys.setZDR` and `deleteZDR`; and the new groups `client.networks`, `client.egressSecrets`, `client.mcpSecrets` and `client.providerWebhooks`.
- New sandbox fields: `provider_secrets`, `bucket_mounts`, `workload_identity`, `sidecars`, `mcp_servers`, `persistent_storage` and `paused_delete_at` (with `status_reason` `spend_limit`).
- New key fields and filter: `keys.list` takes `source` (`api` or `playground`); `keys.create` and `keys.update` take `spend_headers`, `tool_hold` and `limit_action` `"pause_sandboxes"`; `Key` adds `source`, `limit_reserved`, `limit_available`, `tool_hold_effect` and `zdr_stored_objects`.
- Usage and webhook additions: `usage.listRequests` takes `outcome`; `UsageRequest` and `Generation` add `outcome`, `attempts_detail`, `committed_early`, `last_provider_status` and `provider_key_name`; `UsageTotals` adds cut and cancelled counts; `Project` adds `zdr_stored_objects`; exported types `KeySpendLimitEvent` (`key.spend_limit_exceeded`), `CallOutcome`, `AttemptTrailEntry` and `ZDRStoredObjects`.
- `npm run check:generated` fails when `src/generated/schema.ts` differs from a fresh generation from `openapi.yaml`. `scripts/test` and CI run it.
- `test/coverage.test.ts` names every spec operation that has no SDK method, and fails when the list and the gaps differ.

### Changed

- `openapi.yaml` keeps the model catalog reads of the Models tag (`listModels`, `getModel`, `listGeminiModels`, `getGeminiModel`). Model calls stay out.
- `uploadFile`, `downloadFile` and `downloadFileStream` are now the same as `files.write`, `files.read` and `files.readStream`, and `getPortAccess` the same as `ports.get`. They keep working.

### Fixed

- The spec import drops a recording note on an example even when the note holds a parenthesis.
- `providers.list()` is tested against the spec's own example response.

## [0.2.0] - 2026-12-04

Generated from the Meadow API spec at commit `530b30529136a925a8bd489a0a44d28ffaf57547`.

### Added

- Pause and resume: `sandboxes.pause(id)` and `sandboxes.resume(id)`, also `pause()` and `resume()` on a `Sandbox`, for a sandbox created with `capabilities: ["pause"]`.
- Snapshots: `sandboxes.snapshot(id, { memory, end_sandbox, name, ttl_seconds, wait })`, also on a `Sandbox`; `snapshots.list`, `get` and `delete`; and `snapshots.waitReady(id)`, which waits until a snapshot is `ready`. Start a sandbox from one with `snapshot_id`.
- `sandboxes.createBatch({ count, ... })` starts 1 to 20 copies in one call and returns one `Sandbox` per copy.
- Volumes: `volumes.create`, `list`, `get` and `delete`, and `volumes: [{ id, path, read_only }]` on `create`, `createBatch` and `previewRoute`.
- The desktop: `sandboxes.getDesktopScreen(id)` returns a PNG, `sandboxes.sendDesktopInput(id, input)` sends a click, drag, scroll, text or key press, and `sandboxes.getDesktopStream(id, { ttl_seconds, view_only })` returns a short-lived link to watch or take over the live desktop. All three are also on a `Sandbox`. The link's `url` and `websocket_url` are readable but never printed.
- `providers.list()` and `providers.get(provider)`: each sandbox provider's configurations, capabilities, egress price, and whether the project has a usable key for it.
- Agent sign-ins: `agentCredentials.list`, `put(agent, { credential, name })` and `delete(agent, { name })`. `create` takes `agent` and `agent_sign_in`.
- `images.register({ builds: [{ provider, provider_image_ref }] })` registers an image that already exists at a provider.
- `providerKeys.listModalEnvironments({ token_id, token_secret })` lists the Modal environments a Modal token can see.
- `invites.resend(inviteId)` emails an open invite again. An `Invite` has `email_status`, `email_sent_at` and `email_error`.
- `create` and `previewRoute` take `capabilities` (such as `pause`, `desktop` or `always_on`), `isolation`, `os`, `reservation` for macOS, a top-level `gpu`, and `provider.ignore` and `provider.options`. A create with no image starts the provider's default image.
- New fields on a sandbox: `image`, `gpu`, `billing`, `paused_at`, `snapshot_id`, `volumes`, `capabilities`, `isolation`, `os`, `region`, `agent`, `agent_sign_in`, `timeout_seconds`, `idle_timeout_seconds`, `network_usage`, `always_on`, `status_reason` and `always_on_window`. `cost` has `egress_cost`.
- `keys.getCurrent()` returns `features` (every feature flag and whether it is on) and `account_id`. `me.get()` returns `account_id` and `features`.
- `default_output_cap` and `max_egress_gb` on key and project creates and updates; `null` on an update clears them. `max_always_on_sandboxes` on projects.
- `usage.get()` reports `egress_bytes`, `ingress_bytes`, `egress_cost` and `unknown_network_records` per sandbox provider.
- `SandboxFailedError`, with `sandboxId`, `code` (the `failure_reason`), `requestID`, `attempts`, `spendCode`, and after `createBatch` `startedSandboxIds`.
- `FeatureDisabledError`, a `PermissionDeniedError` for a 403 `feature_disabled`, with `feature`, the key of the flag that is off.
- `details` on every status error, such as `excluded` on a 400 `no_eligible_provider`. The error text shows it.
- `ProviderKey` has `project_id`, and `providerKeys.set` and `setKey` take it. Project routing has `format_conversion`.
- Sandbox provider names `e2b`, `blaxel`, `vercel`, `instabox`, `boat` and `primeintellect`.

### Breaking

- `sandboxes.create` throws `SandboxFailedError` when the sandbox it gets back is `failed`. Before, it returned the failed sandbox.
- `waitRunning` throws `SandboxFailedError` when the sandbox becomes `failed`, in place of a plain `MeadowError`.
- A provider key belongs to one project. The provider key calls act on the project in context: the API key's own project, or for a session token the project in the `x-meadow-project` header, which a session token must now send.
- `updateKey` no longer moves a key to other projects. Store the credential in the other project with `setKey`.
- `providerKeys.delete` and `deleteKey` throw `ConflictError` with `code` `provider_key_in_use` while a sandbox runs on the key.

### Changed

- `waitRunning` keeps waiting on a status it does not know, where it threw before, and its timeout message names the last status it saw. It still stops on `paused`, `terminating` and `terminated`.
- A blocking `exec` with no `timeout_seconds` waits 630 seconds, and `execStream` may pause 630 seconds between chunks. Both were 90. Meadow ends such a command after 600 seconds.

### Deprecated

- `project_ids` on provider keys. Send and read `project_id`.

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
