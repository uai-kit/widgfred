// "Show a list of API results": the pure pieces (what to offer, what to suggest, the node to insert) and the end-to-end
// proof that the inserted node resolves in the API preview with no issues.
import { AuthoredNodeSchema, TEMPLATES, type AuthoredNode, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { buildListNode, checkListInput, listAnchor, listChoices, listContext, nonTextFields, repeatSummary, sampleItems, suggestRowFields, uniqueItemName } from "../src/lib/listNode.ts";
import { flattenScope } from "../src/lib/scope.ts";
import { getAt, insertNear, insertionPoint, nodeSummary } from "../src/lib/tree.ts";
import { makeHarness } from "../../api/test/helpers.ts";

const valid = (n: unknown) => AuthoredNodeSchema.safeParse(n);

describe("suggestRowFields", () => {
  it("picks title, detail and value by name", () => {
    expect(suggestRowFields({ id: 7, headline: "H", summary: "S", price: 3 })).toEqual({ title: "headline", detail: "summary", value: "price" });
    expect(suggestRowFields({ id: "a1", title: "T", points: 10, comments: 3, author: "bob", host: "x.com", createdAt: "2026-12-16T18:53:47Z" }))
      .toEqual({ title: "title", detail: "author", value: "points" });
  });
  it("uses the first string for the title and another string for the detail when no name fits", () => {
    expect(suggestRowFields({ foo: "a", bar: "b", n: 1 })).toEqual({ title: "foo", detail: "bar", value: "n" });
  });
  it("offers a date-like field as the detail", () => {
    expect(suggestRowFields({ title: "T", publishedAt: "2026-01-02T10:00:00Z", score: 4 })).toEqual({ title: "title", detail: "publishedAt", value: "score" });
  });
  it("never suggests an id as the value or the title", () => {
    expect(suggestRowFields({ id: 5, name: "N", count: 2 }).value).toBe("count");
    expect(suggestRowFields({ id: 1, name: "N" }).value).toBeUndefined();
    expect(suggestRowFields({ id: "abc", url: "https://x.com", note: "N" }).title).toBe("note");
  });
  it("reaches into nested objects but not into lists", () => {
    expect(suggestRowFields({ user: { name: "Ann" }, tags: ["x"], temp: 3 })).toEqual({ title: "user.name", value: "temp" });
  });
  it("gives nothing for a plain value", () => {
    expect(suggestRowFields("x")).toEqual({});
    expect(suggestRowFields(undefined)).toEqual({});
  });
});

describe("listChoices", () => {
  const fields = flattenScope({
    result: { data: { items: [{ title: "a", tags: ["x"] }, { title: "b" }], tags: ["x", "y"] } },
    hn: { items: [] },
    name: "x",
  });
  it("lists every list in scope with its path and sample, but not lists inside a first item's `[0]`", () => {
    expect(listChoices(fields)).toEqual([
      { path: "result.data.items", sample: "2 items" },
      { path: "result.data.tags", sample: "2 items" },
      { path: "hn.items", sample: "0 items" },
    ]);
  });
  it("includes the lists of an outer repeat's item", () => {
    expect(listChoices([{ path: "item.tags", type: "array", sample: "3 items" }, { path: "item.title", type: "string", sample: "x" }])).toEqual([{ path: "item.tags", sample: "3 items" }]);
  });
  it("is empty without lists", () => {
    expect(listChoices(flattenScope({ a: 1, b: { c: "x" } }))).toEqual([]);
  });
});

describe("uniqueItemName", () => {
  it("avoids names that are taken", () => {
    expect(uniqueItemName([])).toBe("item");
    expect(uniqueItemName(["item"])).toBe("item2");
    expect(uniqueItemName(["item", "item2"])).toBe("item3");
    expect(uniqueItemName(["story"])).toBe("item");
  });
});

describe("buildListNode", () => {
  const widget = (extra: Partial<Parameters<typeof buildListNode>[0]> = {}) =>
    buildListNode({ items: "result.data.items", as: "item", limit: 5, title: "title", detail: "author", value: "score", inScreen: false, ...extra }) as any;

  it("is a column with the repeat, holding one row: [title over detail] · space · value", () => {
    const n = widget();
    expect(n).toMatchObject({ type: "VStack", align: "leading", spacing: 6, repeat: { items: "{{ result.data.items }}", as: "item", limit: 5 } });
    expect(n.children).toHaveLength(1);
    const row = n.children[0];
    expect(row).toMatchObject({ type: "HStack", spacing: 8 });
    expect(row.children.map((c: any) => c.type)).toEqual(["VStack", "Spacer", "Text"]);
    const [text, spacer, value] = row.children;
    expect(text).toMatchObject({ type: "VStack", spacing: 1, align: "leading" });
    expect(text.children).toHaveLength(2);
    expect(text.children[0]).toMatchObject({ type: "Text", text: "{{ item.title }}", lineLimit: 1 });
    expect(text.children[1]).toMatchObject({ type: "Text", text: "{{ item.author }}", font: "caption", lineLimit: 1 });
    expect(spacer.type).toBe("Spacer");
    expect(value).toMatchObject({ type: "Text", text: "{{ item.score }}", weight: "semibold", monospacedDigit: true, lineLimit: 1 });
  });
  it("uses light/dark colour pairs for secondary text, never the low-contrast `secondary` name", () => {
    const detail = widget().children[0].children[0].children[1];
    expect(detail.color).toEqual({ light: "#6C6C70", dark: "#AEAEB2" });
    expect(JSON.stringify(widget())).not.toContain('"secondary"');
  });
  it("accepts the list with or without braces, and a custom name", () => {
    expect(widget({ items: "{{ hn.items }}" }).repeat.items).toBe("{{ hn.items }}");
    const n = widget({ as: "story", title: "name" });
    expect(n.repeat.as).toBe("story");
    expect(n.children[0].children[0].children[0].text).toBe("{{ story.name }}");
  });
  it("turns numbers and yes/no values into text, since a Text only shows text", () => {
    const n = widget({ nonText: ["score"] });
    expect(n.children[0].children[2].text).toBe("{{ $string(item.score) }}");
    expect(n.children[0].children[0].children[0].text).toBe("{{ item.title }}");
    expect(nonTextFields({ id: 1, title: "t", ok: true, user: { age: 3, name: "n" }, tags: [1] })).toEqual(["id", "ok", "user.age"]);
  });
  it("leaves out the limit for All", () => {
    expect(widget({ limit: null }).repeat).toEqual({ items: "{{ result.data.items }}", as: "item" });
  });
  it("skips what is set to None", () => {
    const onlyTitle = widget({ detail: undefined, value: undefined }).children[0];
    expect(onlyTitle.children.map((c: any) => c.type)).toEqual(["VStack"]);
    expect(onlyTitle.children[0].children).toHaveLength(1);
    const onlyValue = widget({ title: undefined, detail: undefined }).children[0];
    expect(onlyValue.children.map((c: any) => c.type)).toEqual(["Spacer", "Text"]);
  });
  it("shows the item itself when there is nothing to pick (a list of plain values)", () => {
    const n = widget({ title: undefined, detail: undefined, value: undefined });
    expect(n.children[0].children[0].children[0].text).toBe("{{ item }}");
  });
  it("suits a scrolling page in screens: roomier rows, a line between them", () => {
    const n = widget({ inScreen: true, limit: null });
    expect(n.children.map((c: any) => c.type)).toEqual(["HStack", "Divider"]);
    expect(n.children[0].padding).toBeDefined();
    expect(n.children[0].children[0].children[0].font).toBe("headline");
    expect(widget().children[0].children[0].children[0].font).toBe("subheadline");
  });
  it.each([
    ["widget, all fields", {}],
    ["widget, title only", { detail: undefined, value: undefined }],
    ["widget, value only", { title: undefined, detail: undefined }],
    ["widget, plain values", { title: undefined, detail: undefined, value: undefined }],
    ["screen, all fields", { inScreen: true, limit: null }],
    ["nested field names", { title: "user.name", detail: "`full name`" }],
  ])("validates against the authored-node schema (%s)", (_n, extra) => {
    const r = valid(widget(extra as any));
    expect(r.error?.issues ?? []).toEqual([]);
    expect(r.success).toBe(true);
  });
});

describe("checkListInput", () => {
  const ok = { items: "a.b", name: "item", limitMode: "first" as const, limitText: "5", hasFields: true, title: "t", detail: "", value: "" };
  it("accepts a complete form", () => expect(checkListInput(ok)).toBeNull());
  it("needs a list", () => expect(checkListInput({ ...ok, items: "  " })).toBe("Pick a list first."));
  it("needs a usable name", () => {
    expect(checkListInput({ ...ok, name: "" })).toMatch(/name/);
    expect(checkListInput({ ...ok, name: "1st" })).toMatch(/name/);
  });
  it("needs a whole number from 1 to 50 when not All", () => {
    for (const t of ["0", "51", "2.5", "", "x"]) expect(checkListInput({ ...ok, limitText: t })).toMatch(/1 and 50/);
    expect(checkListInput({ ...ok, limitText: "50" })).toBeNull();
    expect(checkListInput({ ...ok, limitMode: "all", limitText: "" })).toBeNull();
  });
  it("needs something to show when the items have fields", () => {
    expect(checkListInput({ ...ok, title: "" })).toMatch(/at least one/);
    expect(checkListInput({ ...ok, title: "", hasFields: false })).toBeNull();
  });
});

describe("repeatSummary and the layer label", () => {
  it("says what repeats, plainly", () => {
    expect(repeatSummary({ items: "{{ result.data.items }}", limit: 5 })).toBe("Repeats for each item in result.data.items (max 5)");
    expect(repeatSummary({ items: "{{ news.items }}" })).toBe("Repeats for each item in news.items");
    expect(repeatSummary({ items: "" })).toBe("Repeats for each item in a list (not chosen yet)");
  });
  it("labels a repeating container in the layer tree", () => {
    expect(nodeSummary({ type: "VStack", repeat: { items: "{{ result.data.items }}", limit: 5 }, children: [] })).toBe("List · result.data.items");
    expect(nodeSummary({ type: "VStack", children: [] })).toBe("");
  });
});

// ----------------------------------------------------------------------------------- where it goes
const ROOT = ["families", "systemSmall", "root"] as const;
const defOf = (root: unknown) => ({ families: { systemSmall: { root } } });

describe("where the list goes", () => {
  const def = defOf({ type: "VStack", children: [{ type: "Text", text: "a" }, { type: "HStack", children: [{ type: "Text", text: "b" }] }] });
  it("insertionPoint matches insertNear", () => {
    expect(insertionPoint(def, ROOT)).toEqual({ parent: ROOT, index: undefined });
    expect(insertionPoint(def, [...ROOT, "children", 0])).toEqual({ parent: ROOT, index: 1 });
    expect(insertionPoint(defOf({ type: "Text" }), ROOT)).toBeNull();
    expect(insertNear(def, [...ROOT, "children", 0], { type: "Divider" })!.path).toEqual([...ROOT, "children", 1]);
  });
  it("adding into a container lands before its trailing Spacers, so it stays visible", () => {
    const padded = defOf({ type: "VStack", children: [{ type: "Text", text: "a" }, { type: "Spacer" }, { type: "Spacer" }] });
    expect(insertionPoint(padded, ROOT)).toEqual({ parent: ROOT, index: 1 });
    expect(insertNear(padded, ROOT, { type: "Divider" })!.path).toEqual([...ROOT, "children", 1]);
    const onlySpacer = defOf({ type: "VStack", children: [{ type: "Spacer" }] });
    expect(insertionPoint(onlySpacer, ROOT)).toEqual({ parent: ROOT, index: 0 });
    // A Spacer in the middle is kept where it is: only trailing ones count.
    const middle = defOf({ type: "VStack", children: [{ type: "Text", text: "a" }, { type: "Spacer" }, { type: "Text", text: "b" }] });
    expect(insertionPoint(middle, ROOT)).toEqual({ parent: ROOT, index: undefined });
  });
  it("listAnchor: the selected container, else the root when it is a container, else nowhere", () => {
    expect(listAnchor(def, [...ROOT, "children", 1], ROOT)).toEqual([...ROOT, "children", 1]);
    expect(listAnchor(def, [...ROOT, "children", 0], ROOT)).toEqual(ROOT);
    expect(listAnchor(defOf({ type: "Text" }), ROOT, ROOT)).toBeNull();
    expect(listAnchor(defOf({ type: "Spacer" }), ROOT, ROOT)).toBeNull();
  });
});

describe("listContext", () => {
  const scope = { news: { items: [{ title: "A", tags: ["x", "y"] }, { title: "B", tags: [] }] }, hn: { items: [{ title: "H" }] } };
  const base = flattenScope(scope);
  const def = {
    families: { systemSmall: { root: { type: "VStack", children: [{ type: "VStack", repeat: { items: "{{ news.items }}" }, children: [{ type: "Text", text: "x" }] }] } } },
    dataSources: [{ id: "news" }, { id: "hn" }],
  };
  it("outside a repeat: the lists of the data, name `item`", () => {
    const c = listContext(def, ROOT, scope, base);
    expect(c.choices.map((x) => x.path)).toEqual(["news.items", "hn.items"]);
    expect(c.takenNames).toEqual(expect.arrayContaining(["news", "hn"]));
    expect(uniqueItemName(c.takenNames)).toBe("item");
    expect(c.inScreen).toBe(false);
  });
  it("inside an outer repeat: also that item's lists, and the name `item2`", () => {
    const c = listContext(def, [...ROOT, "children", 0], scope, base);
    expect(c.choices.map((x) => x.path)).toEqual(["item.tags", "news.items", "hn.items"]);
    expect(c.takenNames).toContain("item");
    expect(uniqueItemName(c.takenNames)).toBe("item2");
    expect(sampleItems(c.context, "item.tags", 3)).toEqual(["x", "y"]);
  });
  it("knows when it is inside a screen", () => {
    const d = { screens: { s: { root: { type: "ScrollView", children: [] } } } };
    expect(listContext(d, ["screens", "s", "root"], scope, base).inScreen).toBe(true);
  });
});

describe("sampleItems", () => {
  const ctx = { r: { items: [{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }] }, one: { a: 1 } };
  it("takes the first few items of the list", () => {
    expect(sampleItems(ctx, "r.items", 3)).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    expect(sampleItems(ctx, "{{ r.items }}", 2)).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it("treats one object as one item, and a missing list as none", () => {
    expect(sampleItems(ctx, "one", 3)).toEqual([{ a: 1 }]);
    expect(sampleItems(ctx, "nope", 3)).toEqual([]);
  });
});

// ------------------------------------------------------------------- the API resolves what we insert
type Preview = { issues: { level: string; path: string; message: string }[]; snapshots: Record<string, any>; screens: Record<string, any>; scope: Record<string, any> };
const preview = async (def: unknown): Promise<Preview> => {
  const res = await makeHarness().req("POST", "/v1/builder/preview", { body: { definition: def, data: "sample" } });
  expect(res.status).toBe(200);
  return (await res.json()) as Preview;
};

describe("a built list resolves in the API preview with 0 issues", () => {
  it.each([
    ["tpl_hn_reader", "hn.items", "systemLarge", "Internet Friends"],
    ["tpl_weather", "weather.days", "systemMedium", "Today"],
  ])("%s: %s in %s", async (id, list, family, expected) => {
    const def = TEMPLATES.find((t) => t.id === id)! as WidgetDefinition;
    const before = await preview(def);
    const choice = listChoices(flattenScope(before.scope)).find((c) => c.path === list);
    expect(choice, `${list} is offered`).toBeDefined();
    const first = sampleItems(before.scope, list, 1)[0];
    const fields = suggestRowFields(first);
    expect(fields.title).toBeDefined();

    const node: AuthoredNode = buildListNode({ items: list, as: "item", limit: 4, ...fields, inScreen: false, nonText: nonTextFields(first) });
    const root = ["families", family, "root"];
    const r = insertNear(def, root, node)!;
    expect(r).not.toBeNull();
    const after = await preview(r.root);
    expect(after.issues).toEqual([]); // no contrast, budget or binding problems
    const snap = JSON.stringify(after.snapshots[family]);
    expect(snap).toContain(expected);
    // `limit: 4` took effect: the inserted rows are the first four items
    expect(getAt(r.root, r.path)).toMatchObject({ repeat: { limit: 4 } });
  }, 30_000);

  it("also in a screen, with every item and a line between rows", async () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_hn_reader")! as WidgetDefinition;
    const before = await preview(def);
    const first = sampleItems(before.scope, "hn.items", 1)[0];
    const node = buildListNode({ items: "hn.items", as: "item", limit: null, ...suggestRowFields(first), inScreen: true, nonText: nonTextFields(first) });
    const r = insertNear(def, ["screens", "story", "root"], node)!;
    const after = await preview(r.root);
    expect(after.issues).toEqual([]);
    expect(JSON.stringify(after.screens.story)).toContain("Internet Friends");
  }, 30_000);
});
