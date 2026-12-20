import { decodeBase64 } from "./base64.js";
import { SandboxBrowser } from "./browser.js";
import { SandboxCode } from "./code.js";
import { SandboxComputer } from "./computer.js";
import { type APIError, NeevError, errorFromSandboxBody, errorFromStatus } from "./errors.js";
import type { Dispatch } from "./http.js";
import { openLocalFile, writeBodyToFile } from "./local-files.js";
import { SandboxProcesses } from "./processes.js";
import { SandboxPty, type SandboxWebSocket, type WebSocketFactory } from "./pty.js";
import {
  type ChunkSource,
  MAX_SINGLE_WRITE_BYTES,
  UPLOAD_UNSUPPORTED,
  type UploadOptions,
  blobSource,
  bytesSource,
  resolveChunkSize,
  resumableUpload,
} from "./upload.js";

// Inputs needed to open a connection to a sandbox's runtime.
export interface SandboxConnectionOptions {
  // The sandbox's runtime base URL (Sandbox.connect_url).
  connectUrl: string;
  // Bearer API key; the connect_url host identifies the sandbox.
  apiKey: string;
  // Shared transport; the no-retry dispatch, since sandbox calls are not idempotent.
  dispatch: Dispatch;
  // WebSocket factory for interactive PTY sessions. When omitted, the runtime's global
  // WebSocket is used if present (it cannot send the auth header — provide one in Node).
  webSocket?: WebSocketFactory;
}

// A low-level request against the sandbox runtime, before body encoding/decoding.
interface SandboxRequest {
  method: "GET" | "POST" | "PATCH" | "HEAD" | "DELETE";
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  // Extra time on top of the client timeout before the response must start, for
  // calls the sandbox holds open (an exec's own timeout, a blocking wait).
  extendTimeoutMs?: number;
}

// Options for a file write.
export interface WriteFileOptions {
  // Working directory the path is resolved against, if relative.
  cwd?: string;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Result of a successful file write.
export interface WriteFileResult {
  bytesWritten: number;
}

// Options for downloading a sandbox file to the local disk.
export interface DownloadFileOptions {
  // Working directory the remote path is resolved against, if relative.
  cwd?: string;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Result of a successful download to the local disk.
export interface DownloadFileResult {
  bytesWritten: number;
}

// Options for a file read.
export interface ReadFileOptions {
  // Working directory the path is resolved against, if relative.
  cwd?: string;
  // First byte to return. Defaults to 0.
  offset?: number;
  // Most bytes to return. Defaults to the rest of the file.
  length?: number;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Options for listing a directory.
export interface ListFilesOptions {
  // Working directory the path is resolved against, if relative.
  cwd?: string;
  // Recurse into subdirectories. Defaults to false (server-side).
  recursive?: boolean;
  // Maximum number of entries to return.
  maxCount?: number;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// A single directory entry returned by `files.list`.
export interface FileEntry {
  name: string;
  type: "file" | "directory" | "symlink";
  // Path relative to the sandbox workspace root.
  path: string;
  size: number;
  // Raw Unix mode bits, including file-type bits; use `permissions` for the rwx view.
  mode: number;
  // 9-character rwx permission string (e.g. "rwxr-xr-x").
  permissions: string;
  // Last-modified timestamp (RFC3339).
  modifiedTime: string;
  // Target path when the entry is a symlink.
  symlinkTarget?: string;
}

// Options for stat/exists/mkdir/move — a path resolved against an optional cwd.
export interface FileOpOptions {
  // Working directory the path is resolved against, if relative.
  cwd?: string;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Options for removing a file or directory.
export interface RemoveFileOptions {
  // Working directory the path is resolved against, if relative.
  cwd?: string;
  // Remove a non-empty directory and its contents. Defaults to false (server-side).
  recursive?: boolean;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Options for watching a directory for changes.
export interface WatchFilesOptions {
  // Working directory the path is resolved against, if relative.
  cwd?: string;
  // Watch the whole subtree, including entries created later. Defaults to false.
  recursive?: boolean;
  // Stop the stream after this many milliseconds; the server clamps to its ceiling.
  // Omit to stream until the abort signal fires or the connection closes.
  timeoutMs?: number;
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// One filesystem change streamed by `files.watch`.
export interface WatchEvent {
  // The kind of change.
  type: "create" | "write" | "remove" | "rename" | "chmod";
  // Path of the changed entry, relative to the sandbox workspace root.
  path: string;
  // Metadata for the entry, when it still exists (absent on removal).
  entry?: FileEntry;
}

// Options for running a command in the sandbox.
export interface ExecOptions {
  // Arguments, when the command is given as a bare program name. Ignored if
  // `command` is already an argv array.
  args?: string[];
  // Working directory for the command.
  cwd?: string;
  // Extra environment variables, merged over the sandbox's environment.
  env?: Record<string, string>;
  // Wall-clock timeout in milliseconds; the server clamps to its ceiling.
  timeoutMs?: number;
  // Data piped to the command's standard input.
  stdin?: string;
  // Caller cancellation signal.
  signal?: AbortSignal;
  // When true, `sandbox.exec` returns a live async-iterable of stdout/stderr/exit
  // events instead of a buffered ExecResult. Ignored by the lower-level
  // SandboxConnection methods, which expose buffering and streaming separately.
  stream?: boolean;
}

// Buffered result of a command. A non-zero exitCode is NOT an error. stdout and
// stderr are decoded as UTF-8 text (not binary-safe); the sandbox does not report
// output truncation on this path, so output is captured in full.
export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

// One event from a streaming exec: `stdout`/`stderr` carry a decoded text chunk
// as it arrives, and the terminal `exit` event carries the process exit code.
export type ExecStreamEvent =
  | { type: "stdout"; data: string }
  | { type: "stderr"; data: string }
  | { type: "exit"; exitCode: number };

// A live connection to one sandbox's runtime, reached directly at the
// sandbox's connect_url. Construct via Neev.createSandboxConnection or, more
// commonly, access it through `sandbox.files` / `sandbox.exec`.
export class SandboxConnection {
  private readonly base: string;
  private readonly apiKey: string;
  private readonly dispatch: Dispatch;
  private readonly webSocket?: WebSocketFactory;
  // File operations on the sandbox filesystem.
  readonly files: SandboxFiles;
  // Process supervisor operations on the sandbox.
  readonly processes: SandboxProcesses;
  // Code interpreter, in sandboxes created from the interpreter template.
  readonly code: SandboxCode;
  // Interactive PTY sessions on the sandbox.
  readonly pty: SandboxPty;
  // Desktop computer use, in sandboxes created with a desktop.
  readonly computer: SandboxComputer;
  // DevTools access to a browser running in the sandbox.
  readonly browser: SandboxBrowser;

  constructor(opts: SandboxConnectionOptions) {
    this.base = opts.connectUrl.replace(/\/+$/, "");
    this.apiKey = opts.apiKey;
    this.dispatch = opts.dispatch;
    this.webSocket = opts.webSocket;
    this.files = new SandboxFiles(this);
    this.processes = new SandboxProcesses(this);
    this.code = new SandboxCode(this);
    this.pty = new SandboxPty(this);
    this.computer = new SandboxComputer(this);
    this.browser = new SandboxBrowser(this);
  }

  // Returns the URL of a runtime route and the auth headers to send to it, for clients
  // that open their own connection.
  endpoint(path: string): { url: string; headers: Record<string, string> } {
    return { url: `${this.base}${path}`, headers: { authorization: `Bearer ${this.apiKey}` } };
  }

  // Opens a WebSocket to the sandbox's PTY endpoint, applying the bearer auth header. Uses
  // the configured WebSocket factory, else the runtime's global WebSocket. Used by the pty
  // facade; not called directly.
  openPtySocket(search: URLSearchParams): SandboxWebSocket {
    // http(s) connect_url → ws(s) for the upgrade.
    const wsBase = this.base.replace(/^http/, "ws");
    const qs = search.toString();
    const url = `${wsBase}/v1/pty${qs ? `?${qs}` : ""}`;
    const headers = { authorization: `Bearer ${this.apiKey}` };
    if (this.webSocket) return this.webSocket(url, { headers });
    const Global = (globalThis as { WebSocket?: new (url: string) => SandboxWebSocket }).WebSocket;
    if (Global) return new Global(url);
    throw new NeevError(
      "No WebSocket available for PTY. Pass `webSocket` to the Neev client (e.g. backed by the `ws` package in Node).",
    );
  }

  // Returns a factory that opens a WebSocket to this sandbox's SSH endpoint (bearer
  // auth) on each call, used by the SSH tunnel for one socket per accepted connection.
  // The underlying WebSocket implementation — the configured factory, else the `ws`
  // package loaded on demand — resolves once, here, so a missing `ws` fails fast. SSH
  // tunnelling is Node-only, so there is no browser-global fallback: that global
  // cannot send the auth header, nor open the local listener the tunnel needs.
  async sshSocketOpener(): Promise<() => SandboxWebSocket> {
    // http(s) connect_url → ws(s) for the upgrade.
    const wsBase = this.base.replace(/^http/, "ws");
    const url = `${wsBase}/v1/ssh`;
    const headers = { authorization: `Bearer ${this.apiKey}` };
    const factory = this.webSocket ?? (await loadNodeWebSocket());
    return () => factory(url, { headers });
  }

  // Issues a request to the sandbox runtime and returns the raw Response, throwing a typed
  // APIError (mapped from the sandbox's {reason_code, message}) on a non-2xx status.
  async request(req: SandboxRequest): Promise<Response> {
    const response = await this.send(req);
    if (!response.ok) throw await sandboxError(response);
    return response;
  }

  // Issues a request to the sandbox runtime and returns the Response whatever its
  // status. Used by the resumable upload, which reads non-2xx statuses itself.
  async send(req: SandboxRequest): Promise<Response> {
    const url = new URL(`${this.base}${req.path}`);
    if (req.query) {
      for (const [key, value] of Object.entries(req.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    const headers = new Headers(req.headers);
    headers.set("authorization", `Bearer ${this.apiKey}`);
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.body,
      signal: req.signal,
    });
    return this.dispatch(request, { extendTimeoutMs: req.extendTimeoutMs });
  }

  // Runs a command in the sandbox and returns its buffered output. `command` may
  // be a program name (with `options.args`) or a full argv array. A non-zero exit
  // code is returned, not thrown. Built on `execStream`.
  async exec(command: string | string[], options: ExecOptions = {}): Promise<ExecResult> {
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    for await (const event of this.execStream(command, options)) {
      if (event.type === "stdout") stdout += event.data;
      else if (event.type === "stderr") stderr += event.data;
      else exitCode = event.exitCode;
    }
    return { stdout, stderr, exitCode };
  }

  // Runs a command and yields its output as it arrives: `stdout`/`stderr` events
  // carry decoded text chunks and a terminal `exit` event carries the exit code.
  // A non-zero exit is reported via the exit event, not thrown; a sandbox error
  // frame throws a typed APIError, and a stream that ends without an exit throws.
  async *execStream(
    command: string | string[],
    options: ExecOptions = {},
  ): AsyncGenerator<ExecStreamEvent> {
    if (Array.isArray(command) && options.args && options.args.length > 0) {
      throw new NeevError(
        "exec: pass arguments either in the command array or via options.args, not both.",
      );
    }
    const argv = Array.isArray(command) ? command : [command, ...(options.args ?? [])];
    const [program, ...args] = argv;
    const env = options.env
      ? Object.entries(options.env).map(([key, value]) => `${key}=${value}`)
      : undefined;
    const response = await this.request({
      method: "POST",
      path: "/v1/exec",
      headers: { "content-type": "application/json", accept: "application/x-ndjson" },
      body: JSON.stringify({
        command: program,
        args,
        cwd: options.cwd,
        env,
        timeout_ms: options.timeoutMs,
        stdin: options.stdin,
      }),
      signal: options.signal,
      // The response may not start until the command ends, so the client timeout
      // alone would cut off any command allowed to run longer than it.
      extendTimeoutMs: options.timeoutMs,
    });
    yield* streamExec(response);
  }
}

// Loads the `ws` package as a WebSocketFactory for Node, where the SSH tunnel runs.
// It is imported on demand so browser/edge bundles never pull it in, and a missing
// install surfaces as an actionable error instead of a bare module-not-found.
async function loadNodeWebSocket(): Promise<WebSocketFactory> {
  let mod: {
    default: new (url: string, opts: { headers: Record<string, string> }) => SandboxWebSocket;
  };
  try {
    mod = (await import("ws")) as unknown as typeof mod;
  } catch {
    throw new NeevError(
      "SSH tunnelling needs the `ws` package. Install it with `npm install ws` (Node only).",
    );
  }
  const WS = mod.default;
  return (url, options) => new WS(url, options);
}

// Resolves the sandbox connection for a file operation. The Sandbox handle
// supplies an async resolver that waits until the sandbox is Ready and caches
// the connection; a concrete SandboxConnection is wrapped as an already-resolved
// provider. Resolving per call lets `sandbox.files` stay a synchronous getter
// while the underlying connect_url may only arrive once the sandbox is Ready.
export type ConnectionResolver = () => Promise<SandboxConnection>;

// Filesystem operations exposed by the sandbox. Reached via `sandbox.files`.
export class SandboxFiles {
  private readonly resolve: ConnectionResolver;

  constructor(conn: SandboxConnection | ConnectionResolver) {
    this.resolve = typeof conn === "function" ? conn : () => Promise.resolve(conn);
  }

  // Writes content to a path in the sandbox, returning the number of bytes written.
  // Content larger than 1 MiB — more than the sandbox accepts in one request — is
  // sent with the resumable upload (see `upload`); smaller content is one request.
  async write(
    path: string,
    content: string | Uint8Array,
    options: WriteFileOptions = {},
  ): Promise<WriteFileResult> {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    if (bytes.byteLength > MAX_SINGLE_WRITE_BYTES) return this.upload(path, bytes, options);
    return this.writeOnce(path, bytes, options);
  }

  // Uploads data to a path in chunks, so a file of any size can be written, and
  // returns the bytes written. A chunk that fails in transit resumes from the last
  // byte the sandbox received. Empty data, or a sandbox without resumable uploads,
  // is written in a single request instead.
  async upload(
    path: string,
    data: string | Uint8Array | ArrayBuffer | Blob,
    options: UploadOptions = {},
  ): Promise<WriteFileResult> {
    return this.uploadSource(path, toChunkSource(data), options);
  }

  // Uploads a local file to a path in the sandbox, reading it from disk one chunk
  // at a time so it is never held in memory whole. Node only.
  async uploadFile(
    localPath: string,
    remotePath: string,
    options: UploadOptions = {},
  ): Promise<WriteFileResult> {
    resolveChunkSize(options.chunkSize);
    const source = await openLocalFile(localPath);
    try {
      return await this.uploadSource(remotePath, source, options);
    } finally {
      await source.close();
    }
  }

  // Downloads a sandbox file to a local path, streaming it to disk. The file appears
  // at localPath only once it has fully arrived; a failure leaves nothing behind.
  // Node only.
  async downloadFile(
    remotePath: string,
    localPath: string,
    options: DownloadFileOptions = {},
  ): Promise<DownloadFileResult> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/read",
      headers: { "content-type": "application/json", accept: "application/octet-stream" },
      body: JSON.stringify({ path: remotePath, cwd: options.cwd }),
      signal: options.signal,
    });
    return { bytesWritten: await writeBodyToFile(response, localPath) };
  }

  // Runs the resumable upload for a source, falling back to a single write when the
  // source is empty or the sandbox has no resumable-upload route.
  private async uploadSource(
    path: string,
    source: ChunkSource,
    options: UploadOptions,
  ): Promise<WriteFileResult> {
    resolveChunkSize(options.chunkSize);
    if (source.size === 0) return this.writeOnce(path, new Uint8Array(), options);
    const conn = await this.resolve();
    const written = await resumableUpload(conn, path, source, options);
    if (written === UPLOAD_UNSUPPORTED) {
      return this.writeOnce(path, await source.read(0, source.size), options);
    }
    return { bytesWritten: written };
  }

  // Writes bytes to a path in a single request.
  private async writeOnce(
    path: string,
    content: Uint8Array,
    options: WriteFileOptions,
  ): Promise<WriteFileResult> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/write",
      query: { path, cwd: options.cwd },
      headers: { "content-type": "application/octet-stream" },
      body: content,
      signal: options.signal,
    });
    const body = (await response.json()) as { bytes_written: number };
    return { bytesWritten: body.bytes_written };
  }

  // Reads a file's raw bytes (binary-safe); offset/length stop the download once the range is in.
  async read(path: string, options: ReadFileOptions = {}): Promise<Uint8Array> {
    const { offset, length } = options;
    if (offset !== undefined && !(Number.isInteger(offset) && offset >= 0)) {
      throw new NeevError("files.read: offset must be a non-negative integer.");
    }
    if (length !== undefined && !(Number.isInteger(length) && length > 0)) {
      throw new NeevError("files.read: length must be a positive integer.");
    }
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/read",
      headers: { "content-type": "application/json", accept: "application/octet-stream" },
      body: JSON.stringify({ path, cwd: options.cwd }),
      signal: options.signal,
    });
    if (offset === undefined && length === undefined) {
      return new Uint8Array(await response.arrayBuffer());
    }
    const start = offset ?? 0;
    return readRange(
      response,
      start,
      length === undefined ? Number.POSITIVE_INFINITY : start + length,
    );
  }

  // Reads a file from the sandbox and decodes it as a UTF-8 string.
  async readText(path: string, options: ReadFileOptions = {}): Promise<string> {
    // ignoreBOM keeps a leading U+FEFF in the file; the default would drop it.
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(await this.read(path, options));
  }

  // Lists directory entries at a path in the sandbox.
  async list(path: string, options: ListFilesOptions = {}): Promise<FileEntry[]> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/list",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path,
        cwd: options.cwd,
        recursive: options.recursive,
        max_count: options.maxCount,
      }),
      signal: options.signal,
    });
    const body = (await response.json()) as { entries: RawEntry[] };
    return body.entries.map(toFileEntry);
  }

  // Returns metadata for a single entry.
  async stat(path: string, options: FileOpOptions = {}): Promise<FileEntry> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/stat",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, cwd: options.cwd }),
      signal: options.signal,
    });
    const body = (await response.json()) as { entry: RawEntry };
    return toFileEntry(body.entry);
  }

  // Reports whether a path exists.
  async exists(path: string, options: FileOpOptions = {}): Promise<boolean> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/exists",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, cwd: options.cwd }),
      signal: options.signal,
    });
    const body = (await response.json()) as { exists: boolean };
    return body.exists;
  }

  // Creates a directory, including any missing parents, and returns the entry.
  async mkdir(path: string, options: FileOpOptions = {}): Promise<FileEntry> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/mkdir",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, cwd: options.cwd }),
      signal: options.signal,
    });
    const body = (await response.json()) as { entry: RawEntry };
    return toFileEntry(body.entry);
  }

  // Removes a file or directory. Pass `{ recursive: true }` for a non-empty directory.
  async remove(path: string, options: RemoveFileOptions = {}): Promise<void> {
    const conn = await this.resolve();
    await conn.request({
      method: "POST",
      path: "/v1/files/remove",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, cwd: options.cwd, recursive: options.recursive }),
      signal: options.signal,
    });
  }

  // Moves or renames an entry, returning the moved entry.
  async move(source: string, destination: string, options: FileOpOptions = {}): Promise<FileEntry> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/move",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source, destination, cwd: options.cwd }),
      signal: options.signal,
    });
    const body = (await response.json()) as { entry: RawEntry };
    return toFileEntry(body.entry);
  }

  // Streams filesystem change events for a directory as they occur, yielding one
  // WatchEvent per change until the stream ends (its timeout, the abort signal, or
  // the connection closing). A bad path throws before the first event.
  async *watch(path: string, options: WatchFilesOptions = {}): AsyncGenerator<WatchEvent> {
    const conn = await this.resolve();
    const response = await conn.request({
      method: "POST",
      path: "/v1/files/watch",
      headers: { "content-type": "application/json", accept: "application/x-ndjson" },
      body: JSON.stringify({
        path,
        cwd: options.cwd,
        recursive: options.recursive,
        timeout_ms: options.timeoutMs,
      }),
      signal: options.signal,
    });
    try {
      yield* streamWatch(response);
    } catch (err) {
      if (options.signal?.aborted) return;
      throw err;
    }
  }
}

// /v1/files/read has no range, so the body is streamed and cancelled once [start, end) is in.
async function readRange(response: Response, start: number, end: number): Promise<Uint8Array> {
  if (!response.body) {
    return new Uint8Array(await response.arrayBuffer()).slice(start, end);
  }
  const chunks: Uint8Array[] = [];
  let seen = 0;
  const reader = response.body.getReader();
  try {
    while (seen < end) {
      const { done, value } = await reader.read();
      if (done) break;
      const from = Math.max(start - seen, 0);
      const to = Math.min(end - seen, value.length);
      if (from < to) chunks.push(value.subarray(from, to));
      seen += value.length;
    }
  } finally {
    // Also on a failed read, so the connection is released rather than left locked.
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// Wraps upload data as a ChunkSource, encoding a string as UTF-8.
function toChunkSource(data: string | Uint8Array | ArrayBuffer | Blob): ChunkSource {
  if (typeof data === "string") return bytesSource(new TextEncoder().encode(data));
  if (data instanceof Uint8Array) return bytesSource(data);
  if (data instanceof ArrayBuffer) return bytesSource(new Uint8Array(data));
  return blobSource(data);
}

// The wire shape of a directory entry as emitted by the sandbox.
interface RawEntry {
  name: string;
  type: "file" | "directory" | "symlink";
  path: string;
  size: number;
  mode: number;
  permissions: string;
  modified_time: string;
  symlink_target?: string;
}

// One NDJSON frame of an exec stream.
interface ExecFrame {
  type: "stdout" | "stderr" | "exit" | "error";
  // Base64-encoded chunk for stdout/stderr frames.
  data?: string;
  // Process exit status, present on the terminal "exit" frame.
  exit_code?: number;
  // Failure detail on a terminal "error" frame.
  reason_code?: string;
  message?: string;
}

// Sandbox reason codes mapped to the HTTP status the SDK keys error types on.
const REASON_STATUS: Record<string, number> = {
  permission_denied: 403,
  invalid_argument: 400,
  not_found: 404,
  failed_precondition: 412,
  resource_exhausted: 429,
  deadline_exceeded: 504,
  unavailable: 503,
  internal: 500,
};

// Parses an NDJSON exec stream incrementally, yielding decoded output chunks as
// they arrive and a terminal exit event. Per-channel streaming TextDecoders keep
// a multi-byte UTF-8 sequence split across frames intact. A terminal "error"
// frame throws a typed APIError; a stream that ends without an exit status throws.
async function* streamExec(response: Response): AsyncGenerator<ExecStreamEvent> {
  // ignoreBOM keeps a leading U+FEFF the command printed; the default would drop it.
  const outDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const errDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
  let sawExit = false;

  // Turns one parsed frame into zero or more events; flips sawExit on the exit
  // frame and throws on an error frame.
  function* handle(frame: ExecFrame): Generator<ExecStreamEvent> {
    switch (frame.type) {
      case "stdout": {
        if (frame.data) {
          const text = outDecoder.decode(decodeBase64(frame.data), { stream: true });
          if (text) yield { type: "stdout", data: text };
        }
        break;
      }
      case "stderr": {
        if (frame.data) {
          const text = errDecoder.decode(decodeBase64(frame.data), { stream: true });
          if (text) yield { type: "stderr", data: text };
        }
        break;
      }
      case "exit": {
        // Flush any bytes the streaming decoders are still holding.
        const restOut = outDecoder.decode();
        if (restOut) yield { type: "stdout", data: restOut };
        const restErr = errDecoder.decode();
        if (restErr) yield { type: "stderr", data: restErr };
        sawExit = true;
        yield { type: "exit", exitCode: frame.exit_code ?? 0 };
        break;
      }
      case "error":
        throw errorFromStatus(
          (frame.reason_code && REASON_STATUS[frame.reason_code]) || 500,
          { code: frame.reason_code, message: frame.message },
          undefined,
        );
    }
  }

  const lineDecoder = new TextDecoder();
  let buffer = "";

  if (response.body) {
    // Read the body as it arrives, parsing complete NDJSON lines incrementally.
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buffer += lineDecoder.decode(value, { stream: true });
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) yield* handle(JSON.parse(line) as ExecFrame);
          newline = buffer.indexOf("\n");
        }
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }
    const tail = (buffer + lineDecoder.decode()).trim();
    if (tail) yield* handle(JSON.parse(tail) as ExecFrame);
  } else {
    // Fallback when the runtime exposes no streaming body: parse the full text.
    for (const line of (await response.text()).split("\n")) {
      const trimmed = line.trim();
      if (trimmed) yield* handle(JSON.parse(trimmed) as ExecFrame);
    }
  }

  if (!sawExit) {
    throw new NeevError(
      "exec stream ended without an exit status (the command may have timed out).",
    );
  }
}

// One NDJSON frame of a file-watch stream.
interface WatchFrame {
  type: WatchEvent["type"];
  path: string;
  entry?: RawEntry;
}

// Parses an NDJSON watch stream incrementally, yielding one WatchEvent per frame
// as it arrives. Unlike the exec stream there is no terminal frame: the stream
// simply ends when the watch closes (timeout, cancellation, or disconnect).
async function* streamWatch(response: Response): AsyncGenerator<WatchEvent> {
  const toEvent = (frame: WatchFrame): WatchEvent => ({
    type: frame.type,
    path: frame.path,
    entry: frame.entry ? toFileEntry(frame.entry) : undefined,
  });

  const lineDecoder = new TextDecoder();
  let buffer = "";

  if (response.body) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buffer += lineDecoder.decode(value, { stream: true });
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) yield toEvent(JSON.parse(line) as WatchFrame);
          newline = buffer.indexOf("\n");
        }
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }
    const tail = (buffer + lineDecoder.decode()).trim();
    if (tail) yield toEvent(JSON.parse(tail) as WatchFrame);
  } else {
    // Fallback when the runtime exposes no streaming body: parse the full text.
    for (const line of (await response.text()).split("\n")) {
      const trimmed = line.trim();
      if (trimmed) yield toEvent(JSON.parse(trimmed) as WatchFrame);
    }
  }
}

// Maps a sandbox entry onto the SDK's camelCase FileEntry.
function toFileEntry(entry: RawEntry): FileEntry {
  return {
    name: entry.name,
    type: entry.type,
    path: entry.path,
    size: entry.size,
    mode: entry.mode,
    permissions: entry.permissions,
    modifiedTime: entry.modified_time,
    symlinkTarget: entry.symlink_target,
  };
}

// Builds a typed APIError from a sandbox error response.
export async function sandboxError(response: Response): Promise<APIError> {
  const requestId = response.headers.get("x-request-id") ?? undefined;
  return errorFromSandboxBody(response.status, await response.text(), requestId);
}
