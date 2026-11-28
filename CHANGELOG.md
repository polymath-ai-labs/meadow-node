# Changelog

All notable changes to this package are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - Unreleased

### Added

- The first preview: a `Meadow` client for sandboxes, images, projects, keys, provider keys, usage, budgets and the audit log, generated from the OpenAPI spec with openapi-typescript and openapi-fetch.
- Redirects are never followed, the base URL must use https (http only for loopback or with `allowInsecureHttp`), the client never prints its key, and error messages are cut at 500 characters with key-shaped text redacted.
- Response fields that carry a credential (`secret`, `webhook_secret`, the SSH `username` and `private_key`, port access `url` and `headers`) are readable but never printed or serialized, and command output prints as its length. Path ids are checked before a request, streams are bounded and close when the loop ends early, and an image create or a webhook secret rotation is sent once on a 5xx.
- Every response is protected at one boundary, streamed output events print as their length, JSON responses and downloads have size limits (`maxResponseBytes`, `maxDownloadBytes`), `downloadFileStream` streams a file without buffering, and connection errors keep the raw `fetch` error behind `rawCause()`.
- Retries, timeouts, idempotency keys, typed errors, cursor pagination, streamed command output and a `Sandbox` object that `await using` deletes.
