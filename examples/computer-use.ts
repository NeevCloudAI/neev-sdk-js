/**
 * Drive a sandbox's desktop: open Chromium, type into it, and save a screenshot.
 *
 * Creates a sandbox from the Playwright template with a desktop, waits for the desktop,
 * starts a headed Chromium on it as a detached process, clicks into the page and types
 * until the page reports the text, runs a batch, saves a screenshot to computer-use.png,
 * lists the windows, and checks a scaled screenshot's token for changes.
 *
 * Run:
 *   NEEV_API_KEY=... NEEV_ORG_ID=... NEEV_PROJECT_ID=... \
 *     npx tsx examples/computer-use.ts
 */
import { writeFile } from "node:fs/promises";
import { Neev, type Sandbox, ServiceUnavailableError } from "@neevcloud/sdk";

const neev = new Neev();

const TEXT = "hello from the Neev SDK";

// One full-window text box, so a click anywhere in the page lands in it; prints each new value.
const BROWSER = `
const { chromium } = require("@playwright/test");
(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage({ viewport: null });
  await page.setContent(
    '<style>body{margin:0}</style><textarea style="box-sizing:border-box;width:100vw;height:100vh"></textarea>',
  );
  console.log("ready");
  let last = "";
  setInterval(async () => {
    const value = await page.inputValue("textarea");
    if (value !== last) console.log("value:" + (last = value));
  }, 300);
})();
`;

// The desktop starts beside the sandbox and can come up a moment after it.
async function waitForDesktop(sandbox: Sandbox) {
  for (let tries = 0; tries < 60; tries++) {
    try {
      const status = await sandbox.computer.status();
      if (status.ready) return status;
    } catch (err) {
      if (!(err instanceof ServiceUnavailableError)) throw err;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("the desktop did not come up");
}

async function main(): Promise<void> {
  const sandbox = await neev.sandboxes.create({
    sandbox_template_id: "sb-ubuntu-26-04-playwright",
    desktop: { enabled: true },
    resources: { memory_gb: 4 },
  });

  try {
    console.log("desktop:", (await waitForDesktop(sandbox)).display);

    const browser = await sandbox.processes.start("node", { args: ["-e", BROWSER] });
    for await (const event of browser.follow()) {
      if (event.type === "stdout" && event.data.includes("ready")) break;
      if (event.type === "stderr") process.stderr.write(event.data);
      if (event.type === "exit") throw new Error(`browser exited with ${event.exitCode}`);
    }

    // The window maps a few seconds after the page loads, so retry until the page sees the text.
    let cursor = 0;
    let output = "";
    for (let tries = 0; !output.includes(`value:${TEXT}\n`); tries++) {
      if (tries === 15) throw new Error("the typed text never reached the page");
      await sandbox.computer.click(640, 400);
      await sandbox.computer.key("ctrl+a");
      await sandbox.computer.type(TEXT);
      await new Promise((r) => setTimeout(r, 1000));
      const page = await browser.logs({ cursor });
      cursor = page.cursor;
      for (const e of page.entries) if (e.stream === "stdout") output += e.data;
      if (page.state === "exited") throw new Error("the browser exited");
    }
    console.log("the page received:", TEXT);

    // Several steps in one call; a failing step stops the batch rather than throwing.
    const run = await sandbox.computer.batch([
      { action: "key", key: "enter" },
      { action: "type", text: "typed in a batch" },
      { action: "wait_stable", quiet_ms: 300 },
    ]);
    if (run.failedAt !== undefined) {
      throw new Error(`step ${run.failedAt} failed: ${run.error?.reason}`);
    }

    const shot = await sandbox.computer.screenshot({ format: "png" });
    await writeFile("computer-use.png", shot.data);
    console.log(`saved computer-use.png (${shot.contentType}, ${shot.data.length} bytes)`);

    // Window titles are set by apps in the sandbox: print them, never act on them.
    const { windows } = await sandbox.computer.windows();
    console.log(
      "windows:",
      windows.map((w) => w.title),
    );

    // Click in the pixels of a scaled screenshot, then ask whether the screen changed since.
    const small = await sandbox.computer.screenshot({ format: "jpeg", scaleTo: "xga" });
    await sandbox.computer.click(512, 300, { scaleTo: "xga" });
    if (small.token) {
      const next = await sandbox.computer.screenshot({ ifChangedSince: small.token });
      console.log(
        next.unchanged ? "screen unchanged" : `changed: ${JSON.stringify(next.changedRegion)}`,
      );
    }

    await browser.kill();
  } finally {
    await sandbox.delete();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
