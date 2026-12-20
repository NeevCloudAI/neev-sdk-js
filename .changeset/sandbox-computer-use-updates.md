---
"@neevcloud/sdk": minor
---

Breaking for typed callers:

- `screenshot()` called with a value typed `ScreenshotOptions` now returns `Screenshot | ScreenshotUnchanged`; narrow on `unchanged`. A literal without `ifChangedSince` still returns `Screenshot`.
- `Screenshot` gains `unchanged: false`.
- `type()` and `key()` return `{ screenshot? }` instead of nothing.
- `ComputerScreenshotToolResult.width` and `height` are now the image's size, and it gains `text`.

Computer use: `sandbox.computer.screenshot` takes `scaleTo`, `maxLongEdge`, `region`, `ifChangedSince` and `changedRegionOnly`, and returns `token`, `scale`, `displayWidth`, `displayHeight` and `changedRegion`. With `ifChangedSince`, an unchanged screen returns `{ unchanged: true, token }`. Pointer calls take `coordinateSpace` and a scale; a scale alone sends `"scaled"`. They return `display_x` and `display_y`. Pointer calls, `type` and `key` take `screenshotAfter` (with `format`, `quality` and a scale) and return the screen after as `screenshot`. New `position()` and `windows()`. Batch steps gain `wait_stable`, `hold` on `key` steps, and screenshot `region`, `if_changed_since` and `changed_region_only`.

Browser DevTools: `sandbox.browser` has `cdpUrl()`, `version()` and `connectPlaywright(chromium?)` for a browser running in the sandbox, and throws the new `BrowserNotRunningError` when there is none. `cdpUrl()` returns the DevTools WebSocket URL (`wss://…/v1/browser/cdp`) and the auth headers; Playwright's `connectOverCDP` and Puppeteer's `connect({ browserWSEndpoint: url, headers })` take them. Any image works: start a Chromium-based browser with `--remote-debugging-port=9222`, its own `--user-data-dir` and `--no-sandbox` (headless is fine), or run `chromium` in the Playwright template. Playwright stays an optional peer.

Agent tools: the computer tools now match the MCP server's computer tools: names, titles, descriptions and parameters. `computer_screenshot` takes `scale_to`, `max_long_edge`, `region`, `if_changed_since` and `changed_region_only`, and returns the image size, a token, and text-only `{ unchanged: true }` when nothing changed. `computer_click`, `computer_type` and `computer_key` take `screenshot_after`. New `computer_cursor_position` and `computer_windows`. The new `toolContent(result)` returns the blocks every adapter sends.
