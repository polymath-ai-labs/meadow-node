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
- Node.js 20.4.0 or newer, and TypeScript 5.7 or newer for the declarations.
