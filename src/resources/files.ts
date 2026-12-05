import { bufferedBytes } from "../body.js";
import { type Core, type RequestOptions, type WithRequestID, requestIDOf, withRequestID } from "../core.js";
import { FileWatch } from "../file-watch.js";
import { pathId, pathSegment } from "../ids.js";
import { cursorList, type PagePromise, withCursor } from "../pagination.js";
import { protect } from "../protect.js";
import { FILE_TRANSFER_TIMEOUT_MS } from "./timeouts.js";
import type {
  FileBulkReadResponse,
  FileBulkWriteRequest,
  FileBulkWriteResponse,
  FileContentSearchResult,
  FileEntry,
  FileFindRequest,
  FileFindResult,
  FileLink,
  FileLinkRequest,
  FileLinkRevocation,
  FileListParams,
  FilePermissionsRequest,
  FileReplaceRequest,
  FileReplaceResult,
  FileSearchRequest,
  FileSearchResult,
} from "../types.js";

/** Options of a file upload or download, on top of the per-call options. */
export interface FileOptions extends RequestOptions {
  /** `tar`: the body is a tar archive, unpacked into (or packed from) the directory at `path`. */
  archive?: "tar";
  /** For downloads only: the most bytes to read. Defaults to the client's `maxDownloadBytes` (2 GiB). An upload ignores it. */
  maxBytes?: number;
}

/** The bytes a file write takes. */
export type FileContent = string | Uint8Array | ArrayBuffer | Blob;

/** `overwrite` for `move`, `copy` and `symlink`. */
export interface OverwriteOptions extends RequestOptions {
  /** Replace what is already at the destination. Off by default: the call then fails with `ConflictError`. */
  overwrite?: boolean;
}

/** `recursive` for `delete`. */
export interface DeleteFileOptions extends RequestOptions {
  /** Delete a directory and everything in it. */
  recursive?: boolean;
}

/** `limit` for `searchContents`. */
export interface SearchContentsOptions extends RequestOptions {
  /** The most matches to return. */
  limit?: number;
}

/** `idle_timeout_seconds` for `watch`. */
export interface WatchOptions extends RequestOptions {
  /** End the watch after this many seconds with no change. */
  idle_timeout_seconds?: number;
}

/** A signed link's bearer fields, which never print. */
const LINK_FIELDS = ["url", "ticket", "header"];

/**
 * `/v1/sandboxes/{id}/files`: every file operation on a sandbox. Reach it
 * as `client.sandboxes.files`, or as `sandbox.files` without the id.
 *
 * `read`, `readText`, `readStream` and `write` work on every sandbox. The
 * other operations are newer and sit behind feature flags that may be off
 * for the account: each says which. While its flag is off, a call throws
 * `FeatureDisabledError` (403 `feature_disabled`).
 */
export class Files {
  readonly #core: Core;

  /** The client builds this group. Use `client.sandboxes.files` or `sandbox.files`. */
  constructor(core: Core) {
    this.#core = core;
  }

  #path(sandboxId: string): { sandbox_id: string } {
    return { sandbox_id: pathId(sandboxId, "sandboxId") };
  }

  /**
   * Writes a file, or with `archive: "tar"` unpacks a tar archive into a
   * directory. The call may take 10 minutes unless `timeout` is set. Safe to
   * repeat.
   *
   * @example
   * ```ts
   * await sandbox.files.write("/work/data.csv", await readFile("data.csv"));
   * ```
   */
  async write(sandboxId: string, path: string, content: FileContent, options: FileOptions = {}): Promise<void> {
    // maxBytes limits a download; it is taken out so it is not sent on.
    const { archive, maxBytes: _downloadOnly, ...rest } = options;
    void _downloadOnly;
    const req = this.#core.request("PUT", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, {
      query: { path, archive },
      body: content as BodyInit,
      contentType: "application/octet-stream",
    });
    await this.#core.send(req, { ...rest, timeout: rest.timeout ?? FILE_TRANSFER_TIMEOUT_MS, safe: true });
  }

  /**
   * Reads a file, or with `archive: "tar"` a directory as a tar archive, into
   * memory. The call may take 10 minutes unless `timeout` is set. Safe to
   * repeat. For a large file use `readStream`.
   *
   * @throws {ResponseTooLargeError} When the file is larger than `maxBytes`.
   */
  async read(sandboxId: string, path: string, options: FileOptions = {}): Promise<Uint8Array> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, { query: { path, archive } });
    const response = await this.#core.send(req, {
      ...rest,
      timeout: rest.timeout ?? FILE_TRANSFER_TIMEOUT_MS,
      safe: true,
      maxBytes: maxBytes ?? this.#core.maxDownloadBytes,
      headers: { Accept: "application/octet-stream, application/json", ...rest.headers },
    });
    return bufferedBytes(response);
  }

  /** Reads a file into memory and decodes it as UTF-8. See `read`. */
  async readText(sandboxId: string, path: string, options: Omit<FileOptions, "archive"> = {}): Promise<string> {
    return new TextDecoder().decode(await this.read(sandboxId, path, options));
  }

  /**
   * Reads a file, or with `archive: "tar"` a directory as a tar archive, as a
   * web `ReadableStream` that is not buffered. The stream has no timeout once
   * its headers arrived. Cancel the stream, or abort `signal`, to close the
   * connection.
   */
  async readStream(sandboxId: string, path: string, options: FileOptions = {}): Promise<ReadableStream<Uint8Array>> {
    const { archive, maxBytes, ...rest } = options;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files`, { query: { path, archive } });
    const response = await this.#core.send(req, {
      ...rest,
      safe: true,
      stream: true,
      maxBytes: maxBytes ?? this.#core.maxDownloadBytes,
      phase: "download",
      headers: { Accept: "application/octet-stream, application/json", ...rest.headers },
    });
    return response.body ?? new ReadableStream<Uint8Array>({ start: (c) => c.close() });
  }

  /**
   * Lists a directory, sorted by name. Await it for one page, or iterate it
   * with `for await` for every entry. The `sandbox-file-ops` feature may be
   * off for the account.
   */
  list(sandboxId: string, path: string, params: FileListParams = {}, options: RequestOptions = {}): PagePromise<FileEntry> {
    const sandbox = this.#path(sandboxId);
    return cursorList(params.cursor, async (cursor) => {
      const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/files/list", {
        params: { path: sandbox, query: { ...withCursor(params, cursor), path } },
        fetch: this.#core.fetchFor({ ...options, safe: true }),
      });
      return { ...data!, _request_id: requestIDOf(data) };
    });
  }

  /** Reads one entry: its type, size, mode and modification time. The `sandbox-file-ops` feature may be off for the account. */
  async stat(sandboxId: string, path: string, options: RequestOptions = {}): Promise<WithRequestID<FileEntry>> {
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/files/stat", {
      params: { path: this.#path(sandboxId), query: { path } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Makes a directory and any parents it needs. Safe to repeat. The `sandbox-file-ops` feature may be off for the account. */
  async mkdir(sandboxId: string, path: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/mkdir", {
      params: { path: this.#path(sandboxId), query: { path } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /** Moves or renames a file or directory. Sent once on a 5xx. The `sandbox-file-ops` feature may be off for the account. */
  async move(sandboxId: string, path: string, to: string, options: OverwriteOptions = {}): Promise<void> {
    const { overwrite, ...rest } = options;
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/move", {
      params: { path: this.#path(sandboxId), query: { path, to, overwrite } },
      fetch: this.#core.fetchFor({ ...rest, safe: false }),
    });
  }

  /** Copies a file or directory. Sent once on a 5xx. The `sandbox-file-extras` feature may be off for the account. */
  async copy(sandboxId: string, path: string, to: string, options: OverwriteOptions = {}): Promise<void> {
    const { overwrite, ...rest } = options;
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/copy", {
      params: { path: this.#path(sandboxId) },
      body: { path, to, ...(overwrite !== undefined && { overwrite }) },
      fetch: this.#core.fetchFor({ ...rest, safe: false }),
    });
  }

  /** Deletes a file, or with `recursive: true` a directory. Safe to repeat. The `sandbox-file-ops` feature may be off for the account. */
  async delete(sandboxId: string, path: string, options: DeleteFileOptions = {}): Promise<void> {
    const { recursive, ...rest } = options;
    await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}/files", {
      params: { path: this.#path(sandboxId), query: { path, recursive } },
      fetch: this.#core.fetchFor({ ...rest, safe: true }),
    });
  }

  /** Sets a file's mode, such as `"0755"`. Safe to repeat. The `sandbox-file-ops-extras` feature may be off for the account. */
  async chmod(sandboxId: string, path: string, mode: string, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/chmod", {
      params: { path: this.#path(sandboxId), query: { path, mode } },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /** Sets a file's mode, owner and group. Safe to repeat. The `sandbox-file-extras` feature may be off for the account. */
  async setPermissions(sandboxId: string, body: FilePermissionsRequest, options: RequestOptions = {}): Promise<void> {
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/permissions", {
      params: { path: this.#path(sandboxId) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
  }

  /** Makes a symbolic link at `path` that points to `target`. The `sandbox-file-extras` feature may be off for the account. */
  async symlink(sandboxId: string, path: string, target: string, options: OverwriteOptions = {}): Promise<void> {
    const { overwrite, ...rest } = options;
    await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/symlink", {
      params: { path: this.#path(sandboxId) },
      body: { path, target, ...(overwrite !== undefined && { overwrite }) },
      fetch: this.#core.fetchFor({ ...rest, safe: false }),
    });
  }

  /** Finds the lines that hold `query` in the files under `path`. The `sandbox-file-ops-extras` feature may be off for the account. */
  async searchContents(sandboxId: string, path: string, query: string, options: SearchContentsOptions = {}): Promise<WithRequestID<FileContentSearchResult>> {
    const { limit, ...rest } = options;
    const { data } = await this.#core.api.GET("/v1/sandboxes/{sandbox_id}/files/search", {
      params: { path: this.#path(sandboxId), query: { path, query, limit } },
      fetch: this.#core.fetchFor({ ...rest, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Finds files by name under a directory. The `sandbox-file-extras` feature may be off for the account. */
  async search(sandboxId: string, body: FileSearchRequest, options: RequestOptions = {}): Promise<WithRequestID<FileSearchResult>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/search", {
      params: { path: this.#path(sandboxId) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Finds text in files, with lines of context. The `sandbox-file-extras` feature may be off for the account. */
  async find(sandboxId: string, body: FileFindRequest, options: RequestOptions = {}): Promise<WithRequestID<FileFindResult>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/find", {
      params: { path: this.#path(sandboxId) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Replaces text in a list of files. Sent once on a 5xx. The `sandbox-file-extras` feature may be off for the account. */
  async replace(sandboxId: string, body: FileReplaceRequest, options: RequestOptions = {}): Promise<WithRequestID<FileReplaceResult>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/replace", {
      params: { path: this.#path(sandboxId) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: false }),
    });
    return withRequestID(data!);
  }

  /** Writes several files in one call. Safe to repeat. The `sandbox-file-extras` feature may be off for the account. */
  async writeMany(sandboxId: string, body: FileBulkWriteRequest, options: RequestOptions = {}): Promise<WithRequestID<FileBulkWriteResponse>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/bulk-write", {
      params: { path: this.#path(sandboxId) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /** Reads several files in one call. The `sandbox-file-extras` feature may be off for the account. */
  async readMany(sandboxId: string, paths: string[], options: RequestOptions = {}): Promise<WithRequestID<FileBulkReadResponse>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/bulk-read", {
      params: { path: this.#path(sandboxId) },
      body: { paths },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * A short-lived signed link that reads or writes one file without a key.
   * The link is a bearer credential: `url`, `ticket` and `header` are
   * readable fields that do not print. The `sandbox-signed-file-urls`
   * feature may be off for the account.
   */
  async signLink(sandboxId: string, body: FileLinkRequest, options: RequestOptions = {}): Promise<WithRequestID<FileLink>> {
    const { data } = await this.#core.api.POST("/v1/sandboxes/{sandbox_id}/files/sign", {
      params: { path: this.#path(sandboxId) },
      body,
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(protect(data!, LINK_FIELDS));
  }

  /** Revokes every signed link of the sandbox. Safe to repeat. */
  async revokeLinks(sandboxId: string, options: RequestOptions = {}): Promise<WithRequestID<FileLinkRevocation>> {
    const { data } = await this.#core.api.DELETE("/v1/sandboxes/{sandbox_id}/files/sign", {
      params: { path: this.#path(sandboxId) },
      fetch: this.#core.fetchFor({ ...options, safe: true }),
    });
    return withRequestID(data!);
  }

  /**
   * Watches one directory and yields each entry that is created, modified
   * or deleted. Subdirectories are not watched. The `sandbox-file-watch`
   * feature may be off for the account.
   *
   * @returns A `FileWatch` to iterate with `for await`.
   */
  async watch(sandboxId: string, path: string, options: WatchOptions = {}): Promise<FileWatch> {
    const { idle_timeout_seconds, ...rest } = options;
    const controller = new AbortController();
    const signal = rest.signal ? AbortSignal.any([rest.signal, controller.signal]) : controller.signal;
    const req = this.#core.request("GET", `/v1/sandboxes/${pathSegment(sandboxId, "sandboxId")}/files/watch`, {
      query: { path, idle_timeout_seconds },
    });
    const response = await this.#core.send(req, {
      ...rest,
      signal,
      safe: true,
      stream: true,
      headers: { Accept: "text/event-stream", ...rest.headers },
    });
    return new FileWatch(response, controller, this.#core.sentSecrets(req.url, undefined, rest), signal);
  }
}

/**
 * The file operations of one sandbox: `sandbox.files`. Each method is the
 * `client.sandboxes.files` method of the same name with this sandbox's id.
 *
 * @example
 * ```ts
 * await sandbox.files.write("/work/hello.txt", "hello\n");
 * console.log(await sandbox.files.readText("/work/hello.txt"));
 * ```
 */
export class SandboxFiles {
  readonly #files: Files;
  readonly #id: string;

  /** `Sandbox` builds this. Use `sandbox.files`. */
  constructor(files: Files, sandboxId: string) {
    this.#files = files;
    this.#id = sandboxId;
  }

  /** Writes a file, or unpacks a tar archive. See `Files.write`. */
  write(path: string, content: FileContent, options?: FileOptions): Promise<void> {
    return this.#files.write(this.#id, path, content, options);
  }
  /** Reads a file into memory. See `Files.read`. */
  read(path: string, options?: FileOptions): Promise<Uint8Array> {
    return this.#files.read(this.#id, path, options);
  }
  /** Reads a file as UTF-8 text. See `Files.readText`. */
  readText(path: string, options?: Omit<FileOptions, "archive">): Promise<string> {
    return this.#files.readText(this.#id, path, options);
  }
  /** Reads a file as a stream. See `Files.readStream`. */
  readStream(path: string, options?: FileOptions): Promise<ReadableStream<Uint8Array>> {
    return this.#files.readStream(this.#id, path, options);
  }
  /** Lists a directory. See `Files.list`. */
  list(path: string, params?: FileListParams, options?: RequestOptions): PagePromise<FileEntry> {
    return this.#files.list(this.#id, path, params, options);
  }
  /** Reads one entry. See `Files.stat`. */
  stat(path: string, options?: RequestOptions): Promise<WithRequestID<FileEntry>> {
    return this.#files.stat(this.#id, path, options);
  }
  /** Makes a directory. See `Files.mkdir`. */
  mkdir(path: string, options?: RequestOptions): Promise<void> {
    return this.#files.mkdir(this.#id, path, options);
  }
  /** Moves a file or directory. See `Files.move`. */
  move(path: string, to: string, options?: OverwriteOptions): Promise<void> {
    return this.#files.move(this.#id, path, to, options);
  }
  /** Copies a file or directory. See `Files.copy`. */
  copy(path: string, to: string, options?: OverwriteOptions): Promise<void> {
    return this.#files.copy(this.#id, path, to, options);
  }
  /** Deletes a file or directory. See `Files.delete`. */
  delete(path: string, options?: DeleteFileOptions): Promise<void> {
    return this.#files.delete(this.#id, path, options);
  }
  /** Sets a file's mode. See `Files.chmod`. */
  chmod(path: string, mode: string, options?: RequestOptions): Promise<void> {
    return this.#files.chmod(this.#id, path, mode, options);
  }
  /** Sets a file's mode, owner and group. See `Files.setPermissions`. */
  setPermissions(body: FilePermissionsRequest, options?: RequestOptions): Promise<void> {
    return this.#files.setPermissions(this.#id, body, options);
  }
  /** Makes a symbolic link. See `Files.symlink`. */
  symlink(path: string, target: string, options?: OverwriteOptions): Promise<void> {
    return this.#files.symlink(this.#id, path, target, options);
  }
  /** Finds lines that hold some text. See `Files.searchContents`. */
  searchContents(path: string, query: string, options?: SearchContentsOptions): Promise<WithRequestID<FileContentSearchResult>> {
    return this.#files.searchContents(this.#id, path, query, options);
  }
  /** Finds files by name. See `Files.search`. */
  search(body: FileSearchRequest, options?: RequestOptions): Promise<WithRequestID<FileSearchResult>> {
    return this.#files.search(this.#id, body, options);
  }
  /** Finds text in files. See `Files.find`. */
  find(body: FileFindRequest, options?: RequestOptions): Promise<WithRequestID<FileFindResult>> {
    return this.#files.find(this.#id, body, options);
  }
  /** Replaces text in files. See `Files.replace`. */
  replace(body: FileReplaceRequest, options?: RequestOptions): Promise<WithRequestID<FileReplaceResult>> {
    return this.#files.replace(this.#id, body, options);
  }
  /** Writes several files. See `Files.writeMany`. */
  writeMany(body: FileBulkWriteRequest, options?: RequestOptions): Promise<WithRequestID<FileBulkWriteResponse>> {
    return this.#files.writeMany(this.#id, body, options);
  }
  /** Reads several files. See `Files.readMany`. */
  readMany(paths: string[], options?: RequestOptions): Promise<WithRequestID<FileBulkReadResponse>> {
    return this.#files.readMany(this.#id, paths, options);
  }
  /** A signed link to one file. See `Files.signLink`. */
  signLink(body: FileLinkRequest, options?: RequestOptions): Promise<WithRequestID<FileLink>> {
    return this.#files.signLink(this.#id, body, options);
  }
  /** Revokes every signed link. See `Files.revokeLinks`. */
  revokeLinks(options?: RequestOptions): Promise<WithRequestID<FileLinkRevocation>> {
    return this.#files.revokeLinks(this.#id, options);
  }
  /** Watches a directory. See `Files.watch`. */
  watch(path: string, options?: WatchOptions): Promise<FileWatch> {
    return this.#files.watch(this.#id, path, options);
  }
}
