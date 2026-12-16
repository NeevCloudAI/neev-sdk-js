/**
 * Take a filesystem-only snapshot of a sandbox, then a full one for contrast, and
 * list the sandbox's snapshots with their types.
 *
 * A "filesystem" snapshot captures /workspace only, without process memory, so
 * it can be restored onto any sandbox image. A "full" snapshot (the server
 * default) also captures process memory.
 *
 * Environment (beyond NEEV_API_KEY, NEEV_ORG_ID, NEEV_PROJECT_ID):
 *   NEEV_SANDBOX         name or id of an existing, running sandbox to snapshot.
 *                        Its /workspace must hold at least one file: the API
 *                        refuses a filesystem snapshot of an empty workspace.
 *                        Unset: the example creates a sandbox, writes a file to
 *                        /workspace, and deletes the sandbox at the end.
 *   NEEV_BASE_URL        API URL (default: the production API)
 *   NEEV_SNAPSHOT_NAME   name for the filesystem snapshot; the full one gets the
 *                        same name with "-full" appended
 *   NEEV_SNAPSHOT_TYPE   type of the first snapshot (default "filesystem"); set an
 *                        invalid value to see the API's error
 *   NEEV_KEEP_SNAPSHOTS  set to 1 to keep the snapshots this example creates
 *
 * Progress goes to stderr; the snapshot list goes to stdout. On an API error the
 * example prints it (e.g. BadRequestError: HTTP 400 …) and exits non-zero.
 *
 * Run:
 *   NEEV_API_KEY=... NEEV_ORG_ID=... NEEV_PROJECT_ID=... \
 *     npx tsx examples/filesystem-snapshot.ts
 */
import { Neev, type Sandbox } from "@neevcloud/sdk";

type SnapshotType = "full" | "filesystem";

// Construct the client from NEEV_* environment variables.
const neev = new Neev();

const sandboxRef = process.env.NEEV_SANDBOX || undefined;
const snapshotName = process.env.NEEV_SNAPSHOT_NAME || undefined;
// Taken as-is so an invalid value reaches the API, which rejects it with a 400.
const snapshotType = (process.env.NEEV_SNAPSHOT_TYPE || "filesystem") as SnapshotType;
const keepSnapshots = process.env.NEEV_KEEP_SNAPSHOTS === "1";

const log = (message: string): void => console.error(`[fs-snapshot] ${message}`);

// Creates a snapshot, records its id for cleanup, and polls get-snapshot until it
// is Ready (waitForSnapshot throws if the capture fails or times out).
async function snapshotAndWait(
  sandbox: Sandbox,
  type: SnapshotType,
  name: string | undefined,
  created: string[],
) {
  const pending = await sandbox.snapshot({ name, snapshot_type: type });
  created.push(pending.id);
  log(`${pending.snapshot_type} snapshot pending: ${pending.id} (status=${pending.status})`);
  const snap = await neev.sandboxes.waitForSnapshot(pending.id);
  log(`ready: id=${snap.id} type=${snap.snapshot_type} status=${snap.status}`);
  return snap;
}

async function main(): Promise<void> {
  const created: string[] = [];
  let owned: Sandbox | undefined; // set only if this example created the sandbox

  try {
    // An existing sandbox (by name or id), or a new one with a file in /workspace.
    let sandbox: Sandbox;
    if (sandboxRef) {
      sandbox = await neev.sandboxes.get(sandboxRef);
      log(`using sandbox ${sandbox.name} (${sandbox.id}) phase=${sandbox.phase}`);
    } else {
      // Uses the default template.
      sandbox = await neev.sandboxes.create({ name: `fs-snapshot-demo-${Date.now()}` });
      owned = sandbox;
      log(`created sandbox ${sandbox.id}`);
      await sandbox.waitUntilReady();
      await sandbox.files.write("demo/message.txt", "captured by a filesystem snapshot");
      log("wrote demo/message.txt");
    }

    // 1. Filesystem-only snapshot.
    const fsSnap = await snapshotAndWait(sandbox, snapshotType, snapshotName, created);
    if (fsSnap.snapshot_type !== snapshotType) {
      throw new Error(`expected snapshot_type ${snapshotType}, got ${fsSnap.snapshot_type}`);
    }

    // 2. Full snapshot (filesystem + process memory), for contrast.
    const fullName = snapshotName ? `${snapshotName}-full` : undefined;
    await snapshotAndWait(sandbox, "full", fullName, created);

    // 3. List the sandbox's snapshots and show each one's type.
    const page = await sandbox.snapshots({ limit: 50 });
    console.log(`${page.total} snapshot(s) of ${sandbox.name}:`);
    for (const snap of page.items) {
      const mark = created.includes(snap.id) ? "*" : " ";
      const type = snap.snapshot_type.padEnd(10);
      const status = snap.status.padEnd(8);
      console.log(`${mark} ${snap.id}  ${type}  ${status}  ${snap.name ?? ""}`);
    }
  } finally {
    // Snapshots count against the project quota, so delete them unless asked not
    // to; then delete the sandbox if this example created it.
    if (!keepSnapshots) {
      for (const id of created) {
        log(`deleting snapshot ${id}`);
        await neev.sandboxes.deleteSnapshot(id).catch((err: unknown) => {
          log(`could not delete snapshot ${id}: ${(err as Error).message}`);
        });
      }
    }
    if (owned) {
      log(`deleting sandbox ${owned.id}`);
      await owned.delete();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
