import { BrowserNotRunningError, NeevError, PreconditionFailedError } from "./errors.js";
import type { ConnectionResolver, SandboxConnection } from "./runtime.js";

const CDP_PATH = "/v1/browser/cdp";

// Where to reach the sandbox browser's DevTools and the headers to send there.
export interface BrowserCdpEndpoint {
  // An https URL: CDP clients read its /json/version, which points them at the WebSocket.
  url: string;
  headers: Record<string, string>;
}

// The browser's /json/version, as the browser answers it.
export interface BrowserVersion {
  // Browser name and version.
  Browser?: string;
  // The DevTools WebSocket, through this sandbox.
  webSocketDebuggerUrl?: string;
  [field: string]: unknown;
}

// The part of Playwright's `chromium` this needs, so Playwright stays an optional peer.
export interface PlaywrightChromium<Browser> {
  connectOverCDP(
    endpointURL: string,
    options?: { headers?: Record<string, string>; timeout?: number },
  ): Promise<Browser>;
}

export interface ConnectPlaywrightOptions {
  // Milliseconds Playwright waits to connect.
  timeout?: number;
}

export interface BrowserOptions {
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Drives a browser running in the sandbox over the Chrome DevTools Protocol. In the
// Playwright template, run `chromium`; see BrowserNotRunningError for your own image.
// Reached via `sandbox.browser`; the connection resolves lazily like `sandbox.files`.
export class SandboxBrowser {
  private readonly resolve: ConnectionResolver;

  constructor(conn: SandboxConnection | ConnectionResolver) {
    this.resolve = typeof conn === "function" ? conn : () => Promise.resolve(conn);
  }

  // Returns the DevTools URL and auth headers for a CDP client, such as Puppeteer's
  // `connect({ browserURL, headers })`. Pass the https URL as is.
  async cdpUrl(): Promise<BrowserCdpEndpoint> {
    return (await this.resolve()).endpoint(CDP_PATH);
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
  // `chromium`; without it, the `playwright` package is loaded. The browser is checked
  // first, so a missing one throws BrowserNotRunningError rather than a Playwright error.
  async connectPlaywright<Browser = unknown>(
    chromium?: PlaywrightChromium<Browser>,
    options: ConnectPlaywrightOptions = {},
  ): Promise<Browser> {
    const driver = chromium ?? (await loadPlaywright<Browser>());
    await this.version();
    const { url, headers } = await this.cdpUrl();
    return driver.connectOverCDP(url, { headers, timeout: options.timeout });
  }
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
