import type { Scope } from "./client.js";
import { NeevError } from "./errors.js";
import type { ExposePortOptions, GetPortUrlOptions } from "./preview.js";
import type { Agents } from "./resources/agents.js";
import { checkSnapshotWait } from "./resources/sandboxes.js";
import type { AuditQuery, ListSnapshotsParams, SnapshotPage } from "./resources/sandboxes.js";
import type { Sandbox, SnapshotWaitOptions } from "./sandbox.js";
import type {
  AgentData,
  AgentLastCrash,
  AgentStatus,
  AuditTrail,
  CreateSnapshotParams,
  SandboxPort,
  SnapshotData,
  UpdateAgentParams,
} from "./types.js";

// Options controlling how long `waitUntilReady` polls before giving up.
export interface AgentWaitOptions {
  // Maximum time to wait for the Ready status, in milliseconds. Defaults to 120000.
  timeoutMs?: number;
  // Delay between status polls, in milliseconds. Defaults to 2000.
  pollIntervalMs?: number;
}

// Default overall wait budget for waitUntilReady, in milliseconds.
const DEFAULT_WAIT_TIMEOUT_MS = 120_000;
// Default delay between status polls, in milliseconds.
const DEFAULT_POLL_INTERVAL_MS = 2_000;

// A live handle to a single agent. Carries the latest known server state and
// offers lifecycle actions that operate on this agent in place. An agent runs on
// a 1:1 backing sandbox; `sandbox()` resolves that sandbox so callers can reach
// its files/exec/processes. Construct via the `agents` resource, not directly.
export class Agent {
  private readonly agents: Agents;
  private readonly scope?: Scope;
  private state: AgentData;

  constructor(agents: Agents, data: AgentData, scope?: Scope) {
    this.agents = agents;
    this.state = data;
    this.scope = scope;
  }

  // Agent UUID.
  get id(): string {
    return this.state.id;
  }

  // Human-readable agent name (also the backing sandbox's name).
  get name(): string {
    return this.state.name;
  }

  // Current lifecycle status as last seen from the server.
  get status(): AgentStatus {
    return this.state.status;
  }

  // Catalogue template id the agent was created from (e.g. "ag-claude-code").
  get templateId(): string {
    return this.state.agent_template_id;
  }

  // UUID of the backing sandbox that runs this agent.
  get sandboxId(): string {
    return this.state.sandbox_id;
  }

  // Effective agent configuration (template defaults merged with create-time
  // overrides), or undefined when the server reported none.
  get config(): Record<string, unknown> | undefined {
    return this.state.config;
  }

  // Idle window in seconds: 0 when the agent has no idle limit, null when it
  // uses the account default.
  get idleTimeoutSeconds(): number | null {
    return this.state.idle_timeout_seconds ?? null;
  }

  // Most recent unexpected stop as last seen from the server, or null if this
  // agent has never had one. Historical: it is not cleared when the agent
  // recovers, so compare `at` against when you last trusted the filesystem
  // rather than reading non-null as "broken right now". `storage_reset` true
  // means the agent came back with an empty filesystem: files under /workspace,
  // and anything installed since create, are gone. Restoring from a snapshot
  // taken before that stop brings the files back and clears this once the
  // restore completes.
  get lastCrash(): AgentLastCrash | null {
    return this.state.last_crash ?? null;
  }

  // Full raw agent record exactly as returned by the API.
  get data(): AgentData {
    return this.state;
  }

  // Returns the raw record so JSON.stringify(agent) emits the API shape.
  toJSON(): AgentData {
    return this.state;
  }

  // Resolves the agent's backing sandbox as a Sandbox handle, so callers can use
  // its files/exec/processes. Each call fetches the current sandbox state.
  async sandbox(): Promise<Sandbox> {
    return this.agents.getSandbox(this.sandboxId, this.scope);
  }

  // Re-fetches the agent and updates this handle's state in place.
  async refresh(): Promise<this> {
    const fresh = await this.agents.get(this.id, this.scope);
    this.state = fresh.data;
    return this;
  }

  // Updates the agent in place (cpu/memory, egress and/or idle window) and updates
  // this handle. `egress_add` / `egress_remove` cannot be combined with `egress`.
  async update(params: UpdateAgentParams): Promise<this> {
    const next = await this.agents.update(this.id, params, this.scope);
    this.state = next.data;
    return this;
  }

  // Pauses the agent (suspends its backing sandbox) and updates this handle.
  async pause(): Promise<this> {
    const next = await this.agents.pause(this.id, this.scope);
    this.state = next.data;
    return this;
  }

  // Resumes the agent and updates this handle.
  async resume(): Promise<this> {
    const next = await this.agents.resume(this.id, this.scope);
    this.state = next.data;
    return this;
  }

  // Resets this agent's idle timer and updates this handle. Call it periodically
  // while work is in progress to hold the agent past its idle deadline.
  async keepalive(): Promise<this> {
    const next = await this.agents.keepalive(this.id, this.scope);
    this.state = next.data;
    return this;
  }

  // Rolls this agent back in place to one of its snapshots and updates the handle.
  async rollback(snapshotId: string): Promise<this> {
    const next = await this.agents.rollback(this.id, snapshotId, this.scope);
    this.state = next.data;
    return this;
  }

  // Snapshots this agent's backing sandbox. By default the result starts Pending;
  // pass { waitUntilReady: true } to block until it is Ready. timeoutMs and
  // pollIntervalMs tune that wait and are checked before the snapshot is created.
  async snapshot(options: CreateSnapshotParams & SnapshotWaitOptions = {}): Promise<SnapshotData> {
    const { waitUntilReady, timeoutMs, pollIntervalMs, ...params } = options;
    if (waitUntilReady) checkSnapshotWait({ timeoutMs, pollIntervalMs });
    const snapshot = await this.agents.createSnapshot(this.id, params, this.scope);
    if (!waitUntilReady) return snapshot;
    // Snapshots are project-scoped, so the sandboxes resource waits on it.
    // biome-ignore lint/complexity/useLiteralKeys: reads the resource's private sandboxes
    return this.agents["sandboxes"].waitForSnapshot(snapshot.id, {
      ...this.scope,
      timeoutMs,
      pollIntervalMs,
    });
  }

  // Lists the snapshots of this agent's backing sandbox, one page at a time.
  async snapshots(params: ListSnapshotsParams = {}): Promise<SnapshotPage> {
    return this.agents.listSnapshots(this.id, { ...params, ...this.scope });
  }

  // Forks this agent into a new agent and returns the new agent's handle, which is
  // Provisioning until ready. This handle is unchanged and the source keeps running.
  async fork(name: string): Promise<Agent> {
    return this.agents.fork(this.id, name, this.scope);
  }

  // Restores one of this agent's snapshots into a new agent and returns its handle,
  // which is Provisioning until ready. This agent is not changed.
  async restore(snapshotId: string, name: string): Promise<Agent> {
    return this.agents.restore(this.id, snapshotId, name, this.scope);
  }

  // Exposes a port and returns its public preview URL, by default waiting until the
  // URL is reachable. Pass `slug` to choose or rotate the URL's slug.
  async getUrl(options: { port: number } & GetPortUrlOptions): Promise<string> {
    const { port, ...wait } = options;
    return this.agents.getPortUrl(this.id, port, wait, this.scope);
  }

  // Exposes a port for preview URLs and returns it with its slug and URL (no
  // readiness wait). Pass `slug` to choose one, or a different one to rotate it.
  async exposePort(port: number, options: ExposePortOptions = {}): Promise<SandboxPort> {
    return this.agents.exposePort(this.id, port, { ...this.scope, ...options });
  }

  // Lists the ports currently exposed for this agent's preview URLs.
  async listPorts(): Promise<SandboxPort[]> {
    return this.agents.listPorts(this.id, this.scope);
  }

  // Revokes a previously exposed preview port.
  async revokePort(port: number): Promise<void> {
    return this.agents.revokePort(this.id, port, this.scope);
  }

  // Reads one page of this agent's audit trail, newest first. Pass the returned
  // `next_cursor` as `cursor` to read the next page.
  async audit(params: AuditQuery = {}): Promise<AuditTrail> {
    return this.agents.audit(this.id, { ...params, ...this.scope });
  }

  // Permanently deletes the agent and its backing sandbox.
  async delete(): Promise<void> {
    await this.agents.delete(this.id, this.scope);
  }

  // Polls until the agent reaches the Ready status, then resolves with this
  // handle. Fails fast on a terminal Failed status and on Paused (it will not
  // become Ready on its own — call resume() first), and throws a NeevError if the
  // timeout elapses first.
  async waitUntilReady(options: AgentWaitOptions = {}): Promise<this> {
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

    // Poll the live status until Ready, a terminal/blocking state, or the deadline.
    while (true) {
      if (this.status === "Ready") return this;
      if (this.status === "Failed") {
        throw new NeevError(`Agent ${this.id} failed to provision and will not become Ready.`);
      }
      if (this.status === "Paused") {
        throw new NeevError(
          `Agent ${this.id} is Paused and will not become Ready; call resume() first.`,
        );
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new NeevError(
          `Agent ${this.id} did not become Ready within ${timeoutMs}ms (status: ${this.status}).`,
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
