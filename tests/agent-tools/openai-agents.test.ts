import {
  Agent,
  type FunctionTool,
  RunContext,
  Runner,
  ToolCallError,
  Usage,
  setTracingDisabled,
} from "@openai/agents";
import { describe, expect, it } from "vitest";
import { PARAMETERS } from "../../src/agent-tools.js";
import { toOpenAIAgents } from "../../src/agent-tools/openai-agents.js";
import { AuthenticationError } from "../../src/errors.js";
import {
  ALL,
  IMAGE_TEXT,
  SCREENSHOT_STEP,
  SCREENSHOT_TEXT,
  TOKEN,
  UNCHANGED_TEXT,
  fakeComputerTools,
  fakeTools,
} from "./sandbox.js";

setTracingDisabled(true);

// Calls one built tool the way the runner does, with the model's raw JSON arguments.
const invoke = async (built: FunctionTool[], name: string, raw: string): Promise<string> =>
  (await built.find((t) => t.name === name)?.invoke(new RunContext(), raw)) as string;

// A model that calls a tool once with raw arguments, then answers; keeps every input it was sent.
function scriptedModel(raw: string, name = "read_file") {
  const steps = [
    {
      output: [
        {
          type: "function_call",
          callId: "c1",
          name,
          arguments: raw,
          status: "completed",
        },
      ],
    },
    {
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: "done" }],
        },
      ],
    },
  ];
  const inputs: unknown[] = [];
  return {
    inputs,
    async getResponse(request: { input: unknown }) {
      inputs.push(request.input);
      return { ...steps.shift(), usage: new Usage() };
    },
    async *getStreamedResponse() {},
  };
}

describe("toOpenAIAgents", () => {
  it("builds every enabled tool, in order, with the schema and strict off", () => {
    const { tools } = fakeTools(ALL);
    const built = toOpenAIAgents(tools);
    expect(built.map((t) => t.name)).toEqual(tools.names());
    for (const t of built) {
      expect(t.description).toBe(tools.specs().find((s) => s.name === t.name)?.description);
      expect(t.parameters).toEqual(PARAMETERS[t.name as keyof typeof PARAMETERS]);
      expect(t.parameters).not.toBe(PARAMETERS[t.name as keyof typeof PARAMETERS]);
      expect(t.strict).toBe(false);
    }
  });

  it("returns the tool result as JSON text", async () => {
    const { tools, calls } = fakeTools();
    expect(
      JSON.parse(await invoke(toOpenAIAgents(tools), "read_file", '{"path": "a.txt"}')),
    ).toEqual({
      content: "content",
    });
    expect(calls).toEqual([["read", "a.txt"]]);
  });

  it("returns a screenshot as an image output with the display size", async () => {
    const { tools, calls } = await fakeComputerTools();
    const built = toOpenAIAgents(tools);
    expect(
      await built.find((t) => t.name === "computer_screenshot")?.invoke(new RunContext(), "{}"),
    ).toEqual([
      { type: "image", image: { data: "AQL/", mediaType: "image/jpeg" } },
      { type: "text", text: SCREENSHOT_TEXT },
    ]);
    expect(calls).toEqual([["batch", [SCREENSHOT_STEP]]]);
  });

  it.each([
    [
      "an unchanged screen as text alone",
      "computer_screenshot",
      { if_changed_since: TOKEN },
      UNCHANGED_TEXT,
    ],
    ["a result without an image as JSON", "computer_key", { key: "enter" }, '{"ok":true}'],
  ])("returns %s", async (_name, tool, args, want) => {
    const { tools } = await fakeComputerTools();
    expect(await invoke(toOpenAIAgents(tools), tool, JSON.stringify(args))).toBe(want);
  });

  it("returns a screenshot_after as an image before the result", async () => {
    const { tools } = await fakeComputerTools();
    expect(
      await invoke(toOpenAIAgents(tools), "computer_key", '{"key": "a", "screenshot_after": true}'),
    ).toEqual([
      { type: "image", image: { data: "AQL/", mediaType: "image/jpeg" } },
      { type: "text", text: IMAGE_TEXT },
      { type: "text", text: '{"ok":true}' },
    ]);
  });

  it("hands the screenshot to the model as an input image", async () => {
    const { tools } = await fakeComputerTools();
    const model = scriptedModel("{}", "computer_screenshot");
    await new Runner().run(
      new Agent({ name: "a", model: model as never, tools: toOpenAIAgents(tools) }),
      "go",
    );
    const sent = model.inputs[1] as Array<{ type: string; output: unknown }>;
    expect(sent.find((i) => i.type === "function_call_result")?.output).toEqual([
      { type: "input_image", image: "data:image/jpeg;base64,AQL/" },
      { type: "input_text", text: SCREENSHOT_TEXT },
    ]);
  });

  it("returns invalid arguments to the model without a sandbox call", async () => {
    const { tools, calls } = fakeTools();
    const out = JSON.parse(await invoke(toOpenAIAgents(tools), "read_file", '{"file": "x"}'));
    expect(out.error).toMatch(/^invalid arguments for read_file/);
    expect(calls).toEqual([]);
  });

  it("rethrows a fatal call", async () => {
    await expect(
      invoke(toOpenAIAgents(fakeTools().tools), "read_file", '{"path": "boom.txt"}'),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("ends Runner.run with a fatal call's error", async () => {
    const model = scriptedModel('{"path": "boom.txt"}');
    const agent = new Agent({
      name: "a",
      model: model as never,
      tools: toOpenAIAgents(fakeTools().tools),
    });
    // The runner wraps it; the sandbox's own error is kept as its error.
    const err = await new Runner().run(agent, "go").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolCallError);
    expect((err as ToolCallError).error).toBeInstanceOf(AuthenticationError);
    expect(model.inputs).toHaveLength(1);
  });

  it("lets the runner answer arguments that are not JSON", async () => {
    const { tools, calls } = fakeTools();
    const model = scriptedModel("{not json");
    await new Runner().run(
      new Agent({ name: "a", model: model as never, tools: toOpenAIAgents(tools) }),
      "go",
    );
    const sent = model.inputs[1] as Array<{ type: string; output: { text: string } }>;
    expect(sent.find((i) => i.type === "function_call_result")?.output.text).toMatch(
      /parsing tool arguments/,
    );
    expect(calls).toEqual([]);
  });
});
