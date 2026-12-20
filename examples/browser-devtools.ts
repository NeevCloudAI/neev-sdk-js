/**
 * Drive a sandbox's browser with Playwright over DevTools.
 *
 * Creates a sandbox from the Playwright template, starts its `chromium` launcher as a
 * background process, connects Playwright to it, opens a page and prints its title.
 * Playwright runs on your machine; only the browser runs in the sandbox.
 *
 * Run:
 *   npm install playwright
 *   NEEV_API_KEY=... NEEV_ORG_ID=... NEEV_PROJECT_ID=... \
 *     npx tsx examples/browser-devtools.ts
 */
import { BrowserNotRunningError, Neev, type Sandbox } from "@neevcloud/sdk";
import { type Browser, chromium } from "playwright";

const neev = new Neev();

// The browser listens a moment after its process starts.
async function connect(sandbox: Sandbox): Promise<Browser> {
  for (let tries = 0; tries < 30; tries++) {
    try {
      return await sandbox.browser.connectPlaywright(chromium);
    } catch (err) {
      if (!(err instanceof BrowserNotRunningError)) throw err;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("the browser did not start");
}

async function main(): Promise<void> {
  const sandbox = await neev.sandboxes.create({
    sandbox_template_id: "sb-ubuntu-26-04-playwright",
    resources: { memory_gb: 4 },
    allowEgress: ["example.com"],
  });

  try {
    await sandbox.processes.start("chromium");
    const browser = await connect(sandbox);
    console.log("connected to", (await sandbox.browser.version()).Browser);

    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = await context.newPage();
    await page.goto("https://example.com");
    console.log("title:", await page.title());

    await browser.close();
  } finally {
    await sandbox.delete();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
