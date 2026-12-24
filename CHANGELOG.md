# Changelog

## 0.11.0

### Breaking changes

For typed callers of computer use:

- `screenshot()` called with a value typed `ScreenshotOptions` returns `Screenshot | ScreenshotUnchanged`; narrow on `unchanged`. A literal without `ifChangedSince` still returns `Screenshot`, which gains `unchanged: false`.
- `type()` and `key()` return `{ screenshot? }` instead of nothing.
- `ComputerScreenshotToolResult.width` and `height` are the image's size, and it gains `text`.

### Added

- Computer use: `sandbox.computer` sees and drives the desktop of a sandbox created with `desktop: { enabled: true }`: `status()`, `screenshot()`, `move`, `click`, `drag`, `scroll`, `type`, `key`, `position()`, `windows()` and `batch(steps)` for up to 32 steps. On a sandbox without a desktop every call throws `ComputerUseNotEnabledError`; `sandbox.computer.isEnabled()` asks without throwing.
- Screenshots take `scaleTo`, `maxLongEdge`, `region`, `ifChangedSince` and `changedRegionOnly`, and return `token`, `scale`, `displayWidth`, `displayHeight` and `changedRegion`. Pointer calls take `coordinateSpace` and a scale, and pointer calls, `type` and `key` take `screenshotAfter`. Batch steps gain `wait_stable`, `hold` on `key` steps, and screenshot `region`, `if_changed_since` and `changed_region_only`.
- Desktop handoff: `sandbox.handoff({ message, timeoutSeconds? })` hands the desktop to a person and returns the `url` to send them; `waitForHandoff(id)` resolves once the desktop is released, `cancelHandoff(id)` takes it back and `getHandoff(id)` reads one. The same calls are on `neev.sandboxes` by id.
- Browser DevTools: `sandbox.browser.cdpUrl()`, `version()` and `connectPlaywright(chromium?)` for a browser running in the sandbox, over `wss://…/v1/browser/cdp`; `BrowserNotRunningError` when there is none. `connectPlaywright` waits up to `startTimeout` for a browser that is still starting. `playwright` is an optional peer dependency.
- Agent tools: on a sandbox with a desktop, `await SandboxTools.create(sandbox)` adds `computer_screenshot`, `computer_click`, `computer_type`, `computer_key`, `computer_cursor_position`, `computer_windows`, `computer_request_handoff`, `computer_wait_for_control` and `computer_take_back_control`, matching the sandbox MCP server. The adapters send screenshots as images, and `toolContent(result)` returns the blocks they send.
- Agents: `agent.restore(snapshotId, name)` and `neev.agents.restore(id, snapshotId, name)` make a new agent from one of an agent's Ready snapshots.
- `desktop` on `sandboxes.create` and the `SandboxDesktop`, `HandoffData` and `HandoffStatus` types.
- Errors: HTTP 410 throws `GoneError`, and `ErrorCode` includes `precondition_failed`, `handoff_active`, `gone` and `not_supported`.
- Examples: `computer-use.ts`, `desktop-handoff.ts`, `browser-devtools.ts` and `filesystem-snapshot.ts`.

### Changed

- The docs are organized by product.

## 0.9.0

### Breaking changes

- The audit trail returns OCSF events. `AuditTrail.records` is now `data: AuditEvent[]`, and `AuditRecord` and `AuditTrail.sandbox_id` are removed. Each event has `time` (ms), `actor`, `status`, `device` and `cloud.org`; `api` and `resources` are set on API Activity events only, so read `e.api?.operation`.
- `sandbox.replicas` is removed. Read `sandbox.phase` instead, which is `"Paused"` while a sandbox is paused.

### Added

- Agent tools: `SandboxTools` from `@neevcloud/sdk/agent-tools` gives a model sandbox tools to run commands, read, write, stat, move and delete files, expose ports, checkpoint and roll back, and run background processes. Descriptions, schemas and error text match the Python SDK.
- `tools.specs()` and `FatalGuard` plug the tools into any framework, with ready adapters for the Claude Agent SDK, OpenAI Agents and the AI SDK (`@neevcloud/sdk/agent-tools/claude`, `/openai-agents`, `/ai-sdk`).
- Code interpreter: `sandbox.code.run(code)` runs Python in a persistent kernel on the interpreter template, and `sandbox.code.createContext()`, `listContexts`, `restartContext` and `deleteContext` manage separate kernels.
- Sandbox labels: `labels` on create, `sandbox.labels`, and a `labels` filter on list.
- The audit trail records the programs a sandbox runs (Process Activity, `class_uid` 1007) and the connections they open (Network Activity, 4001) alongside API calls (API Activity, 6003), with new `AuditProcess`, `AuditFile`, `AuditDstEndpoint` and `AuditDevice` types. `sandboxes.update(id, { execution_trace: false })` turns this off without a restart, and `sandbox.executionTrace` reports the setting.
- Audit filters: `operation`, `status`, `actorType`, `actorUid` and `credentialUid`.
- Agent snapshots and forks: `neev.agents.createSnapshot`, `listSnapshots` and `fork`, and `snapshot()`, `snapshots()` and `fork(name)` on the `Agent` handle.
- `files.read` and `files.readText` take `offset` and `length` to read a byte range.
- Snapshots have an optional `trigger` (`"manual"` or `"memory_pressure"`), and `snapshot_type` adds `"filesystem"` for a /workspace-only snapshot that restores onto any sandbox image. Templates have `interpreter` and `min_memory_gb`.

### Changed

- Runtime calls (`exec`, `files`, `processes`, `code`, `pty`) on a `Paused` sandbox that still has a `connect_url` are sent instead of failing with "call resume() first"; where automatic wake-up is enabled, the sandbox wakes and the call completes. `examples/auto-resume.ts` is new.
- HTTP 425, such as calling an agent that is still provisioning, throws the new `TooEarlyError` (an `APIError`).
- API errors are read from the body whatever its `Content-Type`. `code` falls back to the sandbox's `reason_code`, and a body that isn't a JSON object is kept in `details`.
- `exec`, `processes.follow` and `files.readText` keep a leading byte order mark.
- Examples and docs use the `sb-ubuntu-26-04-dev` template, and `examples/docker.ts` is new.

### Fixed

- A caller's `AbortSignal` now also cancels a response body still streaming after the headers arrive; the read throws `APIConnectionError`, except in `processes.follow` and `files.watch`, which end cleanly.
- `exec` with a `timeoutMs` above the client timeout, and `processes.get(id, { wait: true })`, no longer fail with `APITimeoutError` at the client timeout.
- `getUrl` / `getPortUrl` no longer wait out their timeout when the app itself answers 403 or 404.

## 0.8.2

### Patch Changes

- 1795b3e: Request fields the API gives a default are optional in the types again. An egress policy no longer has to spell out `allow_internet` (it defaults to `false`) or `mode`, so `create({ egress: { mode: "allow_list", allow: [...] } })` and the same `update()` call type-check as written. Reading `sandbox.egress.mode` or `allow_internet` from a response is now typed as possibly undefined, matching the API description.

## 0.8.1

### Patch Changes

- e0e0d39: Sandboxes and agents: audit trail, rotatable preview URLs, in-place egress edits, and large-file transfer.

  - `sandbox.audit()` / `neev.sandboxes.audit(id)` and `agent.audit()` / `neev.agents.audit(id)` read one page of what ran inside a sandbox — program names (never arguments), process and file operations, the credential each was made under, and how it ended. Page with `next_cursor`.
  - Preview URLs are gated by a per-port slug. `exposePort(port, { slug })` and `getUrl({ port, slug })` choose one; exposing an exposed port with a different slug rotates it and breaks the old URL. `SandboxPort` now carries `slug`. On the resource method the slug rides alongside the scope: `neev.sandboxes.exposePort(id, port, { slug, orgId, projectId })`, so existing calls that pass a scope third are unchanged.
  - `update()` accepts `egress_add` / `egress_remove` to edit the allow-list in place without restating it. Combining them with `egress` (or `allowInternet` / `allowEgress`) is rejected before the request. Egress rules now enforce their `ports` and `protocol`.
  - Sandboxes and agents can be addressed by name wherever an id is accepted.
  - `sandbox.addressable` reports whether a new sandbox can be reached yet; `waitUntilReady()` and the first runtime call now wait for it.
  - Agents gain `keepalive()`, `rollback(snapshotId)`, preview ports (`exposePort` / `listPorts` / `revokePort` / `getUrl`), and an idle window: `idle_timeout_seconds` on create and update, read back as `agent.idleTimeoutSeconds`.
  - `sandbox.files.upload(path, data)` sends a string, `Uint8Array`, `ArrayBuffer` or `Blob` in resumable chunks with progress; `files.write` uses it automatically above 1 MiB, so large writes no longer fail. In Node, `files.uploadFile(localPath, remotePath)` and `files.downloadFile(remotePath, localPath)` move files to and from the local disk without buffering them, and a failed download leaves no partial file.
  - Errors: `APIError.code` is now the API's machine-readable code (`not_found`, `sandbox_quota_exceeded`, … — see the `ErrorCode` type). In 0.8.0 it held the human-readable message text, so code that compares `code` against message text must switch to the new codes. `APIError.scope` names the limit a quota refusal hit, and the message comes from the API's `message`. A `503` is a new `ServiceUnavailableError`, a subclass of `InternalServerError`.
  - Sandbox templates carry an `icon`. `lastCrash` is cleared once a restore from a snapshot taken before the crash completes.

## 0.8.0

### Minor Changes

- c37fd51: Rename the in-place snapshot revert from `restore` to `rollback` to match platform terminology. `sandboxes.restore(id, snapshotId)` and `sandbox.restore(snapshotId)` are now `sandboxes.rollback(id, snapshotId)` and `sandbox.rollback(snapshotId)`, and the call targets the new `POST .../sandboxes/{id}/rollback` endpoint.

  The naming now distinguishes **rollback** (revert an existing sandbox to a previous snapshot, in place) from **restore** (create a new sandbox from a snapshot, via `sandboxes.create({ restore })`). The create-from-snapshot field is `restore`; the older `from_snapshot` field remains as a deprecated alias.

  **Breaking:** call sites using `restore` for in-place revert must switch to `rollback`.

- 4328b02: Add in-place update for sandboxes and extend it for agents. `sandboxes.update(id, params)` and `sandbox.update(params)` are new: they resize `resources` (cpu/memory) and/or replace the `egress` policy on a running sandbox via a single `PATCH`, keeping its id, name, and preview URLs. `agents.update` / `agent.update` now accept the same `allowInternet` / `allowEgress` egress convenience that `create` uses.

  At least one of `resources` or `egress` is required — an empty patch throws `NeevError` before any request is sent, naming both fields. `disk_gb` is not resizable in place; changing it surfaces the server's rejection rather than being silently dropped. `egress` replaces the policy in full and takes effect for new connections with no restart. The convenience shape produces byte-identical JSON to the equivalent `create()` call.

  Adds the `UpdateSandboxParams` type (exported) and extends `UpdateAgentParams` with `EgressConvenience`.

- b4d2d83: Expose a sandbox's most recent unexpected stop as `sandbox.lastCrash`, and an agent's as `agent.lastCrash`. Every read path that returns a handle — `create`, `get`, `list().items`, `refresh`, `pause`/`resume`, `update` — carries it, and the raw field stays available as `sandbox.data.last_crash`.

  `lastCrash` is `null` when the sandbox has never crashed, otherwise `{ reason, at, storage_reset }`. `storage_reset: true` means the sandbox restarted with an empty filesystem: files under `/workspace`, and anything installed since create, are gone; `false` means the files survived the restart. Until now an SDK caller could not tell a restarted sandbox from one that had simply lost its files — it read back as Ready with an empty workspace.

  The record is historical and is not cleared when the sandbox recovers, so compare `at` against when you last trusted the filesystem rather than treating a non-`null` value as "broken right now". The handle holds a cached snapshot — call `refresh()` to pick up a crash detected after the record was fetched.

  Adds the exported types `SandboxLastCrash` and `AgentLastCrash`.

- 0994982: Add sandbox lifecycle windows and surface create-time options. New `sandboxes.keepalive(id)` (resets the idle timer) and `sandboxes.updateTimeout(id, windows)` (changes idle/lifetime windows in place), plus the matching `sandbox.keepalive()` and `sandbox.updateTimeout(windows)` handle methods. `create()` now documents and supports `lifecycle` (idle/lifetime windows) — omitting it sends no `lifecycle` key so account defaults apply — and BYOI `image` / `command`.

  Windows are in seconds (`idle_timeout_seconds`, `max_lifetime_seconds`, `paused_retention_seconds`, `on_idle`), passed through unchanged: send `0` to turn a window off (no limit), an omitted field is left unchanged. An out-of-enum `on_idle` (anything but `"pause"`/`"delete"`) throws `NeevError` before the request is sent. Adds exported types `OnIdleAction`, `SandboxLifecycle`, and `UpdateTimeoutParams`.

- 3fb3dae: Add optional `name`, `status`, and `sandboxId` filters to `sandboxes.list()`. `name` is a case-insensitive substring match on the sandbox name, `status` filters by lifecycle phase, and `sandboxId` narrows to a single sandbox; each combines with AND and is omitted when unset. Also adds the `Pausing` phase to `SandboxPhase`, which the platform reports while a pause is in flight.

## 0.7.0-beta

### Minor Changes

- 7b85157: Add `allowInternet` and `allowEgress` convenience options to `sandboxes.create` and `agents.create`. `allowInternet: true` opens all egress (it emits the `allow_internet` gate plus the `0.0.0.0/0` and `::/0` routes the server needs to actually open it); `allowEgress: ["github.com", "*.npmjs.org"]` allows specific hosts (FQDN or CIDR). Both translate to the `egress` policy; pass a full `egress` object for finer control (ports, protocols) and it takes precedence.
- ee48df0: Add PTY reattach. `PtyHandle` now exposes the terminal `id`, and `sandbox.pty.create({ id })` reconnects to an existing terminal after a dropped connection — the sandbox replays recent scrollback and the session keeps running while detached.
- 4ce4ac6: Add the remaining sandbox filesystem operations to `sandbox.files`: `stat`, `exists`, `mkdir`, `move`, `remove`, and a streaming `watch` that yields `WatchEvent`s as the workspace changes.
- d6bddd4: Add preview URLs for sandbox ports. `sandbox.getUrl({ port })` exposes a port and returns its public, credential-free preview URL, waiting until the URL is routable before it resolves. Lower-level `sandbox.exposePort`, `listPorts`, and `revokePort` (and the `SandboxPort` type) are exposed for direct control.
- e8b06c9: Add SSH tunnelling for sandboxes. `sandbox.ssh()` opens a local loopback TCP listener that forwards each connection to the sandbox over an authenticated WebSocket and returns `{ host, port, close }`, so any ssh client, `scp`/`rsync`, or IDE remote-dev points at it with no keys to manage and no public port. Node only; install the optional `ws` peer dependency, which the tunnel loads automatically.

## 0.6.1-beta

### Minor Changes

- c757f8e: Add an interactive PTY surface: `sandbox.pty`.

  Open a pseudo-terminal in a sandbox over a WebSocket — for shells, REPLs, and anything that needs a TTY.

  - `sandbox.pty.create({ cols?, rows?, program?, args?, onData? })` resolves to a `PtyHandle` once connected. Terminal output streams to `onData` as `Uint8Array`.
  - `PtyHandle`: `sendInput(string | Uint8Array)`, `resize(cols, rows)`, `kill(signal?)` (by name, default `SIGTERM`), `wait()` → `{ exitCode }`, and `disconnect()`. Also available on a raw `SandboxConnection` via `connection.pty`.
  - New `webSocket` client option (`new Neev({ webSocket })`): the SDK uses the runtime's global `WebSocket` if present; in Node, pass a header-capable one (e.g. the `ws` package) so the auth header is sent.
  - Exports `SandboxPty`, `PtyHandle`, and the `PtyCreateOptions` / `PtyResult` / `WebSocketFactory` / `SandboxWebSocket` types.

- 2b3cd1a: Add a snapshot readiness wait so you no longer hand-write a poll loop. `neev.sandboxes.waitForSnapshot(snapshotId)` resolves once a snapshot reaches `Ready` (and throws with the error message if it fails or the wait times out), and `sandbox.snapshot({ waitUntilReady: true })` captures and waits in one call.

### Patch Changes

- Publish the newest beta as the default install. While the SDK is pre-1.0 and ships only on the beta line, each release now takes the npm `latest` dist-tag (a prerelease is also tagged `beta`), so `npm install @neevcloud/sdk` resolves to the newest build instead of a stale earlier version.

## 0.6.0-beta

### Minor Changes

- d6fef41: Add an agent lifecycle surface: `neev.agents` and `neev.agentTemplates`.

  Provision a packaged agent from a catalogue template onto its own backing sandbox (1:1), then manage it through a handle.

  - `neev.agents` — `create(params, scope?)`, `list(params?)` (paginated), `get(id, scope?)`, `update(id, params, scope?)` (in-place egress and cpu/memory; disk is not resizable), `pause(id, scope?)`, `resume(id, scope?)`, `delete(id, scope?)`. Every method returns an `Agent` handle (or a page of handles).
  - `Agent` handle — `id`, `name`, `status`, `templateId`, `sandboxId`, `config`, `data`/`toJSON()`, plus `refresh()`, `update()`, `pause()`, `resume()`, `delete()`, and `waitUntilReady()` (polls until `Ready`; fails fast on `Failed` and on `Paused`). `agent.sandbox()` resolves the backing sandbox as a `Sandbox` handle so callers can reach its `files`/`exec`/`processes`.
  - `neev.agentTemplates` — read-only catalogue: `list()` (paginated) and `get(id)`. The template `name` (e.g. `claude-code`) is passed as `agent_template` at create.
  - Exports `Agent`, the `AgentWaitOptions` / `AgentPage` / `ListAgentsParams` / `AgentTemplatePage` / `ListAgentTemplatesParams` option types, and the `AgentData` / `AgentStatus` / `CreateAgentParams` / `UpdateAgentParams` / `AgentListResponse` / `AgentTemplate` / `AgentTemplateListResponse` types.

- c26f452: Add a sandbox process-supervisor surface: `sandbox.processes`.

  Run **detached** processes whose lifetime outlives the request that started them, each addressed by a stable `process_id`.

  - `sandbox.processes.start(command, options?)` returns a `Process` handle with `id`, `state`, `exitCode`, `startedAt`, and `status()`, `wait()` (blocks until exit), `kill(signal?)`, `logs({ cursor? })` (poll), and `follow({ cursor? })` (stream until exit).
  - Collection ops on `sandbox.processes`: `get(id, { wait? })`, `list()`, `kill(id, signal?)`, `killAll(signal?)`, `logs(id, options?)`, `follow(id, options?)`. Also available on a raw `SandboxConnection` via `connection.processes`.
  - Exports `SandboxProcesses`, `Process`, the `Signal` const (`{ HUP, INT, QUIT, KILL, TERM }`), and the `ProcessState` / `ProcessStatus` / `ProcessInfo` / `ProcessLogEntry` / `ProcessLogsPage` / `ProcessLogEvent` types plus the supporting option types.

  Output is captured in a bounded ring: `logs` returns plain-text entries plus a monotonic cursor (with `dropped` when the ring rolled past it); `follow` streams decoded `stdout`/`stderr` chunks and a terminal `exit` event, and ends without an `exit` event on a caller abort. Like `files`/`exec`, the first call waits until the sandbox is Ready to resolve its `connect_url`.

## 0.5.0-beta

### Minor Changes

- d1d510f: Add sandbox snapshots, fork, restore, and a unified `exec`.

  - **Snapshots / fork / restore**: `sandboxes.createSnapshot` / `listSnapshots` (paginated) / `getSnapshot` / `deleteSnapshot`, `sandboxes.restore` (in place from a chosen snapshot), and `sandboxes.fork` (a new sandbox from the source's current live state — it does not reuse an existing snapshot), with matching `sandbox.snapshot` / `snapshots` / `restore` / `fork` handle methods. Exports `SnapshotData`, `SnapshotStatus`, `CreateSnapshotParams`, `SnapshotListResponse`.
  - **Unified exec**: `sandbox.exec` is buffered by default and returns a live event stream when called with `{ stream: true }` (typed via overloads). `sandbox.execStream` remains as a deprecated alias.

- d1d510f: Sync the sandbox lifecycle surface to the current aiagent API and add the sandbox-template catalogue.

  - `neev.templates` — new read-only resource: `list()` and `get(id)` over `/api/v1beta1/sandbox-templates`.
  - `sandboxes.create` takes an optional `sandbox_template_id`; when omitted the server uses its default template (and resolves the image and default command from the chosen template). `image`/`command` are optional and ignored when a template is set. **Breaking** for callers that passed only `image`.
  - `CreateSandboxRequest` and `Sandbox` gain `resources` (cpu/memory_gb/disk_gb) and `egress` (mode + allow rules); `Sandbox` also gains `sandbox_template_id` and `created_by`. Three internal identifier fields are no longer returned.
  - `Sandbox` handle exposes `region`, `templateId`, and `resources`.
  - `Sandbox` handle now resolves the sandbox `connect_url` automatically: `files`/`exec` wait until the sandbox is Ready on first use to obtain it, cache the connection, and rebuild it if the `connect_url` changes (e.g. across a resume).

- d1d510f: Add streaming command execution. `sandbox.execStream(command, options)` (also on `SandboxConnection`) is an async generator that yields `stdout`/`stderr` text chunks as the command produces them and a terminal `exit` event, so callers can consume output live instead of waiting for the whole command. Buffered `sandbox.exec` is now implemented on top of it (unchanged behavior). Exports the `ExecStreamEvent` type.

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial SDK scaffold: `Neev` client with env/option config resolution.
- `neev.sandboxes` resource — `create`, `list`, `get`, `pause`, `resume`, `delete`, `metrics`.
- `Sandbox` handle with `refresh`, `pause`, `resume`, `delete`, `metrics`, and `waitUntilReady`.
- Typed error hierarchy (`NeevError` and HTTP-status subclasses).
- HTTP transport with timeout and exponential-backoff retries on network errors, `429`, and `5xx`.
- Generated TypeScript types from the AI Agent Service OpenAPI spec.
- Sandbox files: `sandbox.files.write()` writes files to a running sandbox via
  its runtime (reached at `connect_url`; not retried).
- Sandbox files: `sandbox.files.read()` (raw `Uint8Array`) and
  `sandbox.files.readText()` (UTF-8) read files from a running sandbox.
- Sandbox files: `sandbox.files.list()` lists directory entries
  (`FileEntry[]`) from a running sandbox.
- Sandbox exec: `sandbox.exec()` runs a command in a running sandbox and returns
  buffered `{ stdout, stderr, exitCode }` (drains the `/v1/exec` NDJSON stream;
  non-zero exit is not an error).

### Changed

- Hybrid autogen architecture: a shared `dispatch` transport backs both a typed
  `openapi-fetch` client (`createTypedClient`) for spec-backed services and a
  `RawClient` (`raw.request`) escape hatch for endpoints without a spec yet.
- `pnpm gen` now generates per-service types (`specs/<service>.yaml` →
  `src/generated/<service>.ts`) so specs can be migrated one at a time.

[Unreleased]: https://github.com/NeevCloudAI/neev-sdk-js/commits/main
