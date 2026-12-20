// The NeevCloud sandbox tools as Vercel AI SDK tools.

import { type JSONSchema7, type Tool, jsonSchema, tool } from "ai";
import {
  FatalGuard,
  type SandboxTools,
  type ToolName,
  type ToolResult,
  isUnchangedResult,
  toolContent,
} from "../agent-tools.js";

// The tools whose result can be an image or plain text.
const CONTENT_TOOLS: readonly ToolName[] = [
  "computer_screenshot",
  "computer_click",
  "computer_type",
  "computer_key",
];

/** Tools for generateText/streamText, and the guard that stops the run on a fatal call. */
export interface AiSdkTools {
  tools: Record<string, Tool>;
  guard: FatalGuard;
}

/**
 * Returns the enabled sandbox tools; pass `abortSignal: guard.signal` and call `guard.raiseIfFailed()` after the run, also when it throws.
 * @example
 * const { tools, guard } = toAiSdk(new SandboxTools(sandbox));
 * try {
 *   await generateText({ model, tools, stopWhen: stepCountIs(12), abortSignal: guard.signal, prompt });
 * } finally {
 *   guard.raiseIfFailed();
 * }
 */
export function toAiSdk(tools: SandboxTools): AiSdkTools {
  const guard = new FatalGuard();
  const entries = tools.specs().map((spec) => [
    spec.name,
    tool({
      description: spec.description,
      // jsonSchema() does not validate; call() returns a bad call to the model as an error result.
      inputSchema: jsonSchema(structuredClone(spec.parameters) as JSONSchema7),
      execute: (args: unknown) => guard.call(spec, args),
      ...(CONTENT_TOOLS.includes(spec.name) ? { toModelOutput: contentOutput } : {}),
    }),
  ]);
  return { tools: Object.fromEntries(entries), guard };
}

// AI SDK 5 passes the output itself and takes "media"; 6 and 7 pass { toolCallId, input, output } and take "image-data".
function contentOutput(arg: unknown) {
  const v6 = typeof arg === "object" && arg !== null && "toolCallId" in arg && "output" in arg;
  const result = (v6 ? (arg as { output: unknown }).output : arg) as ToolResult;
  if (isUnchangedResult(result)) return { type: "text" as const, value: result.text };
  const content = toolContent(result);
  if (!content.some((block) => block.type === "image")) {
    return { type: "json" as const, value: result as never };
  }
  return {
    type: "content" as const,
    value: content.map((block) =>
      block.type === "image"
        ? ({
            type: v6 ? "image-data" : "media",
            data: block.data,
            mediaType: block.media_type,
          } as never)
        : block,
    ),
  };
}
