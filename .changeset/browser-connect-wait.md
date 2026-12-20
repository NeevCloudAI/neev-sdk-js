---
"@neevcloud/sdk": minor
---

`sandbox.browser.connectPlaywright(chromium?, { startTimeout?, timeout?, signal? })` waits for a browser that is still starting: it retries about every 500 ms until the browser answers or `startTimeout` runs out (15000 ms by default; `0` tries once), then throws `BrowserNotRunningError`. Other errors are not retried. `timeout` is still Playwright's own connect timeout.

`playwright` is declared as an optional peer dependency (`>=1.40`). The docs now say that Puppeteer and other CDP clients connect with `version()`'s `webSocketDebuggerUrl` and the auth header; only Playwright's `connectOverCDP` takes the `https` URL. `wait` and `wait_stable` batch steps take `screenshot_after`.
