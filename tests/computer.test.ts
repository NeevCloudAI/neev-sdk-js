import { describe, expect, it } from "vitest";
import {
  ComputerUseNotEnabledError,
  InternalServerError,
  Neev,
  NotFoundError,
  PreconditionFailedError,
  SandboxConnection,
} from "../src/index.js";
import { json, mockFetch, sandboxData } from "./helpers.js";

// A fresh Response per use, since a body reads only once.
const caps = () => json(200, { version: 1, features: ["interpreter", "computeruse"] });
const NOT_ENABLED =
  "computer use is not enabled on this sandbox; create it with desktop: { enabled: true } (at least 2 GB)";

// Builds a Ready sandbox handle, queueing the create response plus the runtime responses.
async function readySandbox(daemonQueue: Array<Response | Error>) {
  const mock = mockFetch([
    json(201, sandboxData({ connect_url: "https://sbx.example", phase: "Ready" })),
    ...daemonQueue,
  ]);
  const neev = new Neev({
    apiKey: "k",
    orgId: "org_test",
    projectId: "proj_test",
    fetch: mock.fetch,
  });
  const sandbox = await neev.sandboxes.create({ name: "demo", desktop: { enabled: true } });
  return { sandbox, calls: mock.calls };
}

describe("computer", () => {
  it("success: create sends the desktop option", async () => {
    const { calls } = await readySandbox([]);
    expect(calls[0]?.body).toMatchObject({ name: "demo", desktop: { enabled: true } });
  });

  it("success: checks capabilities once, then sends each call", async () => {
    const { sandbox, calls } = await readySandbox([
      caps(),
      json(200, { ready: true, display: { kind: "x11", width: 1280, height: 720 } }),
      json(200, { x: 1, y: 2 }),
    ]);
    expect(await sandbox.computer.status()).toEqual({
      ready: true,
      display: { kind: "x11", width: 1280, height: 720 },
    });
    expect(await sandbox.computer.move(1, 2)).toEqual({ x: 1, y: 2 });

    expect(calls.slice(1).map((c) => [c.method, new URL(c.url).pathname])).toEqual([
      ["GET", "/capabilities"],
      ["POST", "/v1/computeruse/status"],
      ["POST", "/v1/computeruse/mouse/move"],
    ]);
    expect(calls[2]?.headers.get("authorization")).toBe("Bearer k");
    expect(calls[2]?.body).toEqual({});
  });

  it.each([
    {
      name: "move",
      run: (c: SandboxConnection) => c.computer.move(10, 20),
      route: "mouse/move",
      body: { x: 10, y: 20 },
    },
    {
      name: "click with defaults",
      run: (c: SandboxConnection) => c.computer.click(10, 20),
      route: "mouse/click",
      body: { x: 10, y: 20 },
    },
    {
      name: "double right click",
      run: (c: SandboxConnection) => c.computer.click(10, 20, { button: "right", double: true }),
      route: "mouse/click",
      body: { x: 10, y: 20, button: "right", double: true },
    },
    {
      name: "drag",
      run: (c: SandboxConnection) => c.computer.drag(1, 2, 3, 4, { button: "middle" }),
      route: "mouse/drag",
      body: { x: 1, y: 2, to_x: 3, to_y: 4, button: "middle" },
    },
    {
      name: "scroll",
      run: (c: SandboxConnection) => c.computer.scroll(5, 6, "down", { amount: 3 }),
      route: "mouse/scroll",
      body: { x: 5, y: 6, direction: "down", amount: 3 },
    },
    {
      name: "type",
      run: (c: SandboxConnection) => c.computer.type("hello"),
      route: "keyboard/type",
      body: { text: "hello" },
    },
    {
      name: "key",
      run: (c: SandboxConnection) => c.computer.key("ctrl+a"),
      route: "keyboard/key",
      body: { key: "ctrl+a" },
    },
  ])("success: $name sends its route and body", async ({ run, route, body }) => {
    const mock = mockFetch([caps(), json(200, { x: 0, y: 0 })]);
    const conn = new SandboxConnection({
      connectUrl: "https://sbx.example/",
      apiKey: "k",
      dispatch: (req) => mock.fetch(req),
    });
    await run(conn);
    const call = mock.calls[1];
    expect(call?.url).toBe(`https://sbx.example/v1/computeruse/${route}`);
    expect(call?.headers.get("content-type")).toBe("application/json");
    expect(call?.body).toEqual(body);
  });

  it("success: screenshot returns the bytes and their type", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const { sandbox, calls } = await readySandbox([
      caps(),
      new Response(jpeg, { status: 200, headers: { "content-type": "image/jpeg" } }),
    ]);
    const shot = await sandbox.computer.screenshot({ format: "jpeg", quality: 60 });
    expect(shot).toEqual({ data: jpeg, contentType: "image/jpeg" });
    expect(calls[2]?.url).toBe("https://sbx.example/v1/computeruse/screenshot");
    expect(calls[2]?.body).toEqual({ format: "jpeg", quality: 60 });
  });

  it("success: screenshot falls back to the asked format's type", async () => {
    const { sandbox, calls } = await readySandbox([
      caps(),
      new Response(new Uint8Array([0x89, 0x50]), { status: 200 }),
    ]);
    const shot = await sandbox.computer.screenshot();
    expect(shot.contentType).toBe("image/png");
    expect(shot.data).toEqual(new Uint8Array([0x89, 0x50]));
    expect(calls[2]?.body).toEqual({});
  });

  it("success: batch passes steps through and reports the failing step", async () => {
    const steps = [
      { action: "click", x: 640, y: 60 },
      { action: "type", text: "news" },
      { action: "wait", wait_ms: 500 },
      { action: "screenshot", format: "png" },
    ] as const;
    const { sandbox, calls } = await readySandbox([
      caps(),
      json(200, {
        results: [{ x: 640, y: 60 }, {}],
        failed_at: 2,
        error: { reason: "out_of_bounds", message: "nope" },
      }),
    ]);
    const result = await sandbox.computer.batch([...steps]);
    expect(calls[2]?.url).toBe("https://sbx.example/v1/computeruse/batch");
    expect(calls[2]?.body).toEqual({ steps });
    expect(result).toEqual({
      results: [{ x: 640, y: 60 }, {}],
      failedAt: 2,
      error: { reason: "out_of_bounds", message: "nope" },
    });
  });

  it("failure: capability missing throws without calling the route, and is cached", async () => {
    const { sandbox, calls } = await readySandbox([json(200, { features: ["interpreter"] })]);
    await expect(sandbox.computer.status()).rejects.toThrow(ComputerUseNotEnabledError);
    const err = await sandbox.computer.key("enter").catch((e) => e);
    expect(err).toBeInstanceOf(ComputerUseNotEnabledError);
    expect(err.message).toBe(NOT_ENABLED);
    expect(calls).toHaveLength(2);
  });

  it.each([
    [["interpreter", "computeruse"], true],
    [["interpreter"], false],
  ])("success: isEnabled reports %j as %s and shares the cached check", async (features, want) => {
    const { sandbox, calls } = await readySandbox([json(200, { features })]);
    expect(await sandbox.computer.isEnabled()).toBe(want);
    expect(await sandbox.computer.isEnabled()).toBe(want);
    expect(calls).toHaveLength(2);
  });

  it.each([
    ["404 page not found\n", "text/plain; charset=utf-8"],
    ["", "text/plain"],
  ])(
    "failure: an older daemon's plain-text 404 %j on capabilities means no desktop, cached",
    async (body, type) => {
      const { sandbox, calls } = await readySandbox([
        new Response(body || null, { status: 404, headers: { "content-type": type } }),
      ]);
      expect(await sandbox.computer.isEnabled()).toBe(false);
      const err = await sandbox.computer.click(1, 1).catch((e) => e);
      expect(err).toBeInstanceOf(ComputerUseNotEnabledError);
      expect(err.message).toBe(NOT_ENABLED);
      expect(calls.filter((c) => c.url.endsWith("/capabilities"))).toHaveLength(1);
    },
  );

  it("failure: a JSON 404 on capabilities stays a NotFoundError and is not cached", async () => {
    const { sandbox, calls } = await readySandbox([
      json(404, { reason_code: "not_found", message: "sandbox not found" }),
      caps(),
    ]);
    await expect(sandbox.computer.isEnabled()).rejects.toBeInstanceOf(NotFoundError);
    expect(await sandbox.computer.isEnabled()).toBe(true);
    expect(calls.filter((c) => c.url.endsWith("/capabilities"))).toHaveLength(2);
  });

  it("failure: a 404 from a deleted sandbox stays a NotFoundError", async () => {
    const { sandbox } = await readySandbox([json(404, { reason_code: "not_found" })]);
    await expect(sandbox.computer.move(1, 1)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("success: concurrent first calls share one capability check", async () => {
    const { sandbox, calls } = await readySandbox([
      caps(),
      json(200, { x: 1, y: 1 }),
      json(200, { x: 2, y: 2 }),
    ]);
    await Promise.all([sandbox.computer.move(1, 1), sandbox.computer.move(2, 2)]);
    expect(calls.filter((c) => c.url.endsWith("/capabilities"))).toHaveLength(1);
    expect(calls).toHaveLength(4);
  });

  it("failure: a failed capability check is retried on the next call", async () => {
    const { sandbox, calls } = await readySandbox([
      json(500, { reason_code: "internal" }),
      caps(),
      json(200, { x: 1, y: 1 }),
    ]);
    await expect(sandbox.computer.move(1, 1)).rejects.toBeInstanceOf(InternalServerError);
    expect(await sandbox.computer.move(1, 1)).toEqual({ x: 1, y: 1 });
    expect(calls.filter((c) => c.url.endsWith("/capabilities"))).toHaveLength(2);
  });

  it("failure: 412 computeruse_not_enabled becomes the typed error", async () => {
    const { sandbox } = await readySandbox([
      caps(),
      json(412, {
        reason_code: "failed_precondition",
        reason: "computeruse_not_enabled",
        message: "this sandbox was created without a desktop",
      }),
    ]);
    const err = await sandbox.computer.click(1, 1).catch((e) => e);
    expect(err).toBeInstanceOf(ComputerUseNotEnabledError);
    expect(err.message).toBe(NOT_ENABLED);
    expect(err.cause).toBeInstanceOf(PreconditionFailedError);
  });

  it("failure: another 412 stays an APIError", async () => {
    const { sandbox } = await readySandbox([
      caps(),
      json(412, { reason_code: "failed_precondition", reason: "something_else" }),
    ]);
    const err = await sandbox.computer.type("x").catch((e) => e);
    expect(err).toBeInstanceOf(PreconditionFailedError);
    expect(err).not.toBeInstanceOf(ComputerUseNotEnabledError);
  });
});
