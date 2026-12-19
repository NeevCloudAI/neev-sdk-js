import {
  ComputerUseNotEnabledError,
  NotFoundError,
  PreconditionFailedError,
  apiErrorBodyMessage,
} from "./errors.js";
import type { ConnectionResolver, SandboxConnection } from "./runtime.js";

export type MouseButton = "left" | "right" | "middle";
export type ScrollDirection = "up" | "down" | "left" | "right";
export type ScreenshotFormat = "png" | "jpeg";

// Options every computer-use call takes.
export interface ComputerUseOptions {
  // Caller cancellation signal.
  signal?: AbortSignal;
}

// Whether the desktop is up and its size; coordinates in every other call are in these pixels.
export interface ComputerUseStatus {
  ready: boolean;
  // Present when the desktop is up.
  display?: { kind: string; width: number; height: number };
}

// The pointer position after a pointer call, in display pixels.
export interface ComputerUsePoint {
  x: number;
  y: number;
}

export interface ScreenshotOptions extends ComputerUseOptions {
  // `png` (the default) suits text and UI; `jpeg` suits photo-heavy screens.
  format?: ScreenshotFormat;
  // JPEG quality, 1-100; ignored for PNG.
  quality?: number;
}

export interface Screenshot {
  data: Uint8Array;
  // `image/png` or `image/jpeg`.
  contentType: string;
}

export interface ClickOptions extends ComputerUseOptions {
  // Left by default.
  button?: MouseButton;
  // Click twice.
  double?: boolean;
}

export interface DragOptions extends ComputerUseOptions {
  // The button to hold; left by default.
  button?: MouseButton;
}

export interface ScrollOptions extends ComputerUseOptions {
  // Notches to scroll, 1 (the default) to 50.
  amount?: number;
}

// One batch step, in the API's own field names.
export type ComputerUseStep =
  | { action: "move"; x: number; y: number }
  | { action: "click"; x: number; y: number; button?: MouseButton; double?: boolean }
  | { action: "drag"; x: number; y: number; to_x: number; to_y: number; button?: MouseButton }
  | { action: "scroll"; x: number; y: number; direction: ScrollDirection; amount?: number }
  | { action: "type"; text: string }
  | { action: "key"; key: string }
  | { action: "wait"; wait_ms: number }
  | { action: "screenshot"; format?: ScreenshotFormat; quality?: number };

// What a batch did. A failing step does not throw: the batch stops there and says why.
export interface ComputerUseBatchResult {
  // One per step that ran: a point for pointer steps, `{}` for type, key and wait, and
  // `{format, width, height, data}` with base64 `data` for a screenshot.
  results: Array<Record<string, unknown>>;
  // Index of the step that failed, when one did.
  failedAt?: number;
  // `reason` says why, such as `out_of_bounds`; `message` is generic.
  error?: { reason?: string; message?: string };
}

// Sees and drives the desktop of a sandbox created with `desktop: { enabled: true }`.
// Reached via `sandbox.computer`; the connection resolves lazily like `sandbox.files`.
export class SandboxComputer {
  private readonly resolve: ConnectionResolver;
  private enabled?: Promise<boolean>;

  constructor(conn: SandboxConnection | ConnectionResolver) {
    this.resolve = typeof conn === "function" ? conn : () => Promise.resolve(conn);
  }

  // Reports whether the sandbox has a desktop, using the same cached check as every call.
  async isEnabled(): Promise<boolean> {
    return this.checkEnabled(await this.resolve());
  }

  // Reports whether the desktop is up and its size in pixels.
  async status(options: ComputerUseOptions = {}): Promise<ComputerUseStatus> {
    return (await this.call("status", {}, options)).json() as Promise<ComputerUseStatus>;
  }

  // Takes a screenshot of the whole screen.
  async screenshot(options: ScreenshotOptions = {}): Promise<Screenshot> {
    const { format, quality } = options;
    const response = await this.call("screenshot", { format, quality }, options);
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      contentType: response.headers.get("content-type") ?? `image/${format ?? "png"}`,
    };
  }

  // Moves the pointer to x, y; every pointer call returns where the pointer ended up.
  async move(x: number, y: number, options: ComputerUseOptions = {}): Promise<ComputerUsePoint> {
    return this.point("mouse/move", { x, y }, options);
  }

  // Moves the pointer to x, y and clicks there.
  async click(x: number, y: number, options: ClickOptions = {}): Promise<ComputerUsePoint> {
    const { button, double } = options;
    return this.point("mouse/click", { x, y, button, double }, options);
  }

  // Presses at x, y, moves to toX, toY in steps, and releases.
  async drag(
    x: number,
    y: number,
    toX: number,
    toY: number,
    options: DragOptions = {},
  ): Promise<ComputerUsePoint> {
    const body = { x, y, to_x: toX, to_y: toY, button: options.button };
    return this.point("mouse/drag", body, options);
  }

  // Scrolls with the pointer at x, y.
  async scroll(
    x: number,
    y: number,
    direction: ScrollDirection,
    options: ScrollOptions = {},
  ): Promise<ComputerUsePoint> {
    const body = { x, y, direction, amount: options.amount };
    return this.point("mouse/scroll", body, options);
  }

  // Types text, up to 4096 characters, into the focused window.
  async type(text: string, options: ComputerUseOptions = {}): Promise<void> {
    await this.call("keyboard/type", { text }, options);
  }

  // Presses one key or combination, such as `enter`, `ctrl+l` or `shift+tab`.
  async key(key: string, options: ComputerUseOptions = {}): Promise<void> {
    await this.call("keyboard/key", { key }, options);
  }

  // Runs up to 32 steps in order in one call; only the last step may be a screenshot.
  // A step that fails while running ends the batch in failedAt and error; a malformed
  // batch (an invalid step, over 32 steps, too much typed text) throws its 4xx.
  async batch(
    steps: ComputerUseStep[],
    options: ComputerUseOptions = {},
  ): Promise<ComputerUseBatchResult> {
    const body = (await (await this.call("batch", { steps }, options)).json()) as {
      results: Array<Record<string, unknown>>;
      failed_at?: number;
      error?: { reason?: string; message?: string };
    };
    return { results: body.results, failedAt: body.failed_at, error: body.error };
  }

  private async point(
    route: string,
    payload: Record<string, unknown>,
    options: ComputerUseOptions,
  ): Promise<ComputerUsePoint> {
    return (await this.call(route, payload, options)).json() as Promise<ComputerUsePoint>;
  }

  private async call(
    route: string,
    payload: Record<string, unknown>,
    options: ComputerUseOptions,
  ): Promise<Response> {
    const conn = await this.resolve();
    if (!(await this.checkEnabled(conn))) throw new ComputerUseNotEnabledError();
    try {
      return await conn.request({
        method: "POST",
        path: `/v1/computeruse/${route}`,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: options.signal,
      });
    } catch (err) {
      if (err instanceof PreconditionFailedError && err.reason === "computeruse_not_enabled") {
        throw new ComputerUseNotEnabledError(err);
      }
      throw err;
    }
  }

  // A desktop is fixed at create, so the answer is cached; a failed check is not.
  private checkEnabled(conn: SandboxConnection): Promise<boolean> {
    this.enabled ??= hasComputerUse(conn).catch((err) => {
      this.enabled = undefined;
      throw err;
    });
    return this.enabled;
  }
}

async function hasComputerUse(conn: SandboxConnection): Promise<boolean> {
  let response: Response;
  try {
    response = await conn.request({ method: "GET", path: "/capabilities" });
  } catch (err) {
    if (err instanceof NotFoundError && routeMissing(err)) return false;
    throw err;
  }
  const body = (await response.json()) as { features?: unknown };
  return Array.isArray(body.features) && body.features.includes("computeruse");
}

// A daemon that predates /capabilities answers its router's plain-text 404; a JSON 404 means
// the sandbox itself is gone. A non-JSON body arrives as details alone.
function routeMissing(err: NotFoundError): boolean {
  return (
    err.code === undefined &&
    err.reason === undefined &&
    err.scope === undefined &&
    apiErrorBodyMessage(err) === err.details
  );
}
