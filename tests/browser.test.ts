import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BrowserNotRunningError,
  Neev,
  NeevError,
  PreconditionFailedError,
  SandboxConnection,
} from "../src/index.js";
import { json, mockFetch, sandboxData } from "./helpers.js";

const VERSION = {
  Browser: "Chrome/140.0",
  webSocketDebuggerUrl: "wss://sbx.example/v1/browser/cdp",
};
// A fresh Response per use, since a body reads only once.
const notRunning = () =>
  json(412, {
    reason_code: "failed_precondition",
    reason: "browser_not_running",
    message: "no browser is listening",
  });
const CDP = {
  url: "https://sbx.example/v1/browser/cdp",
  headers: { authorization: "Bearer k" },
};

function connection(queue: Array<Response | Error>) {
  const mock = mockFetch(queue);
  const conn = new SandboxConnection({
    connectUrl: "https://sbx.example/",
    apiKey: "k",
    dispatch: (req) => mock.fetch(req),
  });
  return { conn, calls: mock.calls };
}

// A stand-in for Playwright's chromium that records how it was called.
function fakeChromium() {
  const calls: unknown[][] = [];
  const browser = { name: "browser" };
  return {
    calls,
    browser,
    chromium: {
      async connectOverCDP(url: string, options?: unknown) {
        calls.push([url, options]);
        return browser;
      },
    },
  };
}

describe("browser", () => {
  afterEach(() => {
    vi.doUnmock("playwright");
  });

  it("success: cdpUrl returns the https route and the auth header", async () => {
    const { conn, calls } = connection([]);
    expect(await conn.browser.cdpUrl()).toEqual(CDP);
    expect(calls).toHaveLength(0);
  });

  it("success: a sandbox handle resolves its connection first", async () => {
    const mock = mockFetch([
      json(201, sandboxData({ connect_url: "https://sbx.example", phase: "Ready" })),
      json(200, VERSION),
    ]);
    const neev = new Neev({ apiKey: "k", orgId: "o", projectId: "p", fetch: mock.fetch });
    const sandbox = await neev.sandboxes.create({ name: "demo" });
    expect(sandbox.browser).toBe(sandbox.browser);
    expect(await sandbox.browser.cdpUrl()).toEqual(CDP);
    expect(await sandbox.browser.version()).toEqual(VERSION);
    expect(mock.calls[1]?.url).toBe("https://sbx.example/v1/browser/cdp/json/version");
  });

  it("success: version gets the browser's version", async () => {
    const { conn, calls } = connection([json(200, VERSION)]);
    expect(await conn.browser.version()).toEqual(VERSION);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("https://sbx.example/v1/browser/cdp/json/version");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer k");
  });

  it("failure: 412 browser_not_running becomes the typed error", async () => {
    const { conn } = connection([notRunning()]);
    const err = await conn.browser.version().catch((e) => e);
    expect(err).toBeInstanceOf(BrowserNotRunningError);
    expect(err.message).toBe(
      "no browser is listening for DevTools in this sandbox: start a Chromium-based browser with --remote-debugging-port=9222, its own --user-data-dir and --no-sandbox, or run `chromium` in the Playwright template",
    );
    expect(err.cause).toBeInstanceOf(PreconditionFailedError);
  });

  it("failure: another 412 stays a PreconditionFailedError", async () => {
    const { conn } = connection([json(412, { reason_code: "failed_precondition", reason: "x" })]);
    const err = await conn.browser.version().catch((e) => e);
    expect(err).toBeInstanceOf(PreconditionFailedError);
    expect(err).not.toBeInstanceOf(BrowserNotRunningError);
  });

  it("success: connectPlaywright checks the browser, then connects over the https URL", async () => {
    const { conn, calls } = connection([json(200, VERSION)]);
    const fake = fakeChromium();
    expect(await conn.browser.connectPlaywright(fake.chromium, { timeout: 5000 })).toBe(
      fake.browser,
    );
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v1/browser/cdp/json/version"]);
    expect(fake.calls).toEqual([[CDP.url, { headers: CDP.headers, timeout: 5000 }]]);
  });

  it("failure: connectPlaywright without a browser throws the typed error and never connects", async () => {
    const { conn } = connection([notRunning()]);
    const fake = fakeChromium();
    await expect(conn.browser.connectPlaywright(fake.chromium)).rejects.toBeInstanceOf(
      BrowserNotRunningError,
    );
    expect(fake.calls).toEqual([]);
  });

  it("success: connectPlaywright loads playwright when no chromium is given", async () => {
    const fake = fakeChromium();
    vi.doMock("playwright", () => ({ chromium: fake.chromium }));
    const { conn } = connection([json(200, VERSION)]);
    expect(await conn.browser.connectPlaywright()).toBe(fake.browser);
    expect(fake.calls).toEqual([[CDP.url, { headers: CDP.headers, timeout: undefined }]]);
  });

  it.each([
    ["is not installed", undefined],
    ["has no chromium", () => ({ firefox: {} })],
  ])("failure: connectPlaywright says to install Playwright when it %s", async (_name, mod) => {
    if (mod) vi.doMock("playwright", mod);
    const { conn, calls } = connection([]);
    const err = (await conn.browser.connectPlaywright().catch((e) => e)) as Error;
    expect(err).toBeInstanceOf(NeevError);
    expect(err.message).toBe(
      "connectPlaywright needs Playwright. Install it with `npm install playwright`, or pass its `chromium`.",
    );
    expect(calls).toHaveLength(0);
  });
});
