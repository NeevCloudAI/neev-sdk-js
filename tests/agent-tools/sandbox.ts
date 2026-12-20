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

export const TOKEN = "AAAAAAAAAAAAAAAA";
const SHOT = { format: "jpeg", width: 1280, height: 720, data: "AQL/", token: TOKEN };

// SandboxTools over a fake sandbox with a desktop: screenshots are three JPEG bytes of 1280x720
// pixels, and a screenshot since TOKEN finds the screen unchanged.
export async function fakeComputerTools() {
  const calls: unknown[][] = [];
  const sandbox = {
    computer: {
      isEnabled: async () => true,
      async batch(steps: Array<{ if_changed_since?: string }>) {
        calls.push(["batch", steps]);
        const unchanged = steps[0]?.if_changed_since === TOKEN;
        return { results: [unchanged ? { token: TOKEN, unchanged: true } : SHOT] };
      },
      async key(key: string, options: { screenshotAfter?: boolean }) {
        calls.push(["key", key]);
        if (key === "boom") throw authError();
        return options.screenshotAfter ? { screenshot: SHOT } : {};
      },
    },
  };
  return { tools: await SandboxTools.create(sandbox as unknown as Sandbox), calls };
}

export const IMAGE_TEXT =
  "Screenshot of 1280x720 pixels. computer_click takes x and y in these pixels, from the top left corner, with the same scale_to or max_long_edge.";
export const SCREENSHOT_TEXT = `${IMAGE_TEXT} Token: ${TOKEN}; pass it as if_changed_since next time.`;
export const UNCHANGED_TEXT = `The screen has not changed since that token. Token: ${TOKEN}; pass it as if_changed_since next time.`;
export const SCREENSHOT_STEP = {
  action: "screenshot",
  format: "jpeg",
  quality: 80,
  scale_to: undefined,
  max_long_edge: undefined,
  region: undefined,
  if_changed_since: undefined,
  changed_region_only: undefined,
};
