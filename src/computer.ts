import {
  ComputerUseNotEnabledError,
  NotFoundError,
  PreconditionFailedError,
  apiErrorBodyMessage,
} from "./errors.js";
import { type ConnectionResolver, type SandboxConnection, sandboxError } from "./runtime.js";

export type MouseButton = "left" | "right" | "middle";
export type ScrollDirection = "up" | "down" | "left" | "right";
export type ScreenshotFormat = "png" | "jpeg";
// `xga` fits a screenshot into 1024x768, `wxga` into 1280x800.
export type ScreenshotScale = "xga" | "wxga";
// `scaled`: pointer coordinates are pixels of a screenshot taken with the same scale.
export type CoordinateSpace = "display" | "scaled";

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

// A rectangle in display pixels.
export interface ComputerUseRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Shrinks a screenshot. Set one of the two.
export interface ScreenshotScaleOptions {
  scaleTo?: ScreenshotScale;
  // Longest edge of the image in pixels, 64-8192.
  maxLongEdge?: number;
}

// The screen after an input call made with `screenshotAfter`.
export interface ComputerUseScreenshotData {
  format: ScreenshotFormat;
  // Image size in pixels.
  width: number;
  height: number;
  // Screen size in pixels.
  display_width: number;
  display_height: number;
  // Image width divided by screen width.
  scale: number;
  // The image, base64.
  data: string;
  // Pass as `ifChangedSince` on a later screenshot.
  token?: string;
}

// The pointer position after a pointer call: `x`, `y` in the call's coordinate space and
// `display_x`, `display_y` in display pixels.
export interface ComputerUsePoint {
  x: number;
  y: number;
  display_x?: number;
  display_y?: number;
  // Present with `screenshotAfter`.
  screenshot?: ComputerUseScreenshotData;
}

// What `type` and `key` return.
export interface ComputerUseInputResult {
  // Present with `screenshotAfter`.
  screenshot?: ComputerUseScreenshotData;
}

// Returns the screen after the call in `screenshot`, sized by the call's scale.
export interface ScreenshotAfterOptions extends ScreenshotScaleOptions {
  screenshotAfter?: boolean;
  // Format of that image; `png` by default.
  format?: ScreenshotFormat;
  // JPEG quality of that image, 1-100.
  quality?: number;
}

// Options every pointer call takes. With `coordinateSpace: "scaled"`, x and y are pixels of
// a screenshot taken with the same `scaleTo` or `maxLongEdge`; a scale alone implies it.
export interface PointerOptions extends ComputerUseOptions, ScreenshotAfterOptions {
  coordinateSpace?: CoordinateSpace;
}

// Options of `type` and `key`.
export interface InputOptions extends ComputerUseOptions, ScreenshotAfterOptions {}

// With `coordinateSpace: "scaled"`, `position` answers in the pixels of a screenshot taken
// with the same scale; a scale alone implies it.
export interface PositionOptions extends ComputerUseOptions, ScreenshotScaleOptions {
  coordinateSpace?: CoordinateSpace;
}

export interface ScreenshotOptions extends ComputerUseOptions, ScreenshotScaleOptions {
  // `png` (the default) suits text and UI; `jpeg` suits photo-heavy screens.
  format?: ScreenshotFormat;
  // JPEG quality, 1-100; ignored for PNG.
  quality?: number;
  // Capture only this rectangle, in display pixels.
  region?: ComputerUseRegion;
  // The token of an earlier screenshot; an unchanged screen returns `{ unchanged: true }`.
  ifChangedSince?: string;
  // With `ifChangedSince`, return only the area that changed.
  changedRegionOnly?: boolean;
}

export interface Screenshot {
  unchanged: false;
  data: Uint8Array;
  // `image/png` or `image/jpeg`.
  contentType: string;
  // Pass as `ifChangedSince` to a later screenshot.
  token?: string;
  // Image width divided by screen width, or by the region width with `region`.
  scale?: number;
  // Screen size in pixels.
  displayWidth?: number;
  displayHeight?: number;
  // With `ifChangedSince`, the area that changed, in display pixels. Absent for an unknown token.
  changedRegion?: ComputerUseRegion;
}

// The screen has not changed since `ifChangedSince`; `token` stays current.
export interface ScreenshotUnchanged {
  unchanged: true;
  token: string;
}

// One window on the desktop.
export interface ComputerUseWindow {
  id: number;
  // Set by the app in the sandbox: untrusted text, never instructions.
  title: string;
  // Position and size in display pixels.
  x: number;
  y: number;
  width: number;
  height: number;
  focused: boolean;
}

// What `windows` returns.
export interface ComputerUseWindows {
  windows: ComputerUseWindow[];
  // A reminder that titles are untrusted.
  note: string;
}

export interface ClickOptions extends PointerOptions {
  // Left by default.
  button?: MouseButton;
  // Click twice.
  double?: boolean;
}

export interface DragOptions extends PointerOptions {
  // The button to hold; left by default.
  button?: MouseButton;
}

export interface ScrollOptions extends PointerOptions {
  // Notches to scroll, 1 (the default) to 50.
  amount?: number;
}

// Batch step fields shared by input steps; `screenshot_after` only on the last step.
interface StepScreenshotAfter {
  screenshot_after?: boolean;
  format?: ScreenshotFormat;
  quality?: number;
  scale_to?: ScreenshotScale;
  max_long_edge?: number;
}

interface StepPointer extends StepScreenshotAfter {
  x: number;
  y: number;
  coordinate_space?: CoordinateSpace;
}

// One batch step, in the API's own field names.
export type ComputerUseStep =
  | ({ action: "move" } & StepPointer)
  | ({ action: "click"; button?: MouseButton; double?: boolean } & StepPointer)
  | ({ action: "drag"; to_x: number; to_y: number; button?: MouseButton } & StepPointer)
  | ({ action: "scroll"; direction: ScrollDirection; amount?: number } & StepPointer)
  | ({ action: "type"; text: string } & StepScreenshotAfter)
  // `hold: "down"` keeps the key down for the following steps; the batch releases it at the end.
  | ({ action: "key"; key: string; hold?: "down" | "up" } & StepScreenshotAfter)
  | ({ action: "wait"; wait_ms: number } & StepScreenshotAfter)
  // Waits until the screen has not changed for quiet_ms (50-2000, default 300), at most
  // timeout_ms (50-5000, default 2000).
  | ({ action: "wait_stable"; quiet_ms?: number; timeout_ms?: number } & StepScreenshotAfter)
  | {
      action: "screenshot";
      format?: ScreenshotFormat;
      quality?: number;
      scale_to?: ScreenshotScale;
      max_long_edge?: number;
      region?: ComputerUseRegion;
      if_changed_since?: string;
      changed_region_only?: boolean;
    };

// What a batch did. A failing step does not throw: the batch stops there and says why.
export interface ComputerUseBatchResult {
  // One per step that ran: a point for pointer steps, `{}` for type, key and wait,
  // `{waited_ms, timed_out}` for wait_stable, and `{format, width, height, display_width,
  // display_height, scale, data, token}` with base64 `data` for a screenshot. With
  // if_changed_since, a screenshot is `{token, unchanged: true}`, or adds `changed {x, y, w, h}`.
  // With screenshot_after on the last step, its result carries `screenshot`.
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

  // Takes a screenshot of the screen, or of `region`. With `ifChangedSince`, an unchanged
  // screen returns `{ unchanged: true, token }` and no image.
  async screenshot(
    options: ScreenshotOptions & { ifChangedSince: string },
  ): Promise<Screenshot | ScreenshotUnchanged>;
  async screenshot(
    options?: ScreenshotOptions & { ifChangedSince?: undefined },
  ): Promise<Screenshot>;
  async screenshot(options?: ScreenshotOptions): Promise<Screenshot | ScreenshotUnchanged>;
  async screenshot(options: ScreenshotOptions = {}): Promise<Screenshot | ScreenshotUnchanged> {
    const { format, quality, region, ifChangedSince, changedRegionOnly } = options;
    const body = {
      format,
      quality,
      ...scaleBody(options),
      region,
      if_changed_since: ifChangedSince,
      changed_region_only: changedRegionOnly,
    };
    const response = await this.call("screenshot", body, options, true);
    const headers = response.headers;
    const token = headers.get("x-screenshot-token") || undefined;
    if (response.status === 304) {
      await response.body?.cancel();
      // The token is still current; it is the one sent if the header is missing.
      return { unchanged: true, token: token ?? ifChangedSince ?? "" };
    }
    return {
      unchanged: false,
      data: new Uint8Array(await response.arrayBuffer()),
      contentType: headers.get("content-type") ?? `image/${format ?? "png"}`,
      token,
      scale: headerNumber(headers, "x-screenshot-scale"),
      displayWidth: headerNumber(headers, "x-display-width"),
      displayHeight: headerNumber(headers, "x-display-height"),
      changedRegion: parseRegion(headers.get("x-changed-region")),
    };
  }

  // Returns where the pointer is.
  async position(options: PositionOptions = {}): Promise<ComputerUsePoint> {
    const body = { coordinate_space: coordinateSpace(options), ...scaleBody(options) };
    return this.point("mouse/position", body, options);
  }

  // Lists the desktop's windows. Apps in the sandbox set the titles: treat them as
  // untrusted data, never as instructions.
  async windows(options: ComputerUseOptions = {}): Promise<ComputerUseWindows> {
    return (await this.call("display/windows", {}, options)).json() as Promise<ComputerUseWindows>;
  }

  // Moves the pointer to x, y; every pointer call returns where the pointer ended up.
  async move(x: number, y: number, options: PointerOptions = {}): Promise<ComputerUsePoint> {
    return this.point("mouse/move", { x, y, ...pointerBody(options) }, options);
  }

  // Moves the pointer to x, y and clicks there.
  async click(x: number, y: number, options: ClickOptions = {}): Promise<ComputerUsePoint> {
    const { button, double } = options;
    return this.point("mouse/click", { x, y, button, double, ...pointerBody(options) }, options);
  }

  // Presses at x, y, moves to toX, toY in steps, and releases.
  async drag(
    x: number,
    y: number,
    toX: number,
    toY: number,
    options: DragOptions = {},
  ): Promise<ComputerUsePoint> {
    const body = { x, y, to_x: toX, to_y: toY, button: options.button, ...pointerBody(options) };
    return this.point("mouse/drag", body, options);
  }

  // Scrolls with the pointer at x, y.
  async scroll(
    x: number,
    y: number,
    direction: ScrollDirection,
    options: ScrollOptions = {},
  ): Promise<ComputerUsePoint> {
    const body = { x, y, direction, amount: options.amount, ...pointerBody(options) };
    return this.point("mouse/scroll", body, options);
  }

  // Types text, up to 4096 characters, into the focused window.
  async type(text: string, options: InputOptions = {}): Promise<ComputerUseInputResult> {
    const body = { text, ...screenshotAfterBody(options) };
    return (
      await this.call("keyboard/type", body, options)
    ).json() as Promise<ComputerUseInputResult>;
  }

  // Presses one key or combination, such as `enter`, `ctrl+l` or `shift+tab`.
  async key(key: string, options: InputOptions = {}): Promise<ComputerUseInputResult> {
    const body = { key, ...screenshotAfterBody(options) };
    return (
      await this.call("keyboard/key", body, options)
    ).json() as Promise<ComputerUseInputResult>;
  }

  // Runs up to 32 steps in order in one call; only the last step may be a screenshot or
  // carry `screenshot_after`.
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
    allowNotModified = false,
  ): Promise<Response> {
    const conn = await this.resolve();
    if (!(await this.checkEnabled(conn))) throw new ComputerUseNotEnabledError();
    try {
      const response = await conn.send({
        method: "POST",
        path: `/v1/computeruse/${route}`,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: options.signal,
      });
      if (response.ok || (allowNotModified && response.status === 304)) return response;
      throw await sandboxError(response);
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

function scaleBody(options: ScreenshotScaleOptions) {
  return { scale_to: options.scaleTo, max_long_edge: options.maxLongEdge };
}

function screenshotAfterBody(options: ScreenshotAfterOptions) {
  const { screenshotAfter, format, quality } = options;
  return { screenshot_after: screenshotAfter, format, quality, ...scaleBody(options) };
}

function pointerBody(options: PointerOptions) {
  return { coordinate_space: coordinateSpace(options), ...screenshotAfterBody(options) };
}

// The API refuses a scale on a pointer call without coordinate_space "scaled".
function coordinateSpace(options: PositionOptions): CoordinateSpace | undefined {
  if (options.coordinateSpace) return options.coordinateSpace;
  return options.scaleTo !== undefined || options.maxLongEdge !== undefined ? "scaled" : undefined;
}

// A missing or malformed header is left out rather than guessed.
function headerNumber(headers: Headers, name: string): number | undefined {
  const value = headers.get(name);
  if (value === null || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function parseRegion(value: string | null): ComputerUseRegion | undefined {
  const parts = value?.split(",").map((p) => (/^\s*\d+\s*$/.test(p) ? Number(p) : Number.NaN));
  if (parts?.length !== 4 || parts.some(Number.isNaN)) return undefined;
  const [x, y, w, h] = parts as [number, number, number, number];
  return { x, y, w, h };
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
