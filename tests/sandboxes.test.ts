import { describe, expect, it } from "vitest";
import {
  APIConnectionError,
  BadRequestError,
  Neev,
  NeevError,
  NotFoundError,
  Sandbox,
} from "../src/index.js";
import type { AuditParams } from "../src/index.js";
import { auditEvent, json, mockFetch, sandboxData, snapshotData } from "./helpers.js";

// Builds a client backed by the given queued responses.
function client(queue: Array<Response | Error>) {
  const mock = mockFetch(queue);
  return {
    neev: new Neev({
      apiKey: "k",
      orgId: "org_test",
      projectId: "proj_test",
      maxRetries: 0,
      fetch: mock.fetch,
    }),
    calls: mock.calls,
  };
}

describe("sandboxes resource", () => {
  it("creates a sandbox from a template and returns a handle", async () => {
    const { neev, calls } = client([json(201, sandboxData({ name: "demo" }))]);
    const sb = await neev.sandboxes.create({
      name: "demo",
      sandbox_template_id: "sb-ubuntu-26-04-dev",
    });
    expect(sb).toBeInstanceOf(Sandbox);
    expect(sb.name).toBe("demo");
    expect(sb.templateId).toBe("sb-ubuntu-26-04-dev");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toContain("/api/v1beta1/orgs/org_test/projects/proj_test/sandboxes");
    expect(calls[0]?.body).toEqual({
      name: "demo",
      sandbox_template_id: "sb-ubuntu-26-04-dev",
    });
  });

  it("allowInternet translates to a full-open egress policy", async () => {
    const { neev, calls } = client([json(201, sandboxData({ name: "web" }))]);
    await neev.sandboxes.create({ name: "web", sandbox_template_id: "sb-x", allowInternet: true });
    // The gate alone is a server-side no-op, so the 0.0.0.0/0 + ::/0 routes must ride along.
    expect(calls[0]?.body).toEqual({
      name: "web",
      sandbox_template_id: "sb-x",
      egress: {
        mode: "allow_list",
        allow_internet: true,
        allow: [{ host: "0.0.0.0/0" }, { host: "::/0" }],
      },
    });
  });

  it("allowEgress translates to an allow-list of hosts, no internet gate", async () => {
    const { neev, calls } = client([json(201, sandboxData({ name: "ci" }))]);
    await neev.sandboxes.create({
      name: "ci",
      sandbox_template_id: "sb-x",
      allowEgress: ["github.com", "*.npmjs.org"],
    });
    expect(calls[0]?.body).toEqual({
      name: "ci",
      sandbox_template_id: "sb-x",
      egress: {
        mode: "allow_list",
        allow_internet: false,
        allow: [{ host: "github.com" }, { host: "*.npmjs.org" }],
      },
    });
  });

  it("an explicit egress wins, and the convenience fields are stripped from the body", async () => {
    const { neev, calls } = client([json(201, sandboxData({ name: "adv" }))]);
    await neev.sandboxes.create({
      name: "adv",
      sandbox_template_id: "sb-x",
      allowInternet: true,
      egress: { mode: "deny_all", allow_internet: false },
    });
    expect(calls[0]?.body).toEqual({
      name: "adv",
      sandbox_template_id: "sb-x",
      egress: { mode: "deny_all", allow_internet: false },
    });
  });

  // Fields the API defaults are optional in the types; this fails typecheck if they turn required.
  it("accepts an egress policy that leaves out allow_internet, on create and update", async () => {
    const { neev, calls } = client([json(201, sandboxData()), json(200, sandboxData())]);
    const egress = {
      mode: "allow_list" as const,
      allow: [{ host: "registry.npmjs.org", ports: [443] }],
    };
    await neev.sandboxes.create({ egress });
    await neev.sandboxes.update("sb-1", { egress });
    expect(calls[0]?.body).toEqual({ egress });
    expect(calls[1]?.body).toEqual({ egress });
  });

  it("lists sandboxes with pagination and wraps items as handles", async () => {
    const { neev, calls } = client([
      json(200, {
        items: [sandboxData(), sandboxData({ id: "22222222-2222-2222-2222-222222222222" })],
        total: 2,
        page: 1,
        limit: 20,
      }),
    ]);
    const page = await neev.sandboxes.list({ page: 1, limit: 20 });
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toBeInstanceOf(Sandbox);
    expect(calls[0]?.url).toContain("page=1");
    expect(calls[0]?.url).toContain("limit=20");
  });

  it("forwards the name, status, and sandboxId filters as query params", async () => {
    const { neev, calls } = client([json(200, { items: [], total: 0, page: 1, limit: 20 })]);
    await neev.sandboxes.list({ name: "web", status: "Paused", sandboxId: "sb-1" });
    const url = calls[0]?.url ?? "";
    expect(url).toContain("name=web");
    expect(url).toContain("status=Paused");
    expect(url).toContain("sandbox_id=sb-1");
  });

  it("omits filter query params when they are unset", async () => {
    const { neev, calls } = client([json(200, { items: [], total: 0, page: 1, limit: 20 })]);
    await neev.sandboxes.list();
    const url = calls[0]?.url ?? "";
    expect(url).not.toContain("name=");
    expect(url).not.toContain("status=");
    expect(url).not.toContain("sandbox_id=");
  });

  it("sends labels in the create body unchanged", async () => {
    const labels = { team: "payments", "ci-run": "4821" };
    const { neev, calls } = client([json(201, sandboxData({ labels }))]);
    const sb = await neev.sandboxes.create({ name: "demo", labels });
    expect(calls[0]?.body).toEqual({ name: "demo", labels });
    expect(sb.labels).toEqual(labels);
  });

  it("serializes each label filter as a repeated label=key=value param", async () => {
    const { neev, calls } = client([json(200, { items: [], total: 0, page: 1, limit: 20 })]);
    await neev.sandboxes.list({ labels: { team: "payments", "ci-run": "4821" } });
    const query = new URL(calls[0]?.url ?? "").searchParams;
    expect(query.getAll("label")).toEqual(["team=payments", "ci-run=4821"]);
  });

  it("sends no label param when labels are unset or empty", async () => {
    const { neev, calls } = client([
      json(200, { items: [], total: 0, page: 1, limit: 20 }),
      json(200, { items: [], total: 0, page: 1, limit: 20 }),
    ]);
    await neev.sandboxes.list();
    await neev.sandboxes.list({ labels: {} });
    expect(calls[0]?.url).not.toContain("label");
    expect(calls[1]?.url).not.toContain("label");
  });

  it("surfaces a rejected label filter as a BadRequestError", async () => {
    const { neev } = client([
      json(400, { error: "invalid_request", details: 'invalid label filter "Team=x"' }),
    ]);
    const err = await neev.sandboxes.list({ labels: { Team: "x" } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestError);
    expect((err as BadRequestError).status).toBe(400);
  });

  it("targets the pause and resume sub-paths", async () => {
    const { neev, calls } = client([
      json(200, sandboxData({ phase: "Paused" })),
      json(200, sandboxData({ phase: "Ready" })),
    ]);
    const paused = await neev.sandboxes.pause("sb-1");
    expect(paused.phase).toBe("Paused");
    expect(calls[0]?.url).toMatch(/\/sandboxes\/sb-1\/pause$/);

    const resumed = await neev.sandboxes.resume("sb-1");
    expect(resumed.phase).toBe("Ready");
    expect(calls[1]?.url).toMatch(/\/sandboxes\/sb-1\/resume$/);
  });

  it("reads metrics with the query window", async () => {
    const { neev, calls } = client([
      json(200, {
        sandbox_id: "sb-1",
        from: "2026-06-05T00:00:00Z",
        to: "2026-06-05T01:00:00Z",
        step: "60s",
        series: [],
      }),
    ]);
    const metrics = await neev.sandboxes.metrics("sb-1", { step: "60s" });
    expect(metrics.sandbox_id).toBe("sb-1");
    expect(calls[0]?.url).toMatch(/\/sandboxes\/sb-1\/metrics\?step=60s$/);
  });

  it("throws a typed error from the openapi-fetch client on a 404", async () => {
    const { neev } = client([
      json(404, { error: "not_found", details: "gone" }, { "x-request-id": "r1" }),
    ]);
    const err = await neev.sandboxes.get("missing").catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect((err as NotFoundError).status).toBe(404);
    expect((err as NotFoundError).requestId).toBe("r1");
  });

  it("applies a per-call scope override", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.get("sb-1", { orgId: "other_org", projectId: "other_proj" });
    expect(calls[0]?.url).toContain("/orgs/other_org/projects/other_proj/");
  });

  it("exposes region, template id, and resources on the handle", async () => {
    const { neev } = client([
      json(
        200,
        sandboxData({
          region: "dev",
          sandbox_template_id: "sb-ubuntu-26-04-dev",
          resources: { cpu: 2, memory_gb: 4, disk_gb: 20 },
        }),
      ),
    ]);
    const sb = await neev.sandboxes.get("sb-1");
    expect(sb.region).toBe("dev");
    expect(sb.templateId).toBe("sb-ubuntu-26-04-dev");
    expect(sb.resources).toEqual({ cpu: 2, memory_gb: 4, disk_gb: 20 });
  });

  it("reports null template id when the server omits it", async () => {
    const { neev } = client([json(200, sandboxData({ sandbox_template_id: null }))]);
    const sb = await neev.sandboxes.get("sb-1");
    expect(sb.templateId).toBeNull();
    expect(sb.resources).toBeUndefined();
  });
});

describe("sandbox create options (lifecycle + BYOI)", () => {
  it("passes a lifecycle block through the create body", async () => {
    const { neev, calls } = client([json(201, sandboxData())]);
    await neev.sandboxes.create({
      sandbox_template_id: "sb-x",
      lifecycle: { max_lifetime_seconds: 3600, idle_timeout_seconds: 600, on_idle: "pause" },
    });
    expect(calls[0]?.body).toEqual({
      sandbox_template_id: "sb-x",
      lifecycle: { max_lifetime_seconds: 3600, idle_timeout_seconds: 600, on_idle: "pause" },
    });
  });

  it("sends no lifecycle key when lifecycle is omitted (account defaults apply)", async () => {
    const { neev, calls } = client([json(201, sandboxData())]);
    await neev.sandboxes.create({ sandbox_template_id: "sb-x" });
    expect(calls[0]?.body).toEqual({ sandbox_template_id: "sb-x" });
    expect((calls[0]?.body as Record<string, unknown>).lifecycle).toBeUndefined();
  });

  it("turns a window off with 0 in lifecycle", async () => {
    const { neev, calls } = client([json(201, sandboxData())]);
    await neev.sandboxes.create({
      sandbox_template_id: "sb-x",
      lifecycle: { idle_timeout_seconds: 0 },
    });
    expect(calls[0]?.body).toEqual({
      sandbox_template_id: "sb-x",
      lifecycle: { idle_timeout_seconds: 0 },
    });
  });

  it("rejects an out-of-enum on_idle in create before sending", async () => {
    const { neev, calls } = client([]);
    const params = {
      sandbox_template_id: "sb-x",
      lifecycle: { on_idle: "stop" },
    } as unknown as Parameters<typeof neev.sandboxes.create>[0];
    await expect(neev.sandboxes.create(params)).rejects.toBeInstanceOf(NeevError);
    expect(calls).toHaveLength(0);
  });

  it("creates from a BYOI image with a command (pass-through)", async () => {
    const { neev, calls } = client([json(201, sandboxData())]);
    await neev.sandboxes.create({
      image: "ghcr.io/acme/app:1.2.3",
      command: ["sleep", "infinity"],
    });
    expect(calls[0]?.body).toEqual({
      image: "ghcr.io/acme/app:1.2.3",
      command: ["sleep", "infinity"],
    });
  });
});

describe("sandbox lifecycle windows (keepalive + timeout)", () => {
  const SB = "11111111-1111-1111-1111-111111111111";

  it("keepalive POSTs to the keepalive sub-path with no body and returns a handle", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    const sb = await neev.sandboxes.keepalive(SB);
    expect(sb).toBeInstanceOf(Sandbox);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toMatch(new RegExp(`/sandboxes/${SB}/keepalive$`));
    expect(calls[0]?.body).toBeUndefined();
  });

  it("updateTimeout PUTs only the windows passed", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.updateTimeout("sb-1", { idle_timeout_seconds: 900 });
    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.url).toMatch(/\/sandboxes\/sb-1\/timeout$/);
    expect(calls[0]?.body).toEqual({ idle_timeout_seconds: 900 });
  });

  it("updateTimeout turns a window off with 0", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.updateTimeout("sb-1", { max_lifetime_seconds: 0 });
    expect(calls[0]?.body).toEqual({ max_lifetime_seconds: 0 });
  });

  it("updateTimeout rejects an out-of-enum on_idle before sending", async () => {
    const { neev, calls } = client([]);
    const windows = { on_idle: "hibernate" } as unknown as Parameters<
      typeof neev.sandboxes.updateTimeout
    >[1];
    await expect(neev.sandboxes.updateTimeout("sb-1", windows)).rejects.toBeInstanceOf(NeevError);
    expect(calls).toHaveLength(0);
  });

  it("exposes keepalive and updateTimeout on the Sandbox handle", async () => {
    const { neev, calls } = client([
      json(200, sandboxData()), // get
      json(200, sandboxData()), // keepalive
      json(200, sandboxData({ idle_timeout_seconds: 1200 })), // updateTimeout
    ]);
    const sb = await neev.sandboxes.get(SB);
    await sb.keepalive();
    await sb.updateTimeout({ idle_timeout_seconds: 1200, on_idle: "delete" });
    expect(calls[1]?.method).toBe("POST");
    expect(calls[1]?.url).toMatch(/\/keepalive$/);
    expect(calls[2]?.method).toBe("PUT");
    expect(calls[2]?.url).toMatch(/\/timeout$/);
    expect(calls[2]?.body).toEqual({ idle_timeout_seconds: 1200, on_idle: "delete" });
  });

  it("a keepalive loop issues one POST per call", async () => {
    const { neev, calls } = client([
      json(200, sandboxData()), // get
      json(200, sandboxData()),
      json(200, sandboxData()),
      json(200, sandboxData()),
    ]);
    const sb = await neev.sandboxes.get("sb-1");
    for (let i = 0; i < 3; i++) await sb.keepalive();
    expect(calls.filter((c) => c.url.endsWith("/keepalive"))).toHaveLength(3);
  });
});

describe("sandbox update (in-place resize + egress)", () => {
  it("resizes a running sandbox in place, keeping id/name/preview URLs", async () => {
    const updated = sandboxData({
      resources: { cpu: 2, memory_gb: 4 },
    });
    const { neev, calls } = client([json(200, updated)]);
    const sb = await neev.sandboxes.update("11111111-1111-1111-1111-111111111111", {
      resources: { cpu: 2, memory_gb: 4 },
    });
    expect(sb).toBeInstanceOf(Sandbox);
    expect(sb.id).toBe("11111111-1111-1111-1111-111111111111");
    expect(sb.name).toBe("test-sandbox");
    expect(sb.resources).toEqual({ cpu: 2, memory_gb: 4 });
    expect(calls[0]?.method).toBe("PATCH");
    // PATCH targets the item path itself — no /update sub-path.
    expect(calls[0]?.url).toMatch(/\/sandboxes\/11111111-1111-1111-1111-111111111111$/);
    expect(calls[0]?.body).toEqual({ resources: { cpu: 2, memory_gb: 4 } });
  });

  it("edits the allow-list in place with egress_add / egress_remove", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.update("sb-1", {
      egress_remove: { allow: [{ host: "old.example.com" }] },
      egress_add: { allow: [{ host: "api.github.com", ports: [443] }] },
    });
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.body).toEqual({
      egress_remove: { allow: [{ host: "old.example.com" }] },
      egress_add: { allow: [{ host: "api.github.com", ports: [443] }] },
    });
  });

  it("turns program recording off and reports it on the handle", async () => {
    const { neev, calls } = client([json(200, sandboxData({ execution_trace: false }))]);
    const sb = await neev.sandboxes.update("sb-1", { execution_trace: false });
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.body).toEqual({ execution_trace: false });
    expect(sb.executionTrace).toBe(false);
  });

  it("reports program recording on when the sandbox does not say", () => {
    const { neev } = client([]);
    expect(new Sandbox(neev.sandboxes, sandboxData()).executionTrace).toBe(true);
  });

  it("rejects egress combined with egress_add/egress_remove locally", async () => {
    const { neev, calls } = client([]);
    await expect(
      neev.sandboxes.update("sb-1", {
        egress: { mode: "allow_list", allow_internet: false },
        egress_add: { allow: [{ host: "a.example.com" }] },
      }),
    ).rejects.toThrow(/cannot be combined/);
    await expect(
      neev.sandboxes.update("sb-1", {
        allowEgress: ["a.example.com"],
        egress_remove: { allow: [{ host: "b.example.com" }] },
      }),
    ).rejects.toThrow(/cannot be combined/);
    expect(calls).toHaveLength(0);
  });

  it("rejects an empty update locally, naming every accepted field", async () => {
    const { neev, calls } = client([]);
    await expect(neev.sandboxes.update("sb-1", {})).rejects.toThrow(
      /`resources`, `egress`, `egress_add`, `egress_remove` or `execution_trace`/,
    );
    expect(calls).toHaveLength(0);
  });

  it("replaces the egress policy in full via a PATCH", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.update("sb-1", {
      egress: { mode: "allow_list", allow_internet: false, allow: [{ host: "api.github.com" }] },
    });
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.body).toEqual({
      egress: { mode: "allow_list", allow_internet: false, allow: [{ host: "api.github.com" }] },
    });
  });

  it("maps the egress convenience the same way create does", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.update("sb-1", { allowEgress: ["github.com", "*.npmjs.org"] });
    expect(calls[0]?.body).toEqual({
      egress: {
        mode: "allow_list",
        allow_internet: false,
        allow: [{ host: "github.com" }, { host: "*.npmjs.org" }],
      },
    });
  });

  it("produces byte-identical egress JSON to the equivalent create() call", async () => {
    const { neev: n1, calls: c1 } = client([json(201, sandboxData())]);
    await n1.sandboxes.create({ sandbox_template_id: "sb-x", allowInternet: true });
    const { neev: n2, calls: c2 } = client([json(200, sandboxData())]);
    await n2.sandboxes.update("sb-1", { allowInternet: true });
    const createEgress = (c1[0]?.body as { egress: unknown }).egress;
    const updateEgress = (c2[0]?.body as { egress: unknown }).egress;
    expect(JSON.stringify(updateEgress)).toBe(JSON.stringify(createEgress));
  });

  it("sends resources and egress together in a single PATCH", async () => {
    const { neev, calls } = client([json(200, sandboxData())]);
    await neev.sandboxes.update("sb-1", {
      resources: { cpu: 2, memory_gb: 4 },
      allowInternet: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.body).toEqual({
      resources: { cpu: 2, memory_gb: 4 },
      egress: {
        mode: "allow_list",
        allow_internet: true,
        allow: [{ host: "0.0.0.0/0" }, { host: "::/0" }],
      },
    });
  });

  it("rejects a patch with neither resources nor egress before sending", async () => {
    const { neev, calls } = client([]);
    await expect(neev.sandboxes.update("sb-1", {})).rejects.toBeInstanceOf(NeevError);
    await expect(neev.sandboxes.update("sb-1", {})).rejects.toThrow(/resources.*egress/);
    expect(calls).toHaveLength(0);
  });

  it("passes disk_gb through so the server's rejection surfaces (not dropped)", async () => {
    const { neev, calls } = client([
      json(400, { error: "bad_request", details: "disk_gb is not resizable in place" }),
    ]);
    await expect(neev.sandboxes.update("sb-1", { resources: { disk_gb: 20 } })).rejects.toThrow();
    // disk_gb reached the wire unchanged rather than being silently stripped.
    expect((calls[0]?.body as { resources: unknown }).resources).toEqual({ disk_gb: 20 });
  });

  it("updates in place via the Sandbox handle", async () => {
    const { neev, calls } = client([
      json(200, sandboxData()), // get
      json(200, sandboxData({ resources: { cpu: 4, memory_gb: 8 } })), // update
    ]);
    const sb = await neev.sandboxes.get("11111111-1111-1111-1111-111111111111");
    await sb.update({ resources: { cpu: 4, memory_gb: 8 } });
    expect(sb.resources).toEqual({ cpu: 4, memory_gb: 8 });
    expect(calls[1]?.method).toBe("PATCH");
    expect(calls[1]?.body).toEqual({ resources: { cpu: 4, memory_gb: 8 } });
  });
});

describe("sandbox snapshots, rollback, and fork", () => {
  it("creates a snapshot and posts the request body", async () => {
    const { neev, calls } = client([
      json(202, snapshotData({ name: "snap-1" })),
      json(202, snapshotData({ snapshot_type: "filesystem" })),
    ]);
    const snap = await neev.sandboxes.createSnapshot("sb-1", { name: "snap-1" });
    await neev.sandboxes.createSnapshot("sb-1", { snapshot_type: "filesystem" });
    expect(snap.id).toBe("22222222-2222-2222-2222-222222222222");
    expect(snap.status).toBe("Pending");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toContain("/sandboxes/sb-1/snapshots");
    // The caller passes only user-facing fields; the SDK fills the rest.
    expect(calls[0]?.body).toEqual({ name: "snap-1" });
    expect(calls[1]?.body).toEqual({ snapshot_type: "filesystem" });
  });

  it("lists the snapshots of a sandbox", async () => {
    const { neev, calls } = client([
      json(200, {
        items: [snapshotData(), snapshotData({ id: "snap-b" })],
        total: 2,
        page: 1,
        limit: 50,
      }),
    ]);
    const page = await neev.sandboxes.listSnapshots("sb-1", { page: 2, limit: 10 });
    // The paged response preserves total/page/limit so callers can page through all.
    expect(page.items).toHaveLength(2);
    expect(page.total).toBe(2);
    expect(page.items.map((s) => s.id)).toEqual(["22222222-2222-2222-2222-222222222222", "snap-b"]);
    expect(calls[0]?.url).toContain("/sandboxes/sb-1/snapshots");
    expect(calls[0]?.url).toContain("page=2");
    expect(calls[0]?.url).toContain("limit=10");
  });

  it("gets and deletes a snapshot by id", async () => {
    const { neev, calls } = client([
      json(200, snapshotData({ status: "Ready" })),
      json(204, undefined),
    ]);
    const snap = await neev.sandboxes.getSnapshot("snap-x");
    expect(snap.status).toBe("Ready");
    expect(calls[0]?.url).toContain("/snapshots/snap-x");
    await neev.sandboxes.deleteSnapshot("snap-x");
    expect(calls[1]?.method).toBe("DELETE");
    expect(calls[1]?.url).toContain("/snapshots/snap-x");
  });

  it("reads a snapshot's trigger, and a snapshot without one", async () => {
    const { trigger: _, ...untriggered } = snapshotData();
    const { neev } = client([
      json(200, snapshotData({ trigger: "memory_pressure" })),
      json(200, untriggered),
    ]);
    expect((await neev.sandboxes.getSnapshot("snap-a")).trigger).toBe("memory_pressure");
    expect((await neev.sandboxes.getSnapshot("snap-b")).trigger).toBeUndefined();
  });

  it("throws a typed error when a snapshot is not found", async () => {
    const { neev } = client([json(404, { error: "not_found", details: "gone" })]);
    const err = await neev.sandboxes.getSnapshot("missing").catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect((err as NotFoundError).status).toBe(404);
  });

  it("rolls a sandbox back in place to a snapshot", async () => {
    const { neev, calls } = client([json(200, sandboxData({ phase: "Pending" }))]);
    const rolledBack = await neev.sandboxes.rollback("sb-1", "snap-x");
    expect(rolledBack).toBeInstanceOf(Sandbox);
    expect(rolledBack.phase).toBe("Pending"); // handle hydrated from the response
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toContain("/sandboxes/sb-1/rollback");
    expect(calls[0]?.body).toEqual({ snapshot_id: "snap-x" });
  });

  it("forks a sandbox into a new named sandbox", async () => {
    const { neev, calls } = client([json(201, sandboxData({ name: "forked" }))]);
    const fork = await neev.sandboxes.fork("sb-1", "forked");
    expect(fork).toBeInstanceOf(Sandbox);
    expect(fork.name).toBe("forked");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toContain("/sandboxes/sb-1/fork");
    expect(calls[0]?.body).toEqual({ name: "forked" });
  });

  it("exposes snapshot/snapshots/rollback/fork on the Sandbox handle", async () => {
    const { neev, calls } = client([
      json(200, sandboxData()), // get
      json(202, snapshotData()), // snapshot
      json(200, { items: [snapshotData()], total: 1, page: 1, limit: 50 }), // snapshots (list)
      json(200, sandboxData({ phase: "Pending" })), // rollback
      json(201, sandboxData({ name: "child" })), // fork
    ]);
    const sb = await neev.sandboxes.get("sb-1");
    await sb.snapshot();
    const snaps = await sb.snapshots();
    expect(snaps.items).toHaveLength(1);
    await sb.rollback("snap-x");
    const child = await sb.fork("child");
    expect(child.name).toBe("child");
    expect(calls.map((c) => c.url.split("/").pop())).toEqual([
      "sb-1",
      "snapshots",
      "snapshots",
      "rollback",
      "fork",
    ]);
  });

  it("waitForSnapshot polls getSnapshot until the snapshot is Ready", async () => {
    const { neev, calls } = client([
      json(200, snapshotData({ status: "Pending" })),
      json(200, snapshotData({ status: "Running" })),
      json(200, snapshotData({ status: "Ready", size_bytes: 4096 })),
    ]);
    const snap = await neev.sandboxes.waitForSnapshot("snap-1", {
      pollIntervalMs: 1,
      timeoutMs: 1000,
    });
    expect(snap.status).toBe("Ready");
    expect(snap.size_bytes).toBe(4096);
    // One GET per poll until Ready, all against the snapshot item route.
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.method).toBe("GET");
      expect(call.url).toContain("/snapshots/snap-1");
    }
  });

  it("waitForSnapshot throws with the error message when the snapshot fails", async () => {
    const { neev } = client([
      json(200, snapshotData({ status: "Failed", error_message: "disk full" })),
    ]);
    await expect(
      neev.sandboxes.waitForSnapshot("snap-1", { pollIntervalMs: 1, timeoutMs: 1000 }),
    ).rejects.toThrow(/disk full/);
  });

  it("waitForSnapshot throws when it never becomes Ready before the timeout", async () => {
    // A fetch that always reports Pending, so the poll loop can only time out.
    const neev = new Neev({
      apiKey: "k",
      orgId: "org_test",
      projectId: "proj_test",
      maxRetries: 0,
      fetch: async () => json(200, snapshotData({ status: "Pending" })),
    });
    await expect(
      neev.sandboxes.waitForSnapshot("snap-1", { pollIntervalMs: 1, timeoutMs: 10 }),
    ).rejects.toThrow(NeevError);
  });

  it("waitForSnapshot rejects a non-positive timeout before polling", async () => {
    const { neev, calls } = client([]);
    await expect(neev.sandboxes.waitForSnapshot("snap-1", { timeoutMs: 0 })).rejects.toThrow(
      /timeoutMs/,
    );
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["<html>\n<body>bad gateway</body>", "<html>\n<body>bad gateway</body>"],
    ["[1,2]", "[1,2]"],
    ['"oops"', '"oops"'],
  ])("keeps an error body that is not a JSON object (%j) as details", async (text, details) => {
    const { neev } = client([new Response(text, { status: 404 })]);
    const err = (await neev.sandboxes.get("sb-1").catch((e) => e)) as NotFoundError;
    expect(err).toBeInstanceOf(NotFoundError);
    expect(err.details).toBe(details);
  });

  it("sandbox.snapshot({ waitUntilReady: true }) resolves with the Ready snapshot", async () => {
    const { neev, calls } = client([
      json(200, sandboxData()), // get
      json(202, snapshotData({ status: "Pending" })), // createSnapshot
      json(200, snapshotData({ status: "Ready" })), // waitForSnapshot poll
    ]);
    const sb = await neev.sandboxes.get("sb-1");
    const snap = await sb.snapshot({ name: "snap-a", waitUntilReady: true, pollIntervalMs: 1 });
    expect(snap.status).toBe("Ready");
    // The create body carries only the request fields, not the wait controls.
    expect(calls[1]?.body).toEqual({ name: "snap-a" });
    expect(calls[2]?.url).toContain("/snapshots/");
  });

  it("sandbox.snapshot() without waitUntilReady returns Pending without polling", async () => {
    const { neev, calls } = client([
      json(200, sandboxData()), // get
      json(202, snapshotData({ status: "Pending" })), // createSnapshot
    ]);
    const sb = await neev.sandboxes.get("sb-1");
    const snap = await sb.snapshot();
    expect(snap.status).toBe("Pending");
    // Only get + create — no follow-up getSnapshot poll.
    expect(calls).toHaveLength(2);
  });
});

describe("preview ports", () => {
  it("exposes a port and returns it with its preview URL", async () => {
    const { neev, calls } = client([
      json(200, { port: 3000, preview_url: "https://p.example/app" }),
    ]);
    const p = await neev.sandboxes.exposePort("sb-1", 3000);
    expect(p).toEqual({ port: 3000, preview_url: "https://p.example/app" });
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toMatch(/\/sandboxes\/sb-1\/ports$/);
    expect(calls[0]?.body).toEqual({ port: 3000 });
  });

  it("forwards a chosen slug on expose, which rotates the preview URL", async () => {
    const { neev, calls } = client([
      json(200, { port: 3000, slug: "k3x9q2ab", preview_url: "https://k3x9q2ab.p.example" }),
    ]);
    const p = await neev.sandboxes.exposePort("sb-1", 3000, { slug: "k3x9q2ab" });
    expect(p.slug).toBe("k3x9q2ab");
    expect(calls[0]?.body).toEqual({ port: 3000, slug: "k3x9q2ab" });
  });

  it("still accepts a scope as the third argument, alone or with a slug", async () => {
    const { neev, calls } = client([
      json(200, { port: 3000, slug: "k3x9q2ab", preview_url: "https://k3x9q2ab.p.example" }),
      json(200, { port: 3000, slug: "zz11yy22", preview_url: "https://zz11yy22.p.example" }),
    ]);
    await neev.sandboxes.exposePort("sb-1", 3000, { orgId: "org-x", projectId: "prj-y" });
    await neev.sandboxes.exposePort("sb-1", 3000, { projectId: "prj-y", slug: "zz11yy22" });
    expect(calls[0]?.url).toMatch(/\/orgs\/org-x\/projects\/prj-y\/sandboxes\/sb-1\/ports$/);
    expect(calls[0]?.body).toEqual({ port: 3000 });
    expect(calls[1]?.url).toMatch(/\/projects\/prj-y\/sandboxes\/sb-1\/ports$/);
    expect(calls[1]?.body).toEqual({ port: 3000, slug: "zz11yy22" });
  });

  it("getPortUrl forwards the slug to the expose call", async () => {
    const { neev, calls } = client([
      json(200, { port: 3000, slug: "abcd1234", preview_url: "https://abcd1234.p.example" }),
    ]);
    const url = await neev.sandboxes.getPortUrl("sb-1", 3000, {
      slug: "abcd1234",
      waitUntilReady: false,
    });
    expect(url).toBe("https://abcd1234.p.example");
    expect(calls[0]?.body).toEqual({ port: 3000, slug: "abcd1234" });
  });

  it("lists exposed ports", async () => {
    const { neev, calls } = client([
      json(200, { ports: [{ port: 3000, preview_url: "https://p.example/a" }] }),
    ]);
    const ports = await neev.sandboxes.listPorts("sb-1");
    expect(ports).toHaveLength(1);
    expect(ports[0]?.port).toBe(3000);
    expect(calls[0]?.url).toMatch(/\/sandboxes\/sb-1\/ports$/);
  });

  it("revokes a port by number", async () => {
    const { neev, calls } = client([new Response(null, { status: 204 })]);
    await neev.sandboxes.revokePort("sb-1", 3000);
    expect(calls[0]?.method).toBe("DELETE");
    expect(calls[0]?.url).toMatch(/\/sandboxes\/sb-1\/ports\/3000$/);
  });

  it("getPortUrl without waiting returns the URL after a single expose call", async () => {
    const { neev, calls } = client([
      json(200, { port: 3000, preview_url: "https://p.example/app" }),
    ]);
    const url = await neev.sandboxes.getPortUrl("sb-1", 3000, { waitUntilReady: false });
    expect(url).toBe("https://p.example/app");
    expect(calls).toHaveLength(1); // expose only — no readiness probe
  });

  it("getPortUrl polls the preview URL until the gateway routes it", async () => {
    const { neev, calls } = client([
      json(200, { port: 3000, preview_url: "https://p.example/app" }),
      new Response(null, { status: 404 }), // route not provisioned yet
      new Response(null, { status: 502 }), // routed — nothing listening yet, but reachable
    ]);
    const url = await neev.sandboxes.getPortUrl("sb-1", 3000, {
      pollIntervalMs: 1,
      timeoutMs: 5000,
    });
    expect(url).toBe("https://p.example/app");
    expect(calls).toHaveLength(3);
    expect(calls[1]?.url).toBe("https://p.example/app"); // probed the preview URL itself
    expect(calls[1]?.method).toBe("GET");
  });

  // 404: an API-only app with nothing at its root; 403: a sign-in-gated root.
  it.each([404, 403])("getPortUrl treats the app's own %i as routed", async (status) => {
    const { neev, calls } = client([
      json(200, { port: 3000, preview_url: "https://p.example/app" }),
      // The edge marks a response the app produced; its own 403/404 carry no mark.
      new Response(null, { status, headers: { "x-envoy-upstream-service-time": "3" } }),
    ]);
    const url = await neev.sandboxes.getPortUrl("sb-1", 3000, {
      pollIntervalMs: 1,
      timeoutMs: 5000,
    });
    expect(url).toBe("https://p.example/app");
    expect(calls).toHaveLength(2);
  });

  it("getPortUrl throws when the preview URL never becomes routable", async () => {
    const notReady = Array.from({ length: 20 }, () => new Response(null, { status: 404 }));
    const { neev } = client([
      json(200, { port: 3000, preview_url: "https://p.example/app" }),
      ...notReady,
    ]);
    await expect(
      neev.sandboxes.getPortUrl("sb-1", 3000, { pollIntervalMs: 1, timeoutMs: 15 }),
    ).rejects.toThrow(/not routable/);
  });

  it("getPortUrl aborts a stalled probe so the timeout budget is honored", async () => {
    // The expose call returns normally; the readiness probe stalls until aborted.
    let probeAborted = false;
    const urlOf = (input: Parameters<typeof fetch>[0]): string =>
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (urlOf(input).endsWith("/ports")) {
        return json(200, { port: 3000, preview_url: "https://p.example/app" });
      }
      // The readiness probe: never resolve until its abort signal fires.
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          probeAborted = true;
          reject(new Error("aborted"));
        });
      });
    }) as typeof fetch;
    const neev = new Neev({
      apiKey: "k",
      orgId: "o",
      projectId: "p",
      maxRetries: 0,
      fetch: fetchImpl,
    });
    await expect(
      neev.sandboxes.getPortUrl("sb-1", 3000, { pollIntervalMs: 5, timeoutMs: 30 }),
    ).rejects.toThrow(/not routable/);
    expect(probeAborted).toBe(true);
  });

  it("sandbox.getUrl delegates through the handle", async () => {
    const { neev, calls } = client([
      json(200, sandboxData({ id: "sb-1", phase: "Ready" })),
      json(200, { port: 8080, preview_url: "https://p.example/ui" }),
    ]);
    const sandbox: Sandbox = await neev.sandboxes.get("sb-1");
    const url = await sandbox.getUrl({ port: 8080, waitUntilReady: false });
    expect(url).toBe("https://p.example/ui");
    expect(calls[1]?.body).toEqual({ port: 8080 });
  });

  it("sandbox.getUrl and sandbox.exposePort forward a slug", async () => {
    const { neev, calls } = client([
      json(200, sandboxData({ id: "sb-1", phase: "Ready" })),
      json(200, { port: 8080, slug: "zz11yy22", preview_url: "https://zz11yy22.p.example" }),
      json(200, { port: 8080, slug: "qq33rr44", preview_url: "https://qq33rr44.p.example" }),
    ]);
    const sandbox: Sandbox = await neev.sandboxes.get("sb-1");
    await sandbox.getUrl({ port: 8080, slug: "zz11yy22", waitUntilReady: false });
    const rotated = await sandbox.exposePort(8080, { slug: "qq33rr44" });
    expect(calls[1]?.body).toEqual({ port: 8080, slug: "zz11yy22" });
    expect(calls[2]?.body).toEqual({ port: 8080, slug: "qq33rr44" });
    expect(rotated.preview_url).toBe("https://qq33rr44.p.example");
  });
});

describe("audit event classes", () => {
  const launch = auditEvent({
    class_uid: 1007,
    class_name: "Process Activity",
    category_uid: 1,
    category_name: "System Activity",
    activity_id: 1,
    activity_name: "Launch",
    type_uid: 100701,
    type_name: "Process Activity: Launch",
    actor: { user: { type: "Unknown", type_id: 0, uid: "unknown" }, process: { pid: 39 } },
    api: undefined,
    process: {
      pid: 40,
      name: "curl",
      working_directory: "/workspace",
      file: { name: "curl", path: "/usr/bin/curl", type_id: 8, type: "Executable File" },
      parent_process: { pid: 39 },
    },
    device: { type_id: 6, type: "Virtual", uid: "sb-1" },
  });
  const killed = auditEvent({
    class_uid: 1007,
    class_name: "Process Activity",
    category_uid: 1,
    category_name: "System Activity",
    activity_id: 2,
    activity_name: "Terminate",
    type_uid: 100702,
    type_name: "Process Activity: Terminate",
    status_id: 2,
    status: "Failure",
    status_detail: "signal 9",
    actor: { user: { type: "Unknown", type_id: 0, uid: "unknown" } },
    api: undefined,
    process: { pid: 40, name: "curl", parent_process: { pid: 39 } },
  });
  const connect = auditEvent({
    class_uid: 4001,
    class_name: "Network Activity",
    category_uid: 4,
    category_name: "Network Activity",
    activity_id: 1,
    activity_name: "Open",
    type_uid: 400101,
    type_name: "Network Activity: Open",
    actor: {
      user: { type: "Unknown", type_id: 0, uid: "unknown" },
      process: { pid: 40, name: "curl", parent_process: { pid: 39 } },
    },
    api: undefined,
    dst_endpoint: { ip: "10.0.0.5", port: 443 },
  });

  it("returns API, process and network events in one page", async () => {
    const { neev } = client([
      json(200, {
        from: "2026-10-01T00:00:00Z",
        to: "2026-10-02T00:00:00Z",
        retention_days: 30,
        window_truncated: false,
        data: [connect, killed, launch, auditEvent({ api: { operation: "exec" } })],
      }),
    ]);
    const page = await neev.sandboxes.audit("sb-1");
    expect(page.data.map((e) => e.class_uid)).toEqual([4001, 1007, 1007, 6003]);
    expect(page.data[0]?.dst_endpoint).toEqual({ ip: "10.0.0.5", port: 443 });
    expect(page.data[0]?.actor.process?.name).toBe("curl");
    expect(page.data[1]?.exit_code).toBeUndefined();
    expect(page.data[1]?.status_detail).toBe("signal 9");
    expect(page.data[2]?.process?.file?.path).toBe("/usr/bin/curl");
    expect(page.data[2]?.process?.parent_process?.pid).toBe(39);
    expect(page.data[3]?.api?.operation).toBe("exec");
  });
});

describe("audit trail", () => {
  const trail = {
    from: "2026-10-01T00:00:00Z",
    to: "2026-10-02T00:00:00Z",
    retention_days: 30,
    window_truncated: false,
    next_cursor: "c2",
    data: [auditEvent({ api: { operation: "exec" } })],
  };

  it("reads one page with the window and paging query", async () => {
    const { neev, calls } = client([json(200, trail)]);
    const page = await neev.sandboxes.audit("sb-1", {
      from: "2026-10-01T00:00:00Z",
      to: "2026-10-02T00:00:00Z",
      cursor: "c1",
      limit: 50,
    });
    expect(page.data[0]?.api?.operation).toBe("exec");
    expect(page.data[0]?.actor.user.type).toBe("API Key");
    expect(page.next_cursor).toBe("c2");
    const url = new URL(calls[0]?.url ?? "");
    expect(calls[0]?.method).toBe("GET");
    expect(url.pathname).toMatch(/\/sandboxes\/sb-1\/audit$/);
    expect(url.searchParams.get("from")).toBe("2026-10-01T00:00:00Z");
    expect(url.searchParams.get("to")).toBe("2026-10-02T00:00:00Z");
    expect(url.searchParams.get("cursor")).toBe("c1");
    expect(url.searchParams.get("limit")).toBe("50");
  });

  it("sends no query when called with no params, and the handle delegates", async () => {
    const { neev, calls } = client([
      json(200, sandboxData({ id: "sb-1" })),
      json(200, { ...trail, next_cursor: undefined }),
    ]);
    const sb = await neev.sandboxes.get("sb-1");
    const page = await sb.audit();
    expect(page.next_cursor).toBeUndefined();
    expect(new URL(calls[1]?.url ?? "").search).toBe("");
    expect(calls[1]?.url).toMatch(/\/sandboxes\/sb-1\/audit$/);
  });

  const filterCases: { name: string; params: AuditParams; expected: Record<string, string> }[] = [
    { name: "one operation", params: { operation: "exec" }, expected: { operation: "exec" } },
    {
      name: "several operations joined with commas",
      params: { operation: ["exec", "pty_command"] },
      expected: { operation: "exec,pty_command" },
    },
    { name: "status", params: { status: "failure" }, expected: { status: "failure" } },
    {
      name: "one actor type",
      params: { actorType: "api_key" },
      expected: { actor_type: "api_key" },
    },
    {
      name: "several actor types joined with commas",
      params: { actorType: ["user", "system"] },
      expected: { actor_type: "user,system" },
    },
    { name: "actor uid", params: { actorUid: "u-1" }, expected: { actor_uid: "u-1" } },
    {
      name: "credential uid",
      params: { credentialUid: "k-1" },
      expected: { credential_uid: "k-1" },
    },
  ];
  it.each(filterCases)("sends the $name filter", async ({ params, expected }) => {
    const { neev, calls } = client([json(200, trail)]);
    await neev.sandboxes.audit("sb-1", params);
    const url = new URL(calls[0]?.url ?? "");
    expect(Object.fromEntries(url.searchParams)).toEqual(expected);
  });
});

describe("desktop handoffs", () => {
  const handoff = (fields: Record<string, unknown> = {}) => ({
    id: "h-1",
    status: "active",
    message: "Log in, then press Done",
    expires_at: "2026-12-24T12:30:00Z",
    created_at: "2026-12-24T12:00:00Z",
    released: false,
    ...fields,
  });
  const path = "/sandboxes/sb-1/handoffs";

  it("creates a handoff with its link, reads, cancels it and waits on the handle", async () => {
    const { neev, calls } = client([
      json(201, handoff({ url: "https://handoff.example/h/abc" })),
      json(200, handoff()),
      json(200, handoff({ status: "cancelled", released: true, ended_at: "2026-12-24T12:05:00Z" })),
      json(200, sandboxData({ id: "sb-1" })),
      json(201, handoff({ url: "https://handoff.example/h/def" })),
      json(200, handoff({ status: "done", released: true })),
    ]);
    const created = await neev.sandboxes.createHandoff("sb-1", {
      message: "Log in, then press Done",
      timeoutSeconds: 600,
    });
    expect(created.url).toBe("https://handoff.example/h/abc");
    expect((await neev.sandboxes.getHandoff("sb-1", "h-1")).status).toBe("active");
    expect((await neev.sandboxes.cancelHandoff("sb-1", "h-1")).released).toBe(true);

    const sb = await neev.sandboxes.get("sb-1");
    expect((await sb.handoff({ message: "again" })).url).toBe("https://handoff.example/h/def");
    expect((await sb.waitForHandoff("h-1")).status).toBe("done");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toMatch(new RegExp(`${path}$`));
    expect(calls[0]?.body).toEqual({ message: "Log in, then press Done", timeout_seconds: 600 });
    expect(calls[1]?.url).toMatch(new RegExp(`${path}/h-1$`));
    expect(calls[2]?.method).toBe("POST");
    expect(calls[2]?.url).toMatch(new RegExp(`${path}/h-1/cancel$`));
    expect(calls[4]?.body).toEqual({ message: "again" });
    expect(new URL(calls[5]?.url ?? "").searchParams.get("timeout_seconds")).toBe("20");
  });

  it("waits across calls until the desktop is released", async () => {
    const { neev, calls } = client([
      json(200, handoff()),
      json(200, handoff()),
      json(200, handoff({ status: "done", released: true })),
    ]);
    const h = await neev.sandboxes.waitForHandoff("sb-1", "h-1");
    expect(h.released).toBe(true);
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      expect(c.url).toMatch(/\/handoffs\/h-1\/wait\?timeout_seconds=20$/);
    }
  });

  it("returns the handoff still active once timeoutMs passes, asking the server for no longer", async () => {
    const { neev, calls } = client([json(200, handoff())]);
    const h = await neev.sandboxes.waitForHandoff("sb-1", "h-1", { timeoutMs: 0 });
    expect(h.released).toBe(false);
    expect(new URL(calls[0]?.url ?? "").searchParams.get("timeout_seconds")).toBe("1");
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses timeoutMs %s before calling",
    async (timeoutMs) => {
      const { neev, calls } = client([]);
      await expect(neev.sandboxes.waitForHandoff("sb-1", "h-1", { timeoutMs })).rejects.toThrow(
        NeevError,
      );
      expect(calls).toHaveLength(0);
    },
  );

  it("stops waiting when the caller's signal aborts", async () => {
    const { neev, calls } = client([json(200, handoff()), json(200, handoff())]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      neev.sandboxes.waitForHandoff("sb-1", "h-1", { signal: controller.signal }),
    ).rejects.toBeInstanceOf(APIConnectionError);
    expect(calls).toHaveLength(0);
  });

  it("surfaces a second handoff as a 409 handoff_active", async () => {
    const { neev } = client([
      json(409, { code: "handoff_active", message: "a person has the desktop" }),
    ]);
    await expect(neev.sandboxes.createHandoff("sb-1", { message: "x" })).rejects.toMatchObject({
      status: 409,
      code: "handoff_active",
    });
  });
});
