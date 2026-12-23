# Changelog

All notable changes to this package are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.7] - 2026-12-22

Generated from the Meadow API spec at commit `c3b23efa` (OpenAPI `1.0.0`).

### Added

- `client.busChannels` wraps project bus channels: `create`, `list`, `delete` (`DELETE /v1/bus/channels/{channel}`), `postMessage` and `listMessages`.
- `client.agentProfiles` wraps personal multi-harness agent profiles: `list`, `create`, `get`, `update` and `delete`. `machines.create` now accepts `profile`.
- `client.userAPIKeys` wraps personal model provider API keys: `list`, `set` and `delete`.
- `client.agentCredentials.rename(agent, name, body)` renames a stored user-level agent sign-in in place (`PATCH /v1/agent-credentials/{agent}/{name}`). `agentCredentials.put` now sends once on a 5xx when `create_only` or `expected_updated_at` is set.
- `client.agentLogins` wraps user-level coding agent sign-in flows: `start`, `get`, `cancel` and `submitCode` (session token).
- `machines.list({ active_only: true })` filters for active non-terminal machines, and `keys.list({ project_id })` filters keys by project.

### Changed

- Updated OpenAPI specification to Meadow GA `1.0.0` and removed leftover private beta wording from `accessRequests` documentation.

## [0.4.6] - 2026-12-17

Generated from the Meadow API spec at commit `0b15cadd`.

### Added

- Use `machine.update({ extend_by_seconds: 60 })` to add a minute. Each successful call adds time again. Use `timeout_seconds` to set a fixed total.
- Machine handles now expose `failure_summary`, `agent_sign_in_pools`, `webhook_signed`, `auto_extend_while_active` and `expiring_warning_seconds`.
- Generated types now cover machine inboxes, bus channels, agent sign-ins and project logins.

## [0.4.5] - 2026-12-16

Generated from the Meadow API spec at commit `42e9fa53`.

### Changed

- Synced generated OpenAPI types in `src/generated/schema.ts` with Meadow `42e9fa53`, including `DELETE /v1/byoc/pairings/{pairing_id}` (`cancelBYOCPairing`), interactive BYOC attachment fields (`BYOCHardware`, `BYOCReview`, `pending_reviews`, interactive session polling fields), and updated BYOC routing and sidecar/queue constraints.
- Clarified BYOC host placement in `README.md` and `Machines.create` docstrings: bare `isolation: "host"` can still route to paid cloud providers, targeting only enrolled BYOC hosts requires `provider: { only: ["byoc"] }` with `isolation: "host"`, and paid cloud overflow requires an ordered `provider.order` list with `provider.options.byoc.mode: "owned_first"`.
- Updated desktop and desktop stream docstrings in `src/resources/machines.ts` and `README.md` to reflect multi-provider desktop support (including Daytona Linux and macOS, InstaBox Firecracker Linux, E2B, Blaxel, Boat, Agent 37, Kernel, and Munito) and verified `desktopActions` examples use `{ type: "text", text: "hello" }`.

### Fixed

- Narrowed `PROVENANCE` in `scripts/import_spec.py` and `test/spec-examples.test.ts` so `shortened` matches example recording notes (`shortened)`, `shortened,`, `, shortened`) without rejecting schema descriptions such as `available_until`.

## [0.4.4] - 2026-12-16

Generated from the Meadow API spec at commit `07145d899978dd7007f93ea7cb5cd12ba9d0554e`.

### Added

- `Machine.resumed_at` exposes when a paused machine was last resumed (`resumed_at` on `Machine` in OpenAPI).
- Documented `host` isolation and separated 24-hour reserved macOS lease consent (`allow_reserved_lease` / `reservation`) from per-second hosted macOS providers and enrolled BYOC Macs in `README.md`.
- Synced generated OpenAPI types in `src/generated/schema.ts` for `POST /v1/projects/{project_id}/ci/oauth-nonces/consume` and `CreateCIInstallationRequest` proof requirements.

## [0.4.3] - 2026-12-15

Generated from the Meadow API spec at commit `ec5e510f190d660ddbbfa12ed918f31eee8c3a29`.

### Added

- Project budget notification channel updates: `client.budgets.updateProjectNotificationChannel(projectId, body)` wraps `PATCH /v1/projects/{project_id}/budget/notification-channel`, exports `BudgetNotificationChannelPatch`, and returns `Budget`.
- `AlertEventPreference.unavailable_reason` alongside the `unavailable` `AlertDeliveryState` value to explain why an alert channel cannot deliver yet.
- Updated generated OpenAPI types in `components` and `operations` for `CreateCIInstallationRequest` (`github_user_token` and `github_oauth_code`), updated `DesktopStream` multi-replica takeover and `view_only` behavior, and `MachineRouting` explicit-only provider guidance.

## [0.4.2] - 2026-12-15

Generated from the Meadow API spec at commit `dff5ba81ad4c361a1d92233921e4acbc6779bed4`.

### Added

- `ProviderSlug` now lists all 53 active providers (26 machine providers), adding `lambda`, `beam`, and `modalmodelapis` across machine routing, images, skipped providers, and key `allowed_machine_providers`.
- Project alert preferences: `client.projects.getAlertPreferences(projectId)` and `client.projects.setAlertPreferences(projectId, body)` wrap `GET` and `PUT /v1/projects/{project_id}/alert-preferences` and export `ProjectAlertPreferences`, `ProjectAlertPreferencesWrite`, `AlertChannels`, `AlertDestinations`, `AlertEventPreference`, `AlertOverride`, `AlertEventType`, `AlertCategory`, `AlertStage`, and `AlertDeliveryState`.
- `MachineMetricsParams` now includes `cached_only` to read cached control-plane pressure and metrics state without calling the provider or running a guest script.
- Updated generated OpenAPI types in `components` and `operations` for `SubmitMachineAgentLoginCodeRequest`, `DesktopInputConflict` (`desktop_human_in_control` 409 responses), and updated desktop stream kinds (`meadow_proxy` and `novnc_page`).

### Fixed

- `scripts/import_spec.py` now parses OpenAPI 3.1 YAML with YAML 1.2 boolean rules so unquoted string enum values like `off` in `AlertDeliveryState` stay strings instead of becoming `false`.

## [0.4.1] - 2026-12-15

Generated from the Meadow API spec at commit `5259129209f735b716d460394ee4a9de1bb0e44a`.

### Added

- `ProviderSlug` now lists all 50 active providers (24 machine providers), adding `aws`, `gcp`, and `runpod` across machine routing, images, skipped providers, and key `allowed_machine_providers`.
- Passive machine status: `client.machines.status(machineId)` and `machine.getStatus()` call `GET /v1/machines/{machine_id}/status` and return `MachineStatusSnapshot` without touching idle activity or calling the provider.
- Exported `MachineStatusSnapshot` and `MachineResourcePressure` types, with `MachineMetrics.resource_pressure` for advisory memory and disk pressure readings.
- Updated generated OpenAPI types in `components` and `operations` for `Me.self_serve_eligible`, `SelfServeWorkspace`, `CIJob.size` (`gpu`, `macos`), `CIProviderPolicy.allow_reserved_lease`, and the documented `400 unsupported` batch response on `POST /v1/machines/{machine_id}/steer`.

## [0.4.0] - 2026-12-15

Generated from the Meadow API spec at commit `414073c707520b24abf98fe0413afa35bf884f87`.

### Added

- `ProviderSlug` now lists 47 providers, adding `boxd`, `byoc`, and `digitalocean`.
- `MachineCreate` now accepts `model_access` (`MachineModelAccess`), `ttl_seconds`, `no_auto_stop`, `environment`, `no_env`, `auto_extend_on_prompt`, `queue_timeout_seconds`, `private_owner_only`, and `allow_reserved_lease`.
- `Resources` now accepts a `size` preset, and `MachineRouting` accepts `all_enabled`. `MachineRouteCandidate` adds `gpu` (`MachineRouteGPU`) and `reserved_period_seconds` for GPU and macOS routing.
- `Machine` copies and types the 9 new API fields: `model_access_key_id`, `environment_id`, `no_env`, `auto_extend_on_prompt`, `private_owner_only`, `owner_user_id`, `queue_expires_at`, `queue_reason`, and `poll_after_seconds`.
- `MachineStatus` adds `"queued"`, and failure reasons add `"queue_timeout"` and `"queue_admission_refused"` for the opt-in capacity queue. `waitRunning` keeps polling while a machine is `"queued"`.
- Generated OpenAPI types in `components` and `operations` for machine connections, machine environments, agent conversations and steer/interrupt calls, private agent logins, CI installations/jobs/caches, and BYOC nodes and pairings.
- `protect()` and error detail redaction now hide `channel_ticket`, `client_grant`, `guest_grant`, `device_code`, `start_auth_nonce`, and `proof_signature`.

### Not yet wrapped

- Machine connections, machine environments, agent conversations/steer/interrupt/events, private agent logins, CI installations/jobs/caches, BYOC pairings/nodes/agent routes, and dashboard-only machine routes, in addition to the operations already listed in `test/coverage.test.ts`. The types for all of them are in `components` and `operations`.

## [0.3.0] - 2026-12-14

Generated from the Meadow API spec at commit `445ad5ad5510d81c4804839d185c441df3742f7f`.

### Changed

- The API renamed sandboxes to machines, and this release follows it with no aliases. `client.sandboxes` is `client.machines`, `Sandbox` is `Machine`, `Sandboxes` is `Machines`, `SandboxFailedError` is `MachineFailedError` (with `machineId` and `startedMachineIds`), and `SandboxData` is `MachineData`. Every other `Sandbox*` type is now `Machine*`. Calls go to `/v1/machines`, and ids start with `mch_`.
- Fields follow the API: `provider_machine_id`, `end_machine` on a snapshot, `machine_id` on `snapshots.list`, and `max_machines` and `max_always_on_machines` on keys and projects.

### Added

- On `client.machines` and on a `Machine`: `attachAgentSignIn`, `fork`, `recover`, `logs`, `metrics`, `reloadVolumes`, `publishPort`, `unpublishPort`, `revokeSSHAccess`, `listFiles`, `statFile`, `deleteFile`, `moveFile`, `makeDirectory`, `runCode` and `desktopActions`.
- `create` takes `agents`, one to three coding agents (`codex`, `claude-code`, `antigravity`) signed in side by side.
- `client.networks` (`create`, `list`, `get`, `delete`) for private networks, and `private_network_id` on `create`.
- `client.egressSecrets` (`list`, `set`, `delete`), and `egress_secrets` on `create`.
- `client.machineSecrets` (`list`, `set`, `delete`, `attach`) for storing encrypted environment variable and file secrets and attaching them to running machines, plus `machine_secrets` on `MachineCreate` and `Machine`.
- `idle_timeout_seconds` on `MachineUpdate` (`machines.update` and `machine.update`) to change or clear a machine's idle timeout.
- `model_limit` and `machine_limit` on `keys.create` and `keys.update`: separate spend caps for model calls and for machines, inside `limit`.
- `KeyScope` type derived from `KeyCreate["scopes"]`, including `"machine_secrets"`.
- `setup_needed` on `CurrentUser` (`me.get()`).
- `ProviderSlug` names all 44 providers: 29 model providers and 18 machine providers, with `munito`, `sail` and `openrelay` in both.
- New fields on a machine: `object`, `agents`, `paused_delete_at`, `provider_secrets`, `bucket_mounts`, `workload_identity`, `sidecars`, `mcp_servers` and `persistent_storage`.

### Fixed

- Redact `DesktopStream.ticket` (and any `ticket` field in responses or formatted error details) so bearer tickets stay readable without printing in `util.inspect`, `console.log`, `JSON.stringify` or error text.
- Update documentation links in `README.md` to `/machines/*`, `/models/*`, `/dashboard/*`, `/reference/*` and `/cookbooks/overview`.

### Not yet wrapped

- The API also has sidecars, desktop recordings and accessibility calls, code contexts, file search, bulk and link calls, snapshot mounts, MCP secrets, provider templates, StarSling tools, E2B webhooks, playground keys and health checks. `test/coverage.test.ts` lists each one. The types for all of them are in `components` and `operations`.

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
