/**
 * Hand a sandbox's desktop to a person for a step an agent can't do, then take it back.
 *
 * Creates a sandbox with a desktop, starts a handoff and prints its link, waits up to two
 * minutes for the person to press Done, takes the desktop back if they haven't, and takes
 * a screenshot to see what they did. Open the printed link in a browser to try it.
 *
 * Run:
 *   NEEV_API_KEY=... NEEV_ORG_ID=... NEEV_PROJECT_ID=... \
 *     npx tsx examples/desktop-handoff.ts
 */
import { Neev } from "@neevcloud/sdk";

const neev = new Neev();

async function main(): Promise<void> {
  const sandbox = await neev.sandboxes.create({
    sandbox_template_id: "sb-ubuntu-26-04-playwright",
    desktop: { enabled: true },
  });
  try {
    await sandbox.waitUntilReady();

    const handoff = await sandbox.handoff({
      message: "Open the browser, look around, then press Done",
      timeoutSeconds: 600,
    });
    console.log("open this link:", handoff.url);

    let h = await sandbox.waitForHandoff(handoff.id, { timeoutMs: 120_000 });
    if (!h.released) {
      console.log("no answer after two minutes; taking the desktop back");
      h = await sandbox.cancelHandoff(handoff.id);
      if (!h.released) h = await sandbox.waitForHandoff(handoff.id);
    }
    console.log("handoff ended:", h.status);

    const shot = await sandbox.computer.screenshot({ format: "jpeg" });
    if (!shot.unchanged) console.log("screenshot:", shot.data.length, "bytes");
  } finally {
    await sandbox.delete();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
