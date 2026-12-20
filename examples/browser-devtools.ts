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
import { Neev } from "@neevcloud/sdk";
import { chromium } from "playwright";

const neev = new Neev();

async function main(): Promise<void> {
  const sandbox = await neev.sandboxes.create({
    sandbox_template_id: "sb-ubuntu-26-04-playwright",
    resources: { memory_gb: 4 },
    allowEgress: ["example.com"],
  });

  try {
    await sandbox.processes.start("chromium");
    // Waits up to 15 s (the default startTimeout) for the browser to start listening.
    const browser = await sandbox.browser.connectPlaywright(chromium);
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
