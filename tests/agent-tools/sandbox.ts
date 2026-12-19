import { SandboxTools } from "../../src/agent-tools.js";
import { AuthenticationError } from "../../src/errors.js";
import type { Sandbox } from "../../src/sandbox.js";

// The fatal error a fake sandbox throws; its text carries ids that must never reach a model.
export const authError = () =>
  new AuthenticationError(401, { message: "invalid api key for /orgs/org-123" }, undefined);

// SandboxTools over a fake sandbox: run_command prints "hi", and reading "boom.txt" fails fatally.
export function fakeTools(options: ConstructorParameters<typeof SandboxTools>[1] = {}) {
  const calls: unknown[][] = [];
  const sandbox = {
    async exec(command: string, options: unknown) {
      calls.push(["exec", command, options]);
      return { exitCode: 0, stdout: "hi\n", stderr: "" };
    },
    files: {
      async read(path: string) {
        calls.push(["read", path]);
        if (path === "boom.txt") throw authError();
        return new TextEncoder().encode("content");
      },
    },
  };
  return { tools: new SandboxTools(sandbox as unknown as Sandbox, options), calls };
}

export const ALL = { allowPreview: true, allowRollback: true, allowProcesses: true };

// SandboxTools over a fake sandbox with a desktop: screenshots are three JPEG bytes on a 1280x720 display.
export async function fakeComputerTools() {
  const calls: unknown[][] = [];
  const sandbox = {
    computer: {
      isEnabled: async () => true,
      async status() {
        return { ready: true, display: { kind: "x11", width: 1280, height: 720 } };
      },
      async screenshot(options: unknown) {
        calls.push(["screenshot", options]);
        return { data: new Uint8Array([1, 2, 255]), contentType: "image/jpeg" };
      },
      async key(key: string) {
        calls.push(["key", key]);
        if (key === "boom") throw authError();
      },
    },
  };
  return { tools: await SandboxTools.create(sandbox as unknown as Sandbox), calls };
}

export const SCREENSHOT_TEXT =
  "Screenshot of the 1280x720 display; computer_click takes x and y in these pixels.";
