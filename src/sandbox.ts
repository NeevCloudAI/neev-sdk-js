import { SandboxBrowser } from "./browser.js";
import type { Scope } from "./client.js";
import { SandboxCode } from "./code.js";
import { SandboxComputer } from "./computer.js";
import { NeevError } from "./errors.js";
import { SandboxProcesses } from "./processes.js";
import { SandboxPty } from "./pty.js";
import type {
  AuditQuery,
  ExposePortOptions,
  GetPortUrlOptions,
  HandoffParams,
  HandoffWaitOptions,
  ListSnapshotsParams,
  MetricsQuery,
  Sandboxes,
  SnapshotPage,
} from "./resources/sandboxes.js";
import { SandboxFiles } from "./runtime.js";
import type { ExecOptions, ExecResult, ExecStreamEvent, SandboxConnection } from "./runtime.js";
import { openSshTunnel } from "./ssh.js";
import type { SshTunnel, SshTunnelOptions } from "./ssh.js";
import type {
  AuditTrail,
  CreateSnapshotParams,
  HandoffData,
  SandboxData,
  SandboxLabels,
  SandboxLastCrash,
  SandboxMetricsResponse,
  SandboxPhase,
  SandboxPort,
  SandboxResources,
  SnapshotData,
  UpdateSandboxParams,
  UpdateTimeoutParams,
} from "./types.js";

// Options controlling how long `waitUntilReady` polls before giving up.
export interface WaitOptions {
  // Maximum time to wait for the Ready phase, in milliseconds. Defaults to 120000.
  timeoutMs?: number;
  // Delay between status polls, in milliseconds. Defaults to 2000.
  pollIntervalMs?: number;
}

// Options for `sandbox.snapshot`: whether to block until the snapshot is Ready,
// plus the poll timing applied while waiting.
export interface SnapshotWaitOptions extends WaitOptions {
  // When true, block until the snapshot finishes capturing (status Ready) and
  // return the completed snapshot. When false (the default) return the Pending
  // snapshot immediately.
  waitUntilReady?: boolean;
}

// Default overall wait budget for waitUntilReady, in milliseconds.
const DEFAULT_WAIT_TIMEOUT_MS = 120_000;
// Default delay between status polls, in milliseconds.
const DEFAULT_POLL_INTERVAL_MS = 2_000;

// A live handle to a single sandbox. Carries the latest known server state and
// offers lifecycle actions that operate on this sandbox in place. Construct via
// the `sandboxes` resource rather than directly.
export class Sandbox {
  private readonly sandboxes: Sandboxes;
  private readonly scope?: Scope;
  private state: SandboxData;
  // Cached sandbox connection and the connect_url it was built for, so the
  // connection is reused across calls but rebuilt if the URL changes.
  private conn?: SandboxConnection;
  private connUrl?: string;
  // In-flight connection resolution, shared so concurrent first calls trigger a
  // single readiness wait rather than one poll loop each.
  private connecting?: Promise<SandboxConnection>;
  // Cached files facade; its connection is resolved lazily on first use.
  private filesProxy?: SandboxFiles;
  // Cached processes facade; its connection is resolved lazily on first use.
  private processesProxy?: SandboxProcesses;
  // Cached code-interpreter facade; its connection is resolved lazily on first use.
  private codeProxy?: SandboxCode;
  // Cached pty facade; its connection is resolved lazily on first use.
  private ptyProxy?: SandboxPty;
  // Cached computer-use facade, so its capability check runs once per sandbox.
  private computerProxy?: SandboxComputer;
  // Cached browser facade; its connection is resolved lazily on first use.
  private browserProxy?: SandboxBrowser;

  constructor(sandboxes: Sandboxes, data: SandboxData, scope?: Scope) {
    this.sandboxes = sandboxes;
    this.state = data;
    this.scope = scope;
  }

  // Sandbox UUID.
  get id(): string {
    return this.state.id;
  }

  // Human-readable sandbox name.
  get name(): string {
    return this.state.name;
  }

  // Current lifecycle phase as last seen from the server.
  get phase(): SandboxPhase {
    return this.state.phase;
  }

  // Direct address of the sandbox runtime, or null when not configured.
  get connectUrl(): string | null {
    return this.state.connect_url ?? null;
  }

  // Region slug the sandbox runs in.
  get region(): string {
    return this.state.region;
  }

  // Catalogue template id the sandbox was created from, or null when unknown.
  get templateId(): string | null {
    return this.state.sandbox_template_id ?? null;
  }

  // Compute size the sandbox was provisioned with, or undefined when defaulted.
  get resources(): SandboxResources | undefined {
    return this.state.resources;
  }

  // Labels set at create time; an empty object when the sandbox has none.
  get labels(): SandboxLabels {
    return this.state.labels ?? {};
  }

  // Whether the sandbox can be reached yet. Briefly false right after create; a
  // runtime call made before it turns true is refused. True when not reported.
  get addressable(): boolean {
    return this.state.addressable !== false;
  }

  // Whether every program the sandbox runs is recorded in its audit trail. True
  // unless turned off with `update({ execution_trace: false })`.
  get executionTrace(): boolean {
    return this.state.execution_trace !== false;
  }

  // Most recent unexpected stop as last seen from the server, or null if this
  // sandbox has never had one. Historical: it is not cleared when the sandbox
  // recovers, so compare `at` against when you last trusted the filesystem
  // rather than reading non-null as "broken right now". `storage_reset` true
  // means the sandbox came back with an empty filesystem: files under
  // /workspace, and anything installed since create, are gone. Restoring from a
  // snapshot taken before that stop brings the files back and clears this once
  // the restore completes.
  get lastCrash(): SandboxLastCrash | null {
    return this.state.last_crash ?? null;
  }

  // Filesystem operations on this sandbox's runtime. Each operation resolves the
  // connection lazily: if the sandbox has no connect_url yet, the first call
  // waits until it is Ready to obtain one.
  get files(): SandboxFiles {
    if (!this.filesProxy) {
      this.filesProxy = new SandboxFiles(() => this.ensureConnection());
    }
    return this.filesProxy;
  }

  // Process supervisor operations on this sandbox's runtime. Like `files`, each
  // operation resolves the connection lazily, waiting until the sandbox is Ready
  // on first use to obtain its connect_url.
  get processes(): SandboxProcesses {
    if (!this.processesProxy) {
      this.processesProxy = new SandboxProcesses(() => this.ensureConnection());
    }
    return this.processesProxy;
  }

  // Runs code in persistent kernels. Needs a sandbox created from the interpreter
  // template; elsewhere every call fails with reason `interpreter_not_enabled`.
  get code(): SandboxCode {
    if (!this.codeProxy) {
      this.codeProxy = new SandboxCode(() => this.ensureConnection());
    }
    return this.codeProxy;
  }

  // Sees and drives the sandbox's desktop. Needs a sandbox created with
  // `desktop: { enabled: true }`; elsewhere every call throws ComputerUseNotEnabledError.
  get computer(): SandboxComputer {
    if (!this.computerProxy) {
      this.computerProxy = new SandboxComputer(() => this.ensureConnection());
    }
    return this.computerProxy;
  }

  // Drives a browser running in the sandbox over DevTools, such as with Playwright. In the
  // Playwright template, run `chromium`; see BrowserNotRunningError for your own image.
  get browser(): SandboxBrowser {
    if (!this.browserProxy) {
      this.browserProxy = new SandboxBrowser(() => this.ensureConnection());
    }
    return this.browserProxy;
  }

  // Interactive PTY sessions on this sandbox's runtime. Like `files`, the connection
  // resolves lazily, waiting until the sandbox is Ready on first use.
  get pty(): SandboxPty {
    if (!this.ptyProxy) {
      this.ptyProxy = new SandboxPty(() => this.ensureConnection());
    }
    return this.ptyProxy;
  }

  // Opens an SSH tunnel to this sandbox: a loopback TCP listener that forwards each
  // connection over an authenticated WebSocket, so any ssh client or IDE points at the
  // returned { host, port } with no keys to manage and no public port. Waits for the
  // sandbox to be Ready on first use. Node only. Close the returned tunnel when done.
  async ssh(options: SshTunnelOptions = {}): Promise<SshTunnel> {
    const conn = await this.ensureConnection();
    return openSshTunnel(conn, options);
  }

  // Runs a command in the sandbox. By default it buffers and resolves to the full
  // ExecResult. Pass `{ stream: true }` to instead get a live async-iterable of
  // stdout/stderr chunks followed by a terminal exit event. Either way it waits
  // for the sandbox to be Ready on first use, and a non-zero exit is reported
  // (in the result or the exit event), never thrown.
  exec(
    command: string | string[],
    options: ExecOptions & { stream: true },
  ): AsyncGenerator<ExecStreamEvent>;
  exec(command: string | string[], options?: ExecOptions): Promise<ExecResult>;
  exec(
    command: string | string[],
    options: ExecOptions = {},
  ): Promise<ExecResult> | AsyncGenerator<ExecStreamEvent> {
    return options.stream ? this.streamExec(command, options) : this.bufferedExec(command, options);
  }

  /** @deprecated Use `exec(command, { stream: true })`. */
  execStream(
    command: string | string[],
    options: ExecOptions = {},
  ): AsyncGenerator<ExecStreamEvent> {
    return this.streamExec(command, options);
  }

  // Buffered exec: waits for the connection, then returns the full result.
  private async bufferedExec(
    command: string | string[],
    options: ExecOptions,
  ): Promise<ExecResult> {
    const conn = await this.ensureConnection();
    return conn.exec(command, options);
  }

  // Streaming exec: waits for the connection, then yields events as they arrive.
  private async *streamExec(
    command: string | string[],
    options: ExecOptions,
  ): AsyncGenerator<ExecStreamEvent> {
    const conn = await this.ensureConnection();
    yield* conn.execStream(command, options);
  }

  // Full raw sandbox record exactly as returned by the API.
  get data(): SandboxData {
    return this.state;
  }

  // Returns the raw record so JSON.stringify(sandbox) emits the API shape.
  toJSON(): SandboxData {
    return this.state;
  }

  // Re-fetches the sandbox and updates this handle's state in place.
  async refresh(): Promise<this> {
    const fresh = await this.sandboxes.get(this.id, this.scope);
    this.state = fresh.data;
    return this;
  }

  // Pauses the sandbox (it stops running and keeps its state) and updates this handle.
  async pause(): Promise<this> {
    const next = await this.sandboxes.pause(this.id, this.scope);
    this.state = next.data;
    return this;
  }

  // Resumes the sandbox from its kept state and updates this handle.
  async resume(): Promise<this> {
    const next = await this.sandboxes.resume(this.id, this.scope);
    this.state = next.data;
    return this;
  }

  // Resets this sandbox's idle timer and updates this handle. Call it periodically
  // while work is in progress to hold the sandbox past its idle deadline.
  async keepalive(): Promise<this> {
    const next = await this.sandboxes.keepalive(this.id, this.scope);
    this.state = next.data;
    return this;
  }

  // Changes this sandbox's idle/lifetime windows (seconds; send 0 to turn a window
  // off, omit a field to leave it unchanged) and updates this handle.
  async updateTimeout(windows: UpdateTimeoutParams): Promise<this> {
    const next = await this.sandboxes.updateTimeout(this.id, windows, this.scope);
    this.state = next.data;
    return this;
  }

  // Updates this sandbox in place (cpu/memory and/or egress) and updates this
  // handle — the id, name, and preview URLs are unchanged. At least one of
  // `resources`, `egress`, `egress_add` or `egress_remove` must be provided;
  // `egress_add` / `egress_remove` edit the allow-list in place and cannot be
  // combined with `egress`. `disk_gb` is not resizable in place.
  async update(params: UpdateSandboxParams): Promise<this> {
    const next = await this.sandboxes.update(this.id, params, this.scope);
    this.state = next.data;
    return this;
  }

  // Permanently deletes the sandbox.
  async delete(): Promise<void> {
    await this.sandboxes.delete(this.id, this.scope);
  }

  // Reads the live metric series for this sandbox.
  async metrics(params: MetricsQuery = {}): Promise<SandboxMetricsResponse> {
    return this.sandboxes.metrics(this.id, { ...params, ...this.scope });
  }

  // Reads one page of this sandbox's audit trail, newest first. Pass the returned
  // `next_cursor` as `cursor` to read the next page.
  async audit(params: AuditQuery = {}): Promise<AuditTrail> {
    return this.sandboxes.audit(this.id, { ...params, ...this.scope });
  }

  // Exposes a port for credential-free preview URLs and returns its public URL.
  // The route is not live the instant the port is exposed, so by default this
  // waits until the URL is reachable before returning; pass
  // `{ waitUntilReady: false }` to return immediately, and timeoutMs/pollIntervalMs
  // to tune the wait. Pass `slug` to choose or rotate the URL's slug.
  async getUrl(options: { port: number } & GetPortUrlOptions): Promise<string> {
    const { port, ...wait } = options;
    return this.sandboxes.getPortUrl(this.id, port, wait, this.scope);
  }

  // Exposes a port for preview URLs and returns it with its slug and URL (no
  // readiness wait; use getUrl to wait until the URL is routable). Pass `slug` to
  // choose one, or a different one to rotate a leaked URL.
  async exposePort(port: number, options: ExposePortOptions = {}): Promise<SandboxPort> {
    return this.sandboxes.exposePort(this.id, port, { ...this.scope, ...options });
  }

  // Lists the ports currently exposed for this sandbox's preview URLs.
  async listPorts(): Promise<SandboxPort[]> {
    return this.sandboxes.listPorts(this.id, this.scope);
  }

  // Revokes a previously exposed preview port.
  async revokePort(port: number): Promise<void> {
    return this.sandboxes.revokePort(this.id, port, this.scope);
  }

  // Captures a snapshot of this sandbox. By default the result starts Pending —
  // poll it (via sandboxes.getSnapshot / sandboxes.waitForSnapshot) until Ready
  // before restoring or forking. Pass { waitUntilReady: true } to block until the
  // snapshot is Ready and return the completed snapshot instead; timeoutMs and
  // pollIntervalMs tune that wait.
  async snapshot(options: CreateSnapshotParams & SnapshotWaitOptions = {}): Promise<SnapshotData> {
    // Split the client-side wait controls from the snapshot request body fields
    // (name) so only the latter reaches the create call.
    const { waitUntilReady, timeoutMs, pollIntervalMs, ...params } = options;
    const snapshot = await this.sandboxes.createSnapshot(this.id, params, this.scope);
    if (!waitUntilReady) return snapshot;
    return this.sandboxes.waitForSnapshot(snapshot.id, {
      ...this.scope,
      timeoutMs,
      pollIntervalMs,
    });
  }

  // Lists the snapshots taken from this sandbox. Paginated — pass page/limit and
  // read the returned page's metadata to page through every snapshot.
  async snapshots(params: ListSnapshotsParams = {}): Promise<SnapshotPage> {
    return this.sandboxes.listSnapshots(this.id, { ...params, ...this.scope });
  }

  // Rolls this sandbox back in place to one of its snapshots and updates the handle.
  async rollback(snapshotId: string): Promise<this> {
    const next = await this.sandboxes.rollback(this.id, snapshotId, this.scope);
    this.state = next.data;
    return this;
  }

  // Forks this sandbox into a new named sandbox seeded from its *current* live
  // state (the server snapshots the current state atomically); this sandbox keeps
  // running. It does not reuse an existing snapshot — use rollback for that.
  // Returns a handle to the new sandbox.
  async fork(name: string): Promise<Sandbox> {
    return this.sandboxes.fork(this.id, name, this.scope);
  }

  // Resolves the sandbox connection for this sandbox, coalescing concurrent first
  // calls into one readiness wait. Subsequent calls re-resolve cheaply (the
  // sandbox is Ready and the connection is cached).
  private ensureConnection(): Promise<SandboxConnection> {
    if (!this.connecting) {
      this.connecting = this.resolveConnection().finally(() => {
        this.connecting = undefined;
      });
    }
    return this.connecting;
  }

  // Caches the sandbox connection by connect_url. Waits until the sandbox is Ready
  // when it has no usable endpoint yet (a freshly-created or just-resumed sandbox
  // reports no connect_url, a stale non-Ready phase, or is not yet addressable).
  // The cached connection is rebuilt if the connect_url changes (e.g. across a
  // resume). Throws if the sandbox is Ready but still exposes no connect_url.
  // A Paused sandbox that still has a connect_url is called directly: where the
  // platform's automatic wake-up is enabled, the request wakes it.
  private async resolveConnection(): Promise<SandboxConnection> {
    const pausedWithUrl = this.phase === "Paused" && !!this.state.connect_url;
    if (
      !pausedWithUrl &&
      (!this.state.connect_url || this.phase !== "Ready" || !this.addressable)
    ) {
      await this.waitUntilReady();
    }
    const connectUrl = this.state.connect_url;
    if (!connectUrl) {
      throw new NeevError(
        `Sandbox ${this.id} is Ready but has no connect_url; runtime operations are unavailable.`,
      );
    }
    if (!this.conn || this.connUrl !== connectUrl) {
      this.conn = this.sandboxes.connect(connectUrl);
      this.connUrl = connectUrl;
    }
    return this.conn;
  }

  // Hands the desktop to a person and returns the handoff with the `url` to send them;
  // it is returned only here. Wait for them with waitForHandoff.
  async handoff(params: HandoffParams): Promise<HandoffData> {
    return this.sandboxes.createHandoff(this.id, params, this.scope);
  }

  // Returns a handoff of this sandbox, without its link.
  async getHandoff(handoffId: string): Promise<HandoffData> {
    return this.sandboxes.getHandoff(this.id, handoffId, this.scope);
  }

  // Resolves once the person hands the desktop back (`released` true), or with `released`
  // still false when timeoutMs passes first.
  async waitForHandoff(handoffId: string, options: HandoffWaitOptions = {}): Promise<HandoffData> {
    return this.sandboxes.waitForHandoff(this.id, handoffId, options, this.scope);
  }

  // Ends a handoff and takes the desktop back; the link stops working.
  async cancelHandoff(handoffId: string): Promise<HandoffData> {
    return this.sandboxes.cancelHandoff(this.id, handoffId, this.scope);
  }

  // Polls until the sandbox reaches the Ready phase and is addressable, then
  // resolves with this handle. Fails fast if the sandbox is Paused (it will never
  // become Ready on its own) and throws a NeevError if the timeout elapses first.
  async waitUntilReady(options: WaitOptions = {}): Promise<this> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
    const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    // Reject non-finite or non-positive timings: they would otherwise produce a
    // near-zero-delay poll loop (or, for NaN, one that never times out).
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new NeevError(
        `waitUntilReady: timeoutMs must be a positive, finite number (got ${timeoutMs}).`,
      );
    }
    if (!Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) {
      throw new NeevError(
        `waitUntilReady: pollIntervalMs must be a positive, finite number (got ${pollIntervalMs}).`,
      );
    }
    const deadline = Date.now() + timeoutMs;

    // Poll the live phase until Ready, a terminal Paused state, or the deadline.
    while (true) {
      if (this.phase === "Ready" && this.addressable) return this;
      if (this.phase === "Paused") {
        throw new NeevError(
          `Sandbox ${this.id} is Paused and will not become Ready; call resume() first.`,
        );
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        const state =
          this.phase === "Ready" ? "phase: Ready, not yet addressable" : `phase: ${this.phase}`;
        throw new NeevError(
          `Sandbox ${this.id} did not become Ready within ${timeoutMs}ms (${state}).`,
        );
      }
      await sleep(Math.min(pollIntervalMs, remaining));
      await this.refresh();
    }
  }
}

// Resolves after the given number of milliseconds.
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
