import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APIConnectionError,
  BrowserNotRunningError,
  Neev,
  NeevError,
  PermissionDeniedError,
  PreconditionFailedError,
  SandboxConnection,
} from "../src/index.js";
import { json, mockFetch, sandboxData } from "./helpers.js";

const VERSION = { Browser: "Chrome/140.0", "Protocol-Version": "1.3" };
// A fresh Response per use, since a body reads only once.
const notRunning = () =>
  json(412, {
    reason_code: "failed_precondition",
    reason: "browser_not_running",
    message: "no browser is listening",
  });
const CDP = {
  url: "wss://sbx.example/v1/browser/cdp",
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

  it.each([
    ["https://sbx.example/", "wss://sbx.example/v1/browser/cdp"],
    ["https://sbx.example/base", "wss://sbx.example/base/v1/browser/cdp"],
    ["http://localhost:8080", "ws://localhost:8080/v1/browser/cdp"],
  ])(
    "success: cdpUrl turns connect URL %s into %s with the auth header",
    async (connectUrl, url) => {
      const mock = mockFetch([]);
      const conn = new SandboxConnection({
        connectUrl,
        apiKey: "k",
        dispatch: (req) => mock.fetch(req),
      });
      expect(await conn.browser.cdpUrl()).toEqual({ url, headers: { authorization: "Bearer k" } });
      expect(mock.calls).toHaveLength(0);
    },
  );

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

  it("success: version gets the browser's version, which has no WebSocket URL", async () => {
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

  it("success: connectPlaywright checks the browser, then connects over the wss URL", async () => {
    const { conn, calls } = connection([json(200, VERSION)]);
    const fake = fakeChromium();
    expect(await conn.browser.connectPlaywright(fake.chromium, { timeout: 5000 })).toBe(
      fake.browser,
    );
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v1/browser/cdp/json/version"]);
    expect(fake.calls).toEqual([
      ["wss://sbx.example/v1/browser/cdp", { headers: CDP.headers, timeout: 5000 }],
    ]);
  });

  describe("waiting for a browser that is starting", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([1, 3, 10])(
      "success: connects after %i not-running replies, retrying every 500 ms",
      async (n) => {
        const { conn, calls } = connection([
          ...Array.from({ length: n }, notRunning),
          json(200, VERSION),
        ]);
        const fake = fakeChromium();
        const started = Date.now();
        const connected = conn.browser.connectPlaywright(fake.chromium);
        await vi.runAllTimersAsync();
        expect(await connected).toBe(fake.browser);
        expect(calls).toHaveLength(n + 1);
        expect(Date.now() - started).toBe(n * 500);
        expect(fake.calls).toHaveLength(1);
      },
    );

    it.each([
      ["the default 15 s", undefined, 31],
      ["a 1200 ms startTimeout", 1200, 4],
      ["startTimeout 0", 0, 1],
    ])(
      "failure: gives up after %s with BrowserNotRunningError and never connects",
      async (_name, startTimeout, tries) => {
        const { conn, calls } = connection(Array.from({ length: 40 }, notRunning));
        const fake = fakeChromium();
        const connected = conn.browser
          .connectPlaywright(fake.chromium, { startTimeout })
          .catch((e: unknown) => e);
        await vi.runAllTimersAsync();
        expect(await connected).toBeInstanceOf(BrowserNotRunningError);
        expect(calls).toHaveLength(tries);
        expect(fake.calls).toEqual([]);
      },
    );

    it("failure: another error is not retried", async () => {
      const { conn, calls } = connection([json(403, { reason_code: "permission_denied" })]);
      const fake = fakeChromium();
      const connected = conn.browser.connectPlaywright(fake.chromium).catch((e: unknown) => e);
      await vi.runAllTimersAsync();
      expect(await connected).toBeInstanceOf(PermissionDeniedError);
      expect(calls).toHaveLength(1);
      expect(fake.calls).toEqual([]);
    });

    it.each([
      ["while waiting between tries", 250],
      ["before the first try", -1],
    ])("failure: an abort %s stops the wait", async (_name, abortAt) => {
      const { conn, calls } = connection(Array.from({ length: 5 }, notRunning));
      const fake = fakeChromium();
      const controller = new AbortController();
      if (abortAt < 0) controller.abort();
      else setTimeout(() => controller.abort(), 600 + abortAt);
      const connected = conn.browser
        .connectPlaywright(fake.chromium, { signal: controller.signal })
        .catch((e: unknown) => e);
      await vi.runAllTimersAsync();
      expect(await connected).toBeInstanceOf(APIConnectionError);
      expect(calls.length).toBeLessThanOrEqual(2);
      expect(fake.calls).toEqual([]);
    });
  });

  it("success: connectPlaywright loads playwright when no chromium is given", async () => {
    const fake = fakeChromium();
    vi.doMock("playwright", () => ({ chromium: fake.chromium }));
    const { conn } = connection([json(200, VERSION)]);
    expect(await conn.browser.connectPlaywright()).toBe(fake.browser);
    expect(fake.calls).toEqual([[CDP.url, { headers: CDP.headers, timeout: undefined }]]);
  });

  it.each([
    [
      "is not installed",
      () => {
        throw new Error("Cannot find package 'playwright'");
      },
    ],
    ["has no chromium", () => ({ firefox: {} })],
  ])("failure: connectPlaywright says to install Playwright when it %s", async (_name, mod) => {
    vi.doMock("playwright", mod);
    const { conn, calls } = connection([]);
    const err = (await conn.browser.connectPlaywright().catch((e) => e)) as Error;
    expect(err).toBeInstanceOf(NeevError);
    expect(err.message).toBe(
      "connectPlaywright needs Playwright. Install it with `npm install playwright`, or pass its `chromium`.",
    );
    expect(calls).toHaveLength(0);
  });
});
