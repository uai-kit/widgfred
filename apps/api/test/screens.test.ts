import { describe, expect, it } from "vitest";
import { ScreenSnapshotSchema, TEMPLATES, type ValidationIssue } from "@widgfred/schema";
import { createBindingResolver, createEvaluator } from "../src/resolver/bindings.ts";
import { createDefinition, events, makeHarness, pairDevice, placeWidget, publish, type Harness } from "./helpers.ts";

const json = async (res: Response) => (await res.json()) as any;

const scope = {
  news: { items: [{ id: "a", t: "A", tags: ["x", "y"] }, { id: "b", t: "B", tags: ["z"] }, { id: "c", t: "C", tags: [] }] },
  one: { id: "solo" },
};

function setup() {
  const issues: ValidationIssue[] = [];
  const resolve = createBindingResolver(createEvaluator("en-US", "UTC"), scope, issues);
  return { issues, resolve };
}

const list = (repeat: object, children: unknown[]) => ({ type: "VStack", repeat, children });

describe("repeat", () => {
  it("expands children per item, honours limit, `as` and `index`, and strips `repeat`", async () => {
    const { resolve, issues } = setup();
    const out = await resolve(
      list({ items: "{{ news.items }}", limit: 2 }, [
        { type: "Text", text: "{{ item.t }}" },
        { type: "Text", text: "{{ $string(index) }}" },
      ]),
      "/n",
    );
    expect(out).toEqual({
      type: "VStack",
      children: [
        { type: "Text", text: "A" }, { type: "Text", text: "0" },
        { type: "Text", text: "B" }, { type: "Text", text: "1" },
      ],
    });
    expect(issues).toEqual([]);

    const named = await resolve(list({ items: "{{ news.items }}", as: "story" }, [{ type: "Text", text: "{{ story.id }}" }]), "/n");
    expect((named as any).children.map((c: any) => c.text)).toEqual(["a", "b", "c"]);
  });

  it("treats a single object as one item and undefined as none", async () => {
    const { resolve, issues } = setup();
    expect(await resolve(list({ items: "{{ one }}" }, [{ type: "Text", text: "{{ item.id }}" }]), "/n"))
      .toEqual({ type: "VStack", children: [{ type: "Text", text: "solo" }] });
    expect(await resolve(list({ items: "{{ nothing.here }}" }, [{ type: "Text", text: "x" }]), "/n"))
      .toEqual({ type: "VStack", children: [] });
    expect(issues).toEqual([]);
  });

  it("supports nested repeats where the inner `as` shadows the outer one", async () => {
    const { resolve } = setup();
    const out = await resolve(
      list({ items: "{{ news.items }}", limit: 2 }, [
        list({ items: "{{ item.tags }}", as: "item" }, [{ type: "Text", text: "{{ item }}" }]),
        list({ items: "{{ item.tags }}", as: "tag" }, [{ type: "Text", text: "{{ item.id & tag }}" }]),
      ]),
      "/n",
    );
    expect(out).toEqual({
      type: "VStack",
      children: [
        { type: "VStack", children: [{ type: "Text", text: "x" }, { type: "Text", text: "y" }] },
        { type: "VStack", children: [{ type: "Text", text: "ax" }, { type: "Text", text: "ay" }] },
        { type: "VStack", children: [{ type: "Text", text: "z" }] },
        { type: "VStack", children: [{ type: "Text", text: "bz" }] },
      ],
    });
  });

  it("turns a failing items expression into an issue at .../repeat/items and yields no children", async () => {
    const { resolve, issues } = setup();
    const out = await resolve({ type: "VStack", children: [list({ items: "{{ $oops( }}" }, [{ type: "Text", text: "x" }])] }, "/families/systemLarge/root");
    expect(out).toEqual({ type: "VStack", children: [{ type: "VStack", children: [] }] });
    expect(issues).toEqual([
      expect.objectContaining({ level: "error", path: "/families/systemLarge/root/children/0/repeat/items" }),
    ]);
  });
});

describe("open", () => {
  it("resolves params like other props and keeps `screen` literal", async () => {
    const { resolve } = setup();
    const out = await resolve(
      { type: "Text", text: "x", open: { screen: "{{ not.a.binding }}", params: { id: "{{ news.items[0].id }}", n: "{{ 3 }}", gone: "{{ nothing }}" } } },
      "/n",
    );
    expect(out).toEqual({ type: "Text", text: "x", open: { screen: "{{ not.a.binding }}", params: { id: "a", n: 3 } } });
  });
});

describe("preview", () => {
  const news = async (h: Harness) => {
    const def = await createDefinition(h, "tpl_news_reader");
    return { def, run: async (extra: object = {}) => json(await h.req("POST", "/v1/builder/preview", { body: { definition: def, ...extra } })) };
  };

  it("returns the article screen with params from the first open and the right title", async () => {
    const h = makeHarness();
    const { run } = await news(h);
    const body = await run();
    expect(body.issues.filter((i: any) => i.level === "error")).toEqual([]);
    const first = body.scope.news.items[0];
    expect(Object.keys(body.screens)).toEqual(["article"]);
    expect(body.screens.article).toMatchObject({ screen: "article", params: { id: first.id }, title: first.section });
    expect(ScreenSnapshotSchema.safeParse(body.screens.article).success).toBe(true);
    expect(JSON.stringify(body.screens.article)).toContain(first.title);
    expect(JSON.stringify(body.screens.article)).not.toContain("{{");
  });

  it("lets screenParams override the params", async () => {
    const h = makeHarness();
    const { run } = await news(h);
    const body = await run({ screenParams: { article: { id: "n_sample_3" } } });
    const story = body.scope.news.items.find((s: any) => s.id === "n_sample_3");
    expect(body.screens.article.params).toEqual({ id: "n_sample_3" });
    expect(body.screens.article.title).toBe(story.section);
    expect(JSON.stringify(body.screens.article)).toContain(story.title);
  });

  it("reports an open that targets a missing screen as an error, and warns about unopened screens", async () => {
    const h = makeHarness();
    const { def, run } = await news(h);
    const broken = structuredClone(def) as any;
    broken.families.systemSmall.root.open.screen = "nope";
    const body = await run({ definition: broken });
    expect(body.issues).toContainEqual(expect.objectContaining({ level: "error", family: "systemSmall", path: expect.stringContaining("/open") }));

    const unopened = structuredClone(def) as any;
    unopened.screens.other = unopened.screens.article;
    const warned = await run({ definition: unopened });
    expect(warned.issues).toContainEqual(expect.objectContaining({ level: "warning", screen: "other" }));
  });
});

describe("publish", () => {
  it("publishes tpl_news_reader and answers 422 when an open targets a missing screen", async () => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_news_reader");
    const ok = await publish(h, def.id);
    expect(ok.status).toBe(200);
    expect((await json(ok)).issues.filter((i: any) => i.level === "error")).toEqual([]);

    const broken = structuredClone(def) as any;
    broken.families.systemMedium.root.children[1].children[0].open.screen = "missing";
    await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: broken });
    const res = await publish(h, def.id);
    expect(res.status).toBe(422);
    expect((await json(res)).issues).toContainEqual(expect.objectContaining({ level: "error", family: "systemMedium" }));
  });

  it("blocks publishing when a screen has errors with its sample params", async () => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_news_reader");
    const broken = structuredClone(def) as any;
    broken.screens.article.root.children[1].text = "{{ $number( }}";
    await h.req("PUT", `/v1/builder/definitions/${def.id}`, { body: broken });
    const res = await publish(h, def.id);
    expect(res.status).toBe(422);
    expect((await json(res)).issues).toContainEqual(expect.objectContaining({ level: "error", screen: "article" }));
  });
});

describe("device screens", () => {
  const params = (p: unknown) => encodeURIComponent(JSON.stringify(p));

  async function setup() {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_news_reader");
    await publish(h, def.id);
    const device = await pairDevice(h);
    const stories = (await json(await h.req("GET", "/mock-webapp/api/news/top", {
      headers: { authorization: `Bearer ${h.config.serviceToken}`, "x-acting-user": "demo-user" },
    }))).items;
    return { h, def, device, stories };
  }

  it("returns a valid ScreenSnapshot resolved live and logs screen.opened", async () => {
    const { h, def, device, stories } = await setup();
    const res = await h.req("GET", `/v1/device/screens/${def.id}/article?params=${params({ id: stories[1].id })}`, { token: device.token });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(ScreenSnapshotSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ definitionId: def.id, version: 1, screen: "article", params: { id: stories[1].id }, title: stories[1].section });
    expect(JSON.stringify(body)).toContain(stories[1].title);

    const opened = (await events(h)).filter((e) => e.type === "screen.opened");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ deviceId: device.deviceId, detail: { screen: "article", params: { id: stories[1].id } } });
  });

  it("answers 404 for an unknown screen, unknown definition or unauthenticated device", async () => {
    const { h, def, device } = await setup();
    const unknownScreen = await h.req("GET", `/v1/device/screens/${def.id}/nope`, { token: device.token });
    expect(unknownScreen.status).toBe(404);
    expect(await json(unknownScreen)).toMatchObject({ error: "not_found" });
    expect((await h.req("GET", "/v1/device/screens/wd_nope/article", { token: device.token })).status).toBe(404);
    expect((await h.req("GET", `/v1/device/screens/${def.id}/article`)).status).toBe(401);
  });

  it("answers 404 for a draft that was never published", async () => {
    const { h, device } = await setup();
    const draft = await createDefinition(h, "tpl_news_reader");
    expect((await h.req("GET", `/v1/device/screens/${draft.id}/article`, { token: device.token })).status).toBe(404);
  });

  it("answers 400 invalid_params for params that are not a JSON object of scalars", async () => {
    const { h, def, device } = await setup();
    for (const bad of ["not json", params([1]), params({ id: { x: 1 } }), params("str")]) {
      const res = await h.req("GET", `/v1/device/screens/${def.id}/article?params=${bad}`, { token: device.token });
      expect(res.status).toBe(400);
      expect(await json(res)).toMatchObject({ error: "invalid_params" });
    }
    expect((await events(h)).filter((e) => e.type === "screen.opened")).toHaveLength(0);
  });

  it("keeps the template's screen ids consistent", () => {
    expect(Object.keys(TEMPLATES.find((t) => t.id === "tpl_news_reader")!.screens!)).toEqual(["article"]);
  });
});

describe("news", () => {
  it("re-resolves a placed news widget when a story is published and schedules a push", async () => {
    const h = makeHarness();
    const def = await createDefinition(h, "tpl_news_reader");
    await publish(h, def.id);
    const { device } = await placeWidget(h, def.id, "systemSmall");
    const before = h.db.getSnapshot("demo-user", def.id, "systemSmall")!;

    const res = await h.req("POST", "/v1/builder/demo/news", { body: { title: "Breaking: tests pass" } });
    expect(res.status).toBe(201);
    const { story } = await json(res);
    expect(story).toMatchObject({ title: "Breaking: tests pass" });
    expect(story.body).toContain("\n\n");

    const log = await events(h);
    expect(log.find((e) => e.type === "event.received")!.detail).toMatchObject({ type: "news.published", subscriptionKeys: ["news:top"] });
    expect(log.map((e) => e.type)).toEqual(expect.arrayContaining(["snapshot.resolved", "push.scheduled"]));
    expect(log.find((e) => e.type === "push.scheduled")).toMatchObject({ deviceId: device.deviceId });

    const after = h.db.getSnapshot("demo-user", def.id, "systemSmall")!;
    expect(after.hash).not.toBe(before.hash);
    expect(JSON.stringify(after.snapshot.root)).toContain("Breaking: tests pass");
    expect(JSON.stringify(after.snapshot.root)).toContain(story.id); // the widget's open params point at the new story
  });

  it("demo endpoint creates a story without a title from the headline list", async () => {
    const h = makeHarness();
    const { story } = await json(await h.req("POST", "/v1/builder/demo/news", { body: {} }));
    expect(story.title).toEqual(expect.any(String));
    expect(story.title.length).toBeGreaterThan(5);
    expect(story.id).toMatch(/^n_/);
  });

  it("mock news feed: newest first, max 20, auth enforced", async () => {
    const h = makeHarness();
    const headers = { authorization: `Bearer ${h.config.serviceToken}`, "x-acting-user": "demo-user" };
    expect((await h.req("GET", "/mock-webapp/api/news/top")).status).toBe(401);
    expect((await h.req("GET", "/mock-webapp/api/news/top", { headers: { authorization: `Bearer ${h.config.serviceToken}` } })).status).toBe(403);

    const seeded = (await json(await h.req("GET", "/mock-webapp/api/news/top", { headers }))).items;
    expect(seeded.length).toBeGreaterThanOrEqual(8);
    expect(new Set(seeded.map((s: any) => s.section)).size).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < 15; i++) await h.req("POST", "/v1/builder/demo/news", { body: {} });
    const items = (await json(await h.req("GET", "/mock-webapp/api/news/top", { headers }))).items;
    expect(items).toHaveLength(20);
    const times = items.map((s: any) => Date.parse(s.publishedAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});
