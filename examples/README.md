# Examples

Runnable examples for `@neevcloud/sdk`. Run them from this repository against the
local build — `import "@neevcloud/sdk"` resolves automatically (Node package
self-referencing), so there is no install or link step. (To use the published
package in your own project instead, `npm install @neevcloud/sdk`.)

## Contents

- [Quick setup](#quick-setup-once)
- [Sandboxes](#sandboxes)
- [Agents](#agents)
- [Agent tools](#agent-tools)
- [Agent frameworks (with an AI model)](#agent-frameworks-with-an-ai-model)
- [Step-by-step: run every example](#step-by-step-run-every-example)
- [Environment reference](#environment-reference)
- [Notes](#notes)

## Quick setup (once)

```sh
# from the repo root
pnpm install
pnpm build            # builds dist/ — examples import "@neevcloud/sdk" and resolve to it

# sandbox credentials
export NEEV_API_KEY=...        # your sandbox API key
export NEEV_ORG_ID=...
export NEEV_PROJECT_ID=...
```

By default the examples use your account's defaults; a few (`parallel-fanout`,
`sandbox-metrics`, and the agent examples) pin a specific template they need.

> Re-run `pnpm build` whenever you change SDK source.

## Sandboxes

No model needed: these use only the SDK.

| File | What it shows | Run |
|------|---------------|-----|
| [`create-sandbox.ts`](./create-sandbox.ts) | Lifecycle: create → wait for Ready → metrics → resize → pause → delete | `npx tsx examples/create-sandbox.ts` |
| [`auto-resume.ts`](./auto-resume.ts) | Use a paused sandbox without calling `resume()`; reports whether it woke by itself (explicit `resume()` only on a 429 while still Paused) | `npx tsx examples/auto-resume.ts` |
| [`lifecycle-keepalive.ts`](./lifecycle-keepalive.ts) | Capped-lifetime sandbox (`lifecycle` windows) held past its idle deadline with a `keepalive()` loop, then `updateTimeout()` | `npx tsx examples/lifecycle-keepalive.ts` |
| [`labels.ts`](./labels.ts) | Label two sandboxes at create, `list({ labels })` by one label and by two, print `sandbox.labels`, delete both | `npx tsx examples/labels.ts` |
| [`byoi-create.ts`](./byoi-create.ts) | Bring Your Own Image: `create({ image, command })` from a public OCI image → wait for Ready → exec | `npx tsx examples/byoi-create.ts` |
| [`snapshot-fork-rollback.ts`](./snapshot-fork-rollback.ts) | Snapshot a sandbox → fork a new one from it → roll the original back in place | `npx tsx examples/snapshot-fork-rollback.ts` |
| [`filesystem-snapshot.ts`](./filesystem-snapshot.ts) | Filesystem-only snapshot (`snapshot_type: "filesystem"`, `/workspace` without memory) → wait for Ready → a `full` one for contrast → list snapshots with their types. Set `NEEV_SANDBOX` to snapshot an existing sandbox instead of a new one | `npx tsx examples/filesystem-snapshot.ts` |
| [`update-resize-egress.ts`](./update-resize-egress.ts) | Update a running sandbox in place: resize cpu/memory + re-scope egress in one `update()` call (single PATCH), then edit the allow-list with `egress_add` / `egress_remove` | `npx tsx examples/update-resize-egress.ts` |
| [`docker.ts`](./docker.ts) | Docker template: `docker run --network=host hello-world` | `npx tsx examples/docker.ts` |
| [`upload-download.ts`](./upload-download.ts) | `files.uploadFile` a large local file in resumable chunks with progress, then `files.downloadFile` it back | `npx tsx examples/upload-download.ts` |
| [`audit-trail.ts`](./audit-trail.ts) | `sandbox.audit()` — calls, programs and connections, each program tied to the call that started it | `npx tsx examples/audit-trail.ts` |
| [`last-crash.ts`](./last-crash.ts) | `sandbox.lastCrash` — seed a file, force an OOM kill, then use `storage_reset` to tell a wiped `/workspace` from one that survived | `npx tsx examples/last-crash.ts` |
| [`streaming-exec.ts`](./streaming-exec.ts) | `sandbox.exec(cmd, { stream: true })` — output streamed line-by-line as it is produced | `npx tsx examples/streaming-exec.ts` |
| [`files.ts`](./files.ts) | `sandbox.files` — write, read, stat/exists, mkdir, move, list, remove, and a live `watch` of changes | `npx tsx examples/files.ts` |
| [`parallel-fanout.ts`](./parallel-fanout.ts) | Several isolated sandboxes run a map/reduce concurrently; reads `metrics()` | `npx tsx examples/parallel-fanout.ts` |
| [`sandbox-metrics.ts`](./sandbox-metrics.ts) | `sandbox.metrics()` polled under CPU load | `npx tsx examples/sandbox-metrics.ts` |
| [`processes.ts`](./processes.ts) | `sandbox.processes` — start a detached process, follow/poll its output, list, kill, wait | `npx tsx examples/processes.ts` |
| [`code-interpreter.ts`](./code-interpreter.ts) | `sandbox.code` — run Python with state kept between runs, catch an exception, use a second context | `npx tsx examples/code-interpreter.ts` |
| [`computer-use.ts`](./computer-use.ts) | `sandbox.computer` — a desktop sandbox: start Chromium, type into it, save a screenshot to `computer-use.png`, list windows, check a screenshot token | `npx tsx examples/computer-use.ts` |
| [`desktop-handoff.ts`](./desktop-handoff.ts) | `sandbox.handoff` — hand the desktop to a person, wait for Done, take it back if they don't answer | `npx tsx examples/desktop-handoff.ts` |
| [`browser-devtools.ts`](./browser-devtools.ts) | `sandbox.browser` — start `chromium` in a Playwright-template sandbox and drive it with Playwright over DevTools (needs `npm install playwright`) | `npx tsx examples/browser-devtools.ts` |
| [`process-pool.ts`](./process-pool.ts) | Manage several detached processes: start a pool, `list()`/`status()`, then `killAll()` | `npx tsx examples/process-pool.ts` |
| [`pty.ts`](./pty.ts) | `sandbox.pty` — interactive terminal over a WebSocket (needs `pnpm add -D ws @types/ws`) | `npx tsx examples/pty.ts` |
| [`preview-url.ts`](./preview-url.ts) | `sandbox.getUrl({ port })` — serve on a port, get its preview URL, rotate its slug, list and revoke ports | `npx tsx examples/preview-url.ts` |
| [`ssh-tunnel.ts`](./ssh-tunnel.ts) | `sandbox.ssh()` over a BYOI image — exec, `rsync` upload, and `ssh -L` port-forward through one tunnel (needs `pnpm add -D ws`) | `npx tsx examples/ssh-tunnel.ts` |

## Agents

| File | What it shows | Run |
|------|---------------|-----|
| [`create-agent.ts`](./create-agent.ts) | Agent lifecycle: create from a template → wait for Ready → drive its backing sandbox → update → pause → delete | `npx tsx examples/create-agent.ts` |
| [`agent-ports-audit.ts`](./agent-ports-audit.ts) | Agent preview port with a slug → list → audit page → `keepalive()` → revoke | `npx tsx examples/agent-ports-audit.ts` |
| [`agent-auto-resume.ts`](./agent-auto-resume.ts) | Use a paused agent without calling `resume()`; reports whether it woke by itself (explicit `agent.resume()` only on a 429 while still Paused) | `npx tsx examples/agent-auto-resume.ts` |
| [`agent-snapshot-fork-rollback.ts`](./agent-snapshot-fork-rollback.ts) | Agent snapshot → list snapshots → change a file → `fork()` (the fork has the change) → `rollback()` (the file is back) → clean up | `npx tsx examples/agent-snapshot-fork-rollback.ts` |

## Agent tools

| File | What it shows | Run |
|------|---------------|-----|
| [`agent-tools.ts`](./agent-tools.ts) | The sandbox tool contract for your own agent: declare tools from `DESCRIPTIONS` + `PARAMETERS`, then run scripted model tool calls through `tools.call(name, args)`, including `wait_s` and error results | `npx tsx examples/agent-tools.ts` |

## Agent frameworks (with an AI model)

These drive NeevCloud `gpt-oss-120b` over the OpenAI-compatible inference
endpoint, so add an inference key (falls back to `NEEV_API_KEY` if your sandbox
and inference keys are the same):

```sh
export NEEV_INFERENCE_API_KEY=...   # inference key
# inference endpoint defaults to https://inference.ai.neevcloud.com/v1
```

| File | Extra install | Run |
|------|---------------|-----|
| [`agents/ai-interpreter.ts`](./agents/ai-interpreter.ts) | none (only `@neevcloud/sdk` + `fetch`) | `npx tsx examples/agents/ai-interpreter.ts` |
| [`agents/langchain.ts`](./agents/langchain.ts) | `pnpm add -D @langchain/core @langchain/openai @langchain/langgraph zod` | `npx tsx examples/agents/langchain.ts` |
| [`agents/vercel-ai.ts`](./agents/vercel-ai.ts) | `pnpm add -D ai@^4 @ai-sdk/openai@^1 zod` | `npx tsx examples/agents/vercel-ai.ts` |
| [`agents/genkit.ts`](./agents/genkit.ts) | `pnpm add -D genkit @genkit-ai/compat-oai` | `npx tsx examples/agents/genkit.ts` |

`ai-interpreter.ts` is the highlight: the model writes shell, it runs in the
sandbox, and its output streams to your terminal live. See
[`agents/README.md`](./agents/README.md) for framework-by-framework detail.

> The `pnpm add -D` installs are just to run the examples in your working copy —
> they don't need to be committed.

## Step-by-step: run every example

Do the [Quick setup](#quick-setup-once) once, then run each in order. Each
example provisions a real sandbox, so the project needs available credits
(`create` returns `failed to validate funds` when they're exhausted).

**1. Lifecycle**
```sh
npx tsx examples/create-sandbox.ts
```
→ `created … (phase: Pending)` → `ready at https://….sandboxes.<region>…` → `metric series: …` → `paused …` → `deleted`.

**1a. Labels**
```sh
npx tsx examples/labels.ts
```
→ `created … labels: {"run":"run-…","role":"api"}` (and `worker`) → `label run=run-… → 2 sandbox(es)` → `run=run-…, role=worker → … {"run":"run-…","role":"worker"}` → `cleaned up`.

**1b. Snapshot, fork & rollback**
```sh
npx tsx examples/snapshot-fork-rollback.ts
```
→ `source … ready` → `snapshot … ready` → `forked … carries: captured-at-snapshot` → `rolled back …` → `cleaned up`.

**1c. Update: resize & re-scope egress**
```sh
npx tsx examples/update-resize-egress.ts
```
→ `ready … egress: github.com` → `updated … in one PATCH — egress: github.com → google.com` → `confirmed resources: {…}, egress: {…google.com…}` → `cleaned up`.

**1d. Crash detection: did `/workspace` survive?**
```sh
npx tsx examples/last-crash.ts
```
→ `ready … lastCrash: null` → `seeded /workspace/marker.txt` → `forcing an OOM …` → `exec died with the sandbox, as expected: Request timed out` → `lastCrash: {"at":"…","reason":"OOMKilled","storage_reset":true}` → `storage_reset: true — marker gone` → `re-seeded the workspace` → `cleaned up`.

**1e. Auto-resume**
```sh
npx tsx examples/auto-resume.ts
```
→ `ready: …` → `paused` → `woke in N.Ns` → `RESULT: woke automatically` (or `429 and still Paused …` → `resumed in N.Ns` → `RESULT: resumed explicitly` where automatic wake-up is off).

**1f. Agent auto-resume**
```sh
npx tsx examples/agent-auto-resume.ts
```
→ `created agent …` → `agent is Ready; wrote auto-resume-marker.txt …` → `agent paused (status: Paused)` → `file read back intact after N.Ns` → `agent status now: …` → `RESULT: woke automatically` (or `the read was refused with 429 …` → `RESULT: resumed explicitly` where automatic wake-up is off) → `deleted agent …`.

**1g. Agent snapshot, fork & rollback**
```sh
npx tsx examples/agent-snapshot-fork-rollback.ts
```
→ `ready: …` → `snapshot … is Ready` → `agent snapshots: before-change` → `forked: … (…)` → `fork has: modified state` → `after rollback, snapshot-demo (…) has: original state`.

**1h. Filesystem-only snapshot**

```sh
NEEV_SNAPSHOT_NAME=fs-demo npx tsx examples/filesystem-snapshot.ts
```
→ `[fs-snapshot] created sandbox …` → `[fs-snapshot] wrote demo/message.txt` → `[fs-snapshot] filesystem snapshot pending: … (status=Pending)` → `[fs-snapshot] ready: id=… type=filesystem status=Ready` → `[fs-snapshot] full snapshot pending: …` → `[fs-snapshot] ready: id=… type=full status=Ready` → `2 snapshot(s) of fs-snapshot-demo-…:` with one line per snapshot (`*` marks the ones just created) → `[fs-snapshot] deleting snapshot …` (×2) → `[fs-snapshot] deleting sandbox …`.

Set `NEEV_SANDBOX=<name or id>` to snapshot an existing, running sandbox instead (it is not deleted; its `/workspace` needs at least one file, since a filesystem snapshot of an empty workspace fails), and `NEEV_KEEP_SNAPSHOTS=1` to keep the snapshots. With `NEEV_SNAPSHOT_TYPE=bogus` it prints the API's error (`BadRequestError: HTTP 400 validation_error: …`) and exits 1.

**2. Streaming exec**
```sh
npx tsx examples/streaming-exec.ts
```
→ `line 1 … line 5`, each ~1s apart (the `+Nms` timestamps climb), then `exit 0`.

**2b. Filesystem operations**
```sh
npx tsx examples/files.ts
```
→ a live `change: create notes/todo.md` as it writes → `read back: …` → `stat → file, N bytes, rw-r--r--` → `moved …` → a listing of the workspace → `change: remove …` events → `deleted`.

**3. Parallel fan-out + metrics**
```sh
npx tsx examples/parallel-fanout.ts
```
→ three shard sums → `sum(1..3000) across 3 sandboxes = 4501500`.

**4. Metrics under load**
```sh
npx tsx examples/sandbox-metrics.ts
```
→ per-burst readouts; `disk_usage_bytes` carries real points (`cpu`/`memory` depend on the environment's metrics pipeline).

**5. Long-running processes**
```sh
npx tsx examples/processes.ts
```
→ `started proc_…` → a few live `stdout: tick N` lines (via `follow`) → `polled N entries …` → `tracked processes: …` → `kill signalled=true` → `final state=exited exitCode=…`.

**6. Process pool**
```sh
npx tsx examples/process-pool.ts
```
→ `started 3 workers: …` → `list → …(running)…` → `worker 0 status: state=running …` → `killAll signalled 3 process(es)` → each `worker … → state=exited`.

The remaining examples need an AI model — set `NEEV_INFERENCE_API_KEY` (see above).

**7. AI code-interpreter** (no extra deps) — the highlight
```sh
npx tsx examples/agents/ai-interpreter.ts
```
→ a step-by-step transcript: model call (+token usage) → `run_shell` → output streaming live → `✅ final answer`.

**8. LangChain**
```sh
pnpm add -D @langchain/core @langchain/openai @langchain/langgraph zod
npx tsx examples/agents/langchain.ts
```
→ `3fb3a134aebfd0bf072b02b4096612a39e201593853091c52510d37adc3d98de` (SHA-256 of `neev`).

**9. Vercel AI SDK**
```sh
pnpm add -D ai@^4 @ai-sdk/openai@^1 zod
npx tsx examples/agents/vercel-ai.ts
```
→ same digest, via the Vercel AI SDK tool loop.

**10. Genkit**
```sh
pnpm add -D genkit @genkit-ai/compat-oai
npx tsx examples/agents/genkit.ts
```
→ same digest, via Genkit + `@genkit-ai/compat-oai`.

## Environment reference

| Variable | Used by | Default |
|----------|---------|---------|
| `NEEV_API_KEY` | all | — (required) |
| `NEEV_ORG_ID` | all | — (required) |
| `NEEV_PROJECT_ID` | all | — (required) |
| `NEEV_SANDBOX` | `filesystem-snapshot.ts` | unset (creates and deletes its own sandbox); a name or id snapshots that existing sandbox |
| `NEEV_SNAPSHOT_NAME` | `filesystem-snapshot.ts` | unnamed |
| `NEEV_SNAPSHOT_TYPE` | `filesystem-snapshot.ts` | `filesystem` |
| `NEEV_KEEP_SNAPSHOTS` | `filesystem-snapshot.ts` | unset (snapshots are deleted at the end); `1` keeps them |
| `NEEV_AGENT_TEMPLATE` | `create-agent.ts`, `agent-ports-audit.ts`, `agent-auto-resume.ts`, `agent-snapshot-fork-rollback.ts` | `claude-code` |
| `NEEV_INFERENCE_API_KEY` | model examples | falls back to `NEEV_API_KEY` |
| `NEEV_INFERENCE_BASE_URL` | model examples | `https://inference.ai.neevcloud.com/v1` |

## Notes

- Sandbox file paths are relative to the workspace, or absolute inside it — a path outside the workspace is refused.
- `sb-ubuntu-26-04-dev` ships `bash`, `python3` and `node`. `sh -c` works on every
  template; find the others with `neev.templates.list()`.
- Progress/transcript output goes to **stderr**; an example's result goes to **stdout**.
