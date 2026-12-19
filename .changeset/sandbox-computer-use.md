---
"@neevcloud/sdk": minor
---

Computer use: `sandbox.computer` sees and drives the desktop of a sandbox created with `desktop: { enabled: true }`. It has `status()`, `screenshot({ format?, quality? })` (returning the image bytes and their content type), `move`, `click`, `drag`, `scroll`, `type`, `key`, and `batch(steps)` for up to 32 steps in one call. On a sandbox without a desktop every call throws the new `ComputerUseNotEnabledError`. `sandboxes.create` takes `desktop`, and the `SandboxDesktop` type is exported. `sandbox.computer.isEnabled()` reports whether the sandbox has a desktop.

Agent tools: `await SandboxTools.create(sandbox, options)` adds `computer_screenshot`, `computer_click`, `computer_type` and `computer_key` when the sandbox has a desktop (`new SandboxTools()` never does). `toClaude`, `toOpenAIAgents` and `toAiSdk` return the screenshot to the model as an image with the display size.
