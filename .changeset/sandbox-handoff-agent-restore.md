---
"@neevcloud/sdk": minor
---

Hand a sandbox's desktop to a person: `sandbox.handoff({ message, timeoutSeconds? })` returns the handoff with the `url` to send them, `waitForHandoff(id, { timeoutMs?, signal? })` resolves once the desktop is released, and `cancelHandoff(id)` takes it back; `getHandoff(id)` reads one. The same calls are on `neev.sandboxes` by id. A second handoff throws `ConflictError` with code `handoff_active`, and a computer call while a person has control throws `ConflictError`.

Agent tools: on a sandbox with a desktop, `SandboxTools.create` also adds `computer_request_handoff`, `computer_wait_for_control` and `computer_take_back_control`, matching the sandbox MCP server.

Agents: `agent.restore(snapshotId, name)` and `neev.agents.restore(id, snapshotId, name)` make a new agent from one of an agent's Ready snapshots.

Errors: a 410 is `GoneError`, and `ErrorCode` includes `precondition_failed`, `handoff_active`, `gone` and `not_supported`.
