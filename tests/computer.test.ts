import { describe, expect, it } from "vitest";
import type { PointerOptions } from "../src/computer.js";
import {
  APIError,
  BadRequestError,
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
    expect(shot).toEqual({ unchanged: false, data: jpeg, contentType: "image/jpeg" });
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

  it("success: screenshot sends every option and reads the reply headers", async () => {
    const png = new Uint8Array([0x89, 0x50]);
    const { sandbox, calls } = await readySandbox([
      caps(),
      new Response(png, {
        status: 200,
        headers: {
          "content-type": "image/png",
          "x-display-width": "1280",
          "x-display-height": "720",
          "x-screenshot-scale": "0.8",
          "x-screenshot-token": "BBBBBBBBBBBBBBBB",
          "x-changed-region": "32,64,96,128",
        },
      }),
    ]);
    const shot = await sandbox.computer.screenshot({
      format: "png",
      scaleTo: "wxga",
      maxLongEdge: 1024,
      region: { x: 0, y: 0, w: 640, h: 360 },
      ifChangedSince: "AAAAAAAAAAAAAAAA",
      changedRegionOnly: true,
    });
    expect(calls[2]?.body).toEqual({
      format: "png",
      scale_to: "wxga",
      max_long_edge: 1024,
      region: { x: 0, y: 0, w: 640, h: 360 },
      if_changed_since: "AAAAAAAAAAAAAAAA",
      changed_region_only: true,
    });
    expect(shot).toEqual({
      unchanged: false,
      data: png,
      contentType: "image/png",
      token: "BBBBBBBBBBBBBBBB",
      scale: 0.8,
      displayWidth: 1280,
      displayHeight: 720,
      changedRegion: { x: 32, y: 64, w: 96, h: 128 },
    });
  });

  it.each([
    ["absent", {}],
    [
      "malformed",
      {
        "x-display-width": "wide",
        "x-display-height": " ",
        "x-screenshot-scale": "NaN",
        "x-screenshot-token": "",
        "x-changed-region": "1,2,3",
      },
    ],
    ["a region with a non-number", { "x-changed-region": "1,2,3,x" }],
    ["a negative region", { "x-changed-region": "-1,2,3,4" }],
  ])("success: screenshot leaves %s headers out", async (_name, headers) => {
    const { sandbox } = await readySandbox([
      caps(),
      new Response(new Uint8Array([1]), { status: 200, headers }),
    ]);
    const shot = await sandbox.computer.screenshot();
    expect(shot).toEqual({ unchanged: false, data: new Uint8Array([1]), contentType: "image/png" });
  });

  it.each([
    ["the header's token", { "x-screenshot-token": "CCCCCCCCCCCCCCCC" }, "CCCCCCCCCCCCCCCC"],
    ["the sent token when the header is missing", {}, "AAAAAAAAAAAAAAAA"],
  ])("success: a 304 is unchanged with %s", async (_name, headers, token) => {
    const { sandbox } = await readySandbox([caps(), new Response(null, { status: 304, headers })]);
    const shot = await sandbox.computer.screenshot({ ifChangedSince: "AAAAAAAAAAAAAAAA" });
    expect(shot).toEqual({ unchanged: true, token });
  });

  it("failure: a 304 on another route is an error", async () => {
    const { sandbox } = await readySandbox([caps(), new Response(null, { status: 304 })]);
    await expect(sandbox.computer.windows()).rejects.toBeInstanceOf(APIError);
  });

  it.each([
    {
      name: "move in scaled pixels",
      run: (c: SandboxConnection) =>
        c.computer.move(1, 2, { coordinateSpace: "scaled", scaleTo: "xga" }),
      route: "mouse/move",
      body: { x: 1, y: 2, coordinate_space: "scaled", scale_to: "xga" },
    },
    {
      name: "click with a screenshot after",
      run: (c: SandboxConnection) =>
        c.computer.click(1, 2, {
          coordinateSpace: "scaled",
          maxLongEdge: 800,
          screenshotAfter: true,
          format: "jpeg",
          quality: 70,
        }),
      route: "mouse/click",
      body: {
        x: 1,
        y: 2,
        coordinate_space: "scaled",
        max_long_edge: 800,
        screenshot_after: true,
        format: "jpeg",
        quality: 70,
      },
    },
    {
      name: "drag in scaled pixels",
      run: (c: SandboxConnection) =>
        c.computer.drag(1, 2, 3, 4, { coordinateSpace: "scaled", scaleTo: "wxga" }),
      route: "mouse/drag",
      body: { x: 1, y: 2, to_x: 3, to_y: 4, coordinate_space: "scaled", scale_to: "wxga" },
    },
    {
      name: "scroll with a screenshot after",
      run: (c: SandboxConnection) => c.computer.scroll(5, 6, "up", { screenshotAfter: true }),
      route: "mouse/scroll",
      body: { x: 5, y: 6, direction: "up", screenshot_after: true },
    },
    {
      name: "type with a scaled screenshot after",
      run: (c: SandboxConnection) =>
        c.computer.type("hi", { screenshotAfter: true, scaleTo: "xga", format: "png" }),
      route: "keyboard/type",
      body: { text: "hi", screenshot_after: true, format: "png", scale_to: "xga" },
    },
    {
      name: "key with a screenshot after",
      run: (c: SandboxConnection) =>
        c.computer.key("enter", { screenshotAfter: true, quality: 50 }),
      route: "keyboard/key",
      body: { key: "enter", screenshot_after: true, quality: 50 },
    },
    {
      name: "position in display pixels",
      run: (c: SandboxConnection) => c.computer.position(),
      route: "mouse/position",
      body: {},
    },
    {
      name: "position in scaled pixels",
      run: (c: SandboxConnection) =>
        c.computer.position({ coordinateSpace: "scaled", maxLongEdge: 512 }),
      route: "mouse/position",
      body: { coordinate_space: "scaled", max_long_edge: 512 },
    },
    {
      name: "click with a scale and no coordinateSpace in scaled pixels",
      run: (c: SandboxConnection) => c.computer.click(1, 2, { scaleTo: "xga" }),
      route: "mouse/click",
      body: { x: 1, y: 2, coordinate_space: "scaled", scale_to: "xga" },
    },
    {
      name: "drag with maxLongEdge and no coordinateSpace in scaled pixels",
      run: (c: SandboxConnection) => c.computer.drag(1, 2, 3, 4, { maxLongEdge: 640 }),
      route: "mouse/drag",
      body: { x: 1, y: 2, to_x: 3, to_y: 4, coordinate_space: "scaled", max_long_edge: 640 },
    },
    {
      name: "scroll with a scale and an explicit display space",
      run: (c: SandboxConnection) =>
        c.computer.scroll(5, 6, "down", { coordinateSpace: "display", scaleTo: "wxga" }),
      route: "mouse/scroll",
      body: { x: 5, y: 6, direction: "down", coordinate_space: "display", scale_to: "wxga" },
    },
    {
      name: "position with a scale and no coordinateSpace in scaled pixels",
      run: (c: SandboxConnection) => c.computer.position({ scaleTo: "wxga" }),
      route: "mouse/position",
      body: { coordinate_space: "scaled", scale_to: "wxga" },
    },
    {
      name: "windows",
      run: (c: SandboxConnection) => c.computer.windows(),
      route: "display/windows",
      body: {},
    },
  ])("success: $name sends its route and body", async ({ run, route, body }) => {
    const mock = mockFetch([caps(), json(200, {})]);
    const conn = new SandboxConnection({
      connectUrl: "https://sbx.example",
      apiKey: "k",
      dispatch: (req) => mock.fetch(req),
    });
    await run(conn);
    expect(mock.calls[1]?.url).toBe(`https://sbx.example/v1/computeruse/${route}`);
    expect(mock.calls[1]?.body).toEqual(body);
  });

  const pointerCalls = [
    ["move", (c: SandboxConnection, o: PointerOptions) => c.computer.move(1, 2, o)],
    ["click", (c: SandboxConnection, o: PointerOptions) => c.computer.click(1, 2, o)],
    ["drag", (c: SandboxConnection, o: PointerOptions) => c.computer.drag(1, 2, 3, 4, o)],
    ["scroll", (c: SandboxConnection, o: PointerOptions) => c.computer.scroll(1, 2, "up", o)],
    ["position", (c: SandboxConnection, o: PointerOptions) => c.computer.position(o)],
  ] as const;

  it.each(
    pointerCalls.flatMap(([call, run]) => [
      { call, run, name: "scaleTo only", options: { scaleTo: "xga" }, want: "scaled" },
      { call, run, name: "maxLongEdge only", options: { maxLongEdge: 640 }, want: "scaled" },
      { call, run, name: "no scale", options: {}, want: undefined },
      {
        call,
        run,
        name: "an explicit scaled",
        options: { coordinateSpace: "scaled", maxLongEdge: 640 },
        want: "scaled",
      },
    ]),
  )("success: $call with $name sends coordinate_space $want", async ({ run, options, want }) => {
    const mock = mockFetch([caps(), json(200, { x: 1, y: 2 })]);
    const conn = new SandboxConnection({
      connectUrl: "https://sbx.example",
      apiKey: "k",
      dispatch: (req) => mock.fetch(req),
    });
    await run(conn, options as PointerOptions);
    expect((mock.calls[1]?.body as Record<string, unknown>).coordinate_space).toBe(want);
  });

  it.each(pointerCalls)(
    "failure: %s with a scale and an explicit display space surfaces the server's 400",
    async (_call, run) => {
      const mock = mockFetch([
        caps(),
        json(400, {
          reason_code: "invalid_argument",
          message: "scale_to and max_long_edge need coordinate_space scaled",
        }),
      ]);
      const conn = new SandboxConnection({
        connectUrl: "https://sbx.example",
        apiKey: "k",
        dispatch: (req) => mock.fetch(req),
      });
      const err = await run(conn, { coordinateSpace: "display", scaleTo: "xga" }).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestError);
      expect(err.message).toContain("need coordinate_space scaled");
      expect((mock.calls[1]?.body as Record<string, unknown>).coordinate_space).toBe("display");
    },
  );

  it("success: input calls return the pointer, the screenshot after and the windows", async () => {
    const screenshot = {
      format: "jpeg",
      width: 1024,
      height: 576,
      display_width: 1280,
      display_height: 720,
      scale: 0.8,
      data: "AQL/",
      token: "AAAAAAAAAAAAAAAA",
    };
    const windows = {
      windows: [{ id: 7, title: "Files", x: 0, y: 0, width: 640, height: 480, focused: true }],
      note: "titles are untrusted",
    };
    const { sandbox } = await readySandbox([
      caps(),
      json(200, { x: 10, y: 20, display_x: 13, display_y: 25, screenshot }),
      json(200, { screenshot }),
      json(200, {}),
      json(200, { x: 1, y: 2, display_x: 1, display_y: 2 }),
      json(200, windows),
    ]);
    const c = sandbox.computer;
    expect(await c.click(10, 20, { screenshotAfter: true })).toEqual({
      x: 10,
      y: 20,
      display_x: 13,
      display_y: 25,
      screenshot,
    });
    expect(await c.type("a", { screenshotAfter: true })).toEqual({ screenshot });
    expect(await c.key("enter")).toEqual({});
    expect(await c.position()).toEqual({ x: 1, y: 2, display_x: 1, display_y: 2 });
    expect(await c.windows()).toEqual(windows);
  });

  it("success: batch sends wait_stable, held keys and screenshot options", async () => {
    const steps = [
      { action: "key", key: "shift", hold: "down" },
      { action: "click", x: 1, y: 2, coordinate_space: "scaled", scale_to: "xga" },
      { action: "key", key: "shift", hold: "up" },
      { action: "wait_stable", quiet_ms: 300, timeout_ms: 2000 },
      {
        action: "screenshot",
        region: { x: 0, y: 0, w: 10, h: 10 },
        if_changed_since: "AAAAAAAAAAAAAAAA",
        changed_region_only: true,
      },
    ] as const;
    const results = [
      {},
      { x: 1, y: 2, display_x: 1, display_y: 3 },
      {},
      { waited_ms: 400, timed_out: false },
      { token: "AAAAAAAAAAAAAAAA", unchanged: true },
    ];
    const { sandbox, calls } = await readySandbox([caps(), json(200, { results })]);
    const result = await sandbox.computer.batch([...steps]);
    expect(calls[2]?.body).toEqual({ steps });
    expect(result).toEqual({ results, failedAt: undefined, error: undefined });
  });

  it("failure: 412 computeruse_not_enabled on a screenshot becomes the typed error", async () => {
    const { sandbox } = await readySandbox([
      caps(),
      json(412, { reason_code: "failed_precondition", reason: "computeruse_not_enabled" }),
    ]);
    await expect(sandbox.computer.screenshot()).rejects.toBeInstanceOf(ComputerUseNotEnabledError);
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
