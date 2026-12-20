import {
  APIConnectionError,
  BrowserNotRunningError,
  NeevError,
  PreconditionFailedError,
} from "./errors.js";
import type { ConnectionResolver, SandboxConnection } from "./runtime.js";

const CDP_PATH = "/v1/browser/cdp";
const DEFAULT_START_TIMEOUT_MS = 15_000;
const START_RETRY_MS = 500;

// Where to reach the sandbox browser's DevTools and the headers to send there.
export interface BrowserCdpEndpoint {
  // The DevTools WebSocket: the sandbox's connect URL as wss (ws for http) plus the route.
  url: string;
  headers: Record<string, string>;
}

// The browser's /json/version, as the browser answers it.
export interface BrowserVersion {
  // Browser name and version.
  Browser?: string;
  [field: string]: unknown;
}

// The part of Playwright's `chromium` this needs, so Playwright stays an optional peer.
export interface PlaywrightChromium<Browser> {
  connectOverCDP(
    endpointURL: string,
    options?: { headers?: Record<string, string>; timeout?: number },
  ): Promise<Browser>;
}

export interface BrowserOptions {
  // Caller cancellation signal.
  signal?: AbortSignal;
}

export interface ConnectPlaywrightOptions extends BrowserOptions {
  // Milliseconds to wait for a browser that is still starting, 15000 by default; 0 tries once.
  startTimeout?: number;
  // Milliseconds Playwright waits to connect, passed to connectOverCDP.
  timeout?: number;
}

// Drives a browser running in the sandbox over the Chrome DevTools Protocol. In the
// Playwright template, run `chromium`; see BrowserNotRunningError for your own image.
// Reached via `sandbox.browser`; the connection resolves lazily like `sandbox.files`.
export class SandboxBrowser {
  private readonly resolve: ConnectionResolver;

  constructor(conn: SandboxConnection | ConnectionResolver) {
    this.resolve = typeof conn === "function" ? conn : () => Promise.resolve(conn);
  }

  // Returns the DevTools WebSocket URL and auth headers, for Playwright's connectOverCDP
  // or Puppeteer's `connect({ browserWSEndpoint: url, headers })`.
  async cdpUrl(): Promise<BrowserCdpEndpoint> {
    const { url, headers } = (await this.resolve()).endpoint(CDP_PATH);
    return { url: url.replace(/^http/, "ws"), headers };
  }

  // Returns the browser's DevTools version; throws BrowserNotRunningError without a browser.
  async version(options: BrowserOptions = {}): Promise<BrowserVersion> {
    const conn = await this.resolve();
    try {
      const response = await conn.request({
        method: "GET",
        path: `${CDP_PATH}/json/version`,
        signal: options.signal,
      });
      return (await response.json()) as BrowserVersion;
    } catch (err) {
      if (err instanceof PreconditionFailedError && err.reason === "browser_not_running") {
        throw new BrowserNotRunningError(err);
      }
      throw err;
    }
  }

  // Connects Playwright to the sandbox browser and returns its Browser. Pass Playwright's
  // `chromium`; without it, the `playwright` package is loaded. Waits up to `startTimeout` for
  // a browser that is still starting, then throws BrowserNotRunningError.
  async connectPlaywright<Browser = unknown>(
    chromium?: PlaywrightChromium<Browser>,
    options: ConnectPlaywrightOptions = {},
  ): Promise<Browser> {
    const driver = chromium ?? (await loadPlaywright<Browser>());
    await this.waitForBrowser(options.startTimeout ?? DEFAULT_START_TIMEOUT_MS, options.signal);
    const { url, headers } = await this.cdpUrl();
    return driver.connectOverCDP(url, { headers, timeout: options.timeout });
  }

  // A browser started with processes.start listens a moment after the call returns.
  private async waitForBrowser(timeoutMs: number, signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        await this.version({ signal });
        return;
      } catch (err) {
        const left = deadline - Date.now();
        if (!(err instanceof BrowserNotRunningError) || left <= 0) throw err;
        await sleep(Math.min(START_RETRY_MS, left), signal);
      }
    }
  }
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new APIConnectionError("Request aborted while waiting for the browser"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// A variable specifier keeps bundlers and the type checker from requiring Playwright.
const PLAYWRIGHT = "playwright";

async function loadPlaywright<Browser>(): Promise<PlaywrightChromium<Browser>> {
  try {
    const mod = (await import(PLAYWRIGHT)) as { chromium?: PlaywrightChromium<Browser> };
    if (mod.chromium) return mod.chromium;
  } catch {
    // Reported below.
  }
  throw new NeevError(
    "connectPlaywright needs Playwright. Install it with `npm install playwright`, or pass its `chromium`.",
  );
}
