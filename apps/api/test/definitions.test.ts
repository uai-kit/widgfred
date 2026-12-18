import { beforeEach, describe, expect, it } from "vitest";
import { TEMPLATES } from "@widgfred/schema";
import { createDefinition, makeHarness, publish, type Harness } from "./helpers.ts";

let h: Harness;
beforeEach(() => {
  h = makeHarness();
});

const json = async (res: Response) => (await res.json()) as any;

describe("catalog", () => {
  it("lists sources with schema and sample, and the templates", async () => {
    const sources = await json(await h.req("GET", "/v1/builder/sources"));
    expect(sources.map((s: any) => s.ref)).toEqual(["ds_bookings_today", "ds_news_top"]);
    expect(sources[0]).toMatchObject({ ref: "ds_bookings_today", sample: { hotel: { id: "h_mirador" } } });
    expect(sources[0].schema.type).toBe("object");
    expect(sources[1].sample.items.length).toBeGreaterThanOrEqual(6);
    const templates = await json(await h.req("GET", "/v1/builder/templates"));
    expect(templates.map((t: any) => t.id)).toEqual(TEMPLATES.map((t) => t.id));
  });
});

describe("definitions CRUD", () => {
  it("creates from a template with a server-assigned id, lists, reads, updates and deletes", async () => {
    const created = await createDefinition(h);
    expect(created.id).toMatch(/^wd_/);
    expect(created.name).toBe("Bookings today");

    const list = await json(await h.req("GET", "/v1/builder/definitions"));
    expect(list).toEqual([
      expect.objectContaining({ id: created.id, name: "Bookings today", publishedVersion: null, families: ["systemSmall", "systemMedium"] }),
    ]);

    const got = await json(await h.req("GET", `/v1/builder/definitions/${created.id}`));
    expect(got).toMatchObject({ draft: { id: created.id }, publishedVersion: null });

    const put = await h.req("PUT", `/v1/builder/definitions/${created.id}`, { body: { ...got.draft, name: "Renamed" } });
    expect(put.status).toBe(200);
    expect((await json(put)).name).toBe("Renamed");

    expect((await h.req("DELETE", `/v1/builder/definitions/${created.id}`)).status).toBe(204);
    const gone = await h.req("GET", `/v1/builder/definitions/${created.id}`);
    expect(gone.status).toBe(404);
    expect(await json(gone)).toMatchObject({ error: "not_found" });
  });

  it("creates from a full definition without an id, and rejects schema violations with issues", async () => {
    const { id: _id, ...tpl } = TEMPLATES[0]!;
    const ok = await h.req("POST", "/v1/builder/definitions", { body: tpl });
    expect(ok.status).toBe(201);

    const bad = await h.req("POST", "/v1/builder/definitions", { body: { ...tpl, name: "" } });
    expect(bad.status).toBe(400);
    const body = await json(bad);
    expect(body.error).toBe("invalid_definition");
    expect(body.issues[0]).toMatchObject({ level: "error", path: "/name" });

    expect((await h.req("POST", "/v1/builder/definitions", { body: { templateId: "nope" } })).status).toBe(400);
  });

  it("rejects an invalid PUT and keeps the stored draft", async () => {
    const def = await createDefinition(h);
    const res = await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: { ...def, refresh: { mode: "push" } } });
    expect(res.status).toBe(400);
    expect((await json(await h.req("GET", `/v1/builder/definitions/${def.id}`))).draft.refresh).toEqual(def.refresh);
  });
});

describe("publish", () => {
  it("answers 422 with issues for an invalid tree and does not create a version", async () => {
    const def = await createDefinition(h);
    const broken = structuredClone(def) as any;
    // A binding that blows up at evaluation time, in a node that needs it.
    broken.families.systemSmall.root.children[1].text = "{{ $number( }}";
    await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: broken });

    const res = await publish(h, def.id);
    expect(res.status).toBe(422);
    const body = await json(res);
    expect(body.error).toBe("invalid");
    expect(body.issues.some((i: any) => i.level === "error" && i.family === "systemSmall")).toBe(true);
    expect(await json(await h.req("GET", `/v1/builder/definitions/${def.id}/versions`))).toEqual([]);
  });

  it("answers 422 for an unknown data source", async () => {
    const def = await createDefinition(h);
    const broken = { ...def, dataSources: [{ id: "bookings", ref: "ds_nope" }] };
    await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: broken });
    const body = await json(await publish(h, def.id));
    expect(body.issues).toContainEqual(expect.objectContaining({ path: "/dataSources/0/ref" }));
  });

  it("creates version n+1, stores a live snapshot per family and logs it", async () => {
    const def = await createDefinition(h);
    const first = await publish(h, def.id);
    expect(first.status).toBe(200);
    expect(await json(first)).toMatchObject({ version: 1, issues: expect.any(Array) });
    expect((await json(await publish(h, def.id))).version).toBe(2);

    const versions = await json(await h.req("GET", `/v1/builder/definitions/${def.id}/versions`));
    expect(versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect((await json(await h.req("GET", `/v1/builder/definitions/${def.id}`))).publishedVersion).toBe(2);

    expect(h.db.getSnapshot("demo-user", def.id, "systemSmall")).toMatchObject({ version: 2 });
    expect(h.db.getSnapshot("demo-user", def.id, "systemMedium")).toBeDefined();
    const events = await json(await h.req("GET", "/v1/builder/events"));
    expect(events.filter((e: any) => e.type === "definition.published").map((e: any) => e.detail.version)).toEqual([2, 1]);
  });

  it("rollback republishes an old version's content as a new version", async () => {
    const def = await createDefinition(h);
    await publish(h, def.id);
    await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: { ...def, name: "Second" } });
    await publish(h, def.id);

    const res = await h.req("POST", `/v1/builder/definitions/${def.id}/rollback`, { body: { version: 1 } });
    expect(await json(res)).toEqual({ version: 3 });
    expect(h.db.getVersion(def.id, 3)).toMatchObject({ name: "Bookings today", version: 3 });
    expect((await h.req("POST", `/v1/builder/definitions/${def.id}/rollback`, { body: { version: 99 } })).status).toBe(404);
  });
});

describe("preview", () => {
  it("resolves sample data by default and returns the binding scope", async () => {
    const def = await createDefinition(h);
    const res = await h.req("POST", "/v1/builder/preview", { body: { definition: def } });
    const body = await json(res);
    expect(Object.keys(body.snapshots)).toEqual(["systemSmall", "systemMedium"]);
    expect(body.scope.bookings.count).toBe(12);
    expect(body.scope.user.id).toBe("demo-user");
    expect(body.snapshots.systemSmall.root.children[1].text).toBe("12");
  });

  it("resolves live data from the web app", async () => {
    const def = await createDefinition(h);
    const body = await json(await h.req("POST", "/v1/builder/preview", { body: { definition: def, data: "live" } }));
    expect(body.issues.filter((i: any) => i.level === "error")).toEqual([]);
    expect(body.scope.bookings.hotel.name).toBe("Hotel Mirador");
    expect(body.scope.bookings.count).toBeGreaterThanOrEqual(12);
  });

  it("reports schema errors as issues instead of failing", async () => {
    const res = await h.req("POST", "/v1/builder/preview", { body: { definition: { name: "x" } } });
    expect(res.status).toBe(200);
    expect((await json(res)).issues.length).toBeGreaterThan(0);
    expect((await h.req("POST", "/v1/builder/preview", { body: { definition: {}, data: "bogus" } })).status).toBe(400);
  });
});
