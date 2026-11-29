# Changelog

All notable changes to this package are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-11-29

The first preview. It is installed from GitHub and is not on the npm registry yet. Generated from the Meadow API spec at commit `1b00893e661856762a4caf275f3d6818f58bca90`.

### Added

- A `Meadow` client for sandboxes, images, projects, keys, provider keys, usage, budgets and the audit log, generated from the OpenAPI spec with openapi-typescript and openapi-fetch.
- ES module and CommonJS builds, each with its own type declarations. Source maps hold their sources.
- `_request_id` on every object a call returns, on list pages and on `Sandbox`, from the `x-request-id` header.
- A User-Agent that names the SDK version, the runtime and its version, the OS and the architecture.
- Redirects are never followed, the base URL must use https (http only for loopback or with `allowInsecureHttp`), the client never prints its key, and error messages are cut at 500 characters with key-shaped text redacted.
- Response fields that carry a credential (`secret`, `webhook_secret`, the SSH `username` and `private_key`, port access `url` and `headers`) are readable but never printed or serialized, and command output prints as its length. Path ids are checked before a request, streams are bounded and close when the loop ends early, and an image create or a webhook secret rotation is sent once on a 5xx.
- JSON responses and downloads have size limits (`maxResponseBytes`, `maxDownloadBytes`), `downloadFileStream` streams a file without buffering, and connection errors keep the raw `fetch` error behind `rawCause()`.
- Retries, one timeout per call, idempotency keys, typed errors, cursor pagination, streamed command output and a `Sandbox` object that `await using` deletes. `waitRunning` bounds every poll and pause by its own `timeout`.
- Node.js 22 or newer, and TypeScript 5.7 or newer for the declarations.

### Changed before the first release

The Python, Node and Go SDKs now use the same name for each operation. These changes have no deprecated aliases, because no version was released before them.

- `sandboxes.createSsh` is now `sandboxes.createSshAccess`.
- `images.uploadBuildContext` is now `images.createBuildContext`.
- `keys.current` is now `keys.getCurrent`.
- A project's budget has its own methods: `budgets.getProject(projectId)`, `budgets.putProject(projectId, body)` and `budgets.deleteProject(projectId)`. `budgets.get`, `put` and `delete` act on the account budget only and no longer take `{ projectId }`.
- `sandboxes.retrieve` is removed. Use `sandboxes.get`, which returns a `Sandbox` with every field of the API object.
- A streamed command's events name their kind in `event`, as the API's stream does: `{ event: "stdout", data }`, `{ event: "stderr", data }` and `{ event: "exit", exit_code, timed_out }`. The field was `type`.
- `ExecStream.requestID` is removed. Use `stream._request_id`, the name every other returned object uses.
- `APIConnectionTimeoutError` is now `APITimeoutError`, the name the Python SDK uses. It is still a subclass of `APIConnectionError`.
- The message of a status error holds the status, the code, the server's message and the request id, as in the Python and Go SDKs: `404 sandbox_not_found: no such sandbox (request_id: req_123)`.
- The package exports only its error classes and types from the errors module. Internal helpers such as `sanitize` are no longer exported.
- Node.js 20 is no longer supported: it reached its end of life in April 2026. `engines.node` is `>=22`.
- A JSON answer over `maxResponseBytes` aborts the request, so the connection closes on Node.js 22.0 too, where cancelling the body alone left it open.
- The README quickstart creates the smallest sandbox (1 CPU, 1024 MB) and lists the API operations the SDK does not cover yet.
