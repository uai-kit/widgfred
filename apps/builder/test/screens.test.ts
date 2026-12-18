import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ICONS, ScreenSnapshotSchema, TEMPLATES, WidgetDefinitionSchema, type ScreenSnapshot, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { checkDefinitionShape, nearestNodePath, screenOfPath, screenRootPath } from "../src/lib/definition.ts";
import {
  addParam, addScreen, checkScreenId, deleteScreen, firstOpenParams, getOpen, openersOf, paramEntries, removeParam, renameParam,
  renameScreen, screenIds, setParam, suggestScreenId, withOpenScreen,
} from "../src/lib/screens.ts";
import { evalPath, flattenScope, repeatScope, scopeForNode } from "../src/lib/scope.ts";
import { duplicateNode, getAt, insertNear, moveNode, parsePointer, removeNode, setAt, toPointer, walkNodes } from "../src/lib/tree.ts";
import { paletteFor, PALETTE, defaultNode, fieldsFor } from "../src/editor/nodeSpec.ts";
import { ICON_COMPONENTS, ScreenPreview, WidgetPreview } from "../src/preview/index.ts";
import { OnTapEditor, RepeatEditor, repeatHint } from "../src/editor/ActionEditors.tsx";
import { PropertyPanel } from "../src/editor/PropertyPanel.tsx";
import { ScreenTabs, deleteMessage } from "../src/editor/ScreenTabs.tsx";
import { LayerTree } from "../src/editor/LayerTree.tsx";
import { PreviewPane, SMALL_WIDGET_NOTE } from "../src/editor/PreviewPane.tsx";
import { AuthoredNodeSchema } from "@widgfred/schema";

const news = (): WidgetDefinition => structuredClone(TEMPLATES.find((t) => t.id === "tpl_news_reader")!);
const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const kids = (root: unknown, path: readonly (string | number)[]) => getAt(root, path) as unknown[];
const ARTICLE = ["screens", "article", "root"] as const;

describe("news template", () => {
  it("is first and valid", () => {
    expect(TEMPLATES[0]!.id).toBe("tpl_news_reader");
    expect(WidgetDefinitionSchema.safeParse(news()).success).toBe(true);
    expect(checkDefinitionShape(news(), "tpl_news_reader")).toBeNull();
  });
  it("checks the shape of screens", () => {
    expect(checkDefinitionShape({ ...news(), screens: [] })).toMatch(/screens/);
    expect(checkDefinitionShape({ ...news(), screens: { a: {} } })).toMatch(/screens\.a\.root/);
  });
});

describe("tree ops on screens", () => {
  it("addresses nodes by /screens/<id>/root/... pointers", () => {
    const d = news();
    const p = parsePointer("/screens/article/root/children/1");
    expect(p).toEqual([...ARTICLE, "children", 1]);
    expect(toPointer(p)).toBe("/screens/article/root/children/1");
    expect(getAt(d, p)).toMatchObject({ type: "Text", font: "title" });
    expect(screenOfPath(p)).toBe("article");
    expect(screenOfPath(["families", "systemSmall", "root"])).toBeUndefined();
    expect(screenRootPath("article")).toEqual(ARTICLE);
    expect(nearestNodePath(d, "/screens/article/root/children/1/text")).toEqual(p);
  });
  it("inserts into a ScrollView and after a leaf", () => {
    const d = news();
    const inside = insertNear(d, ARTICLE, { type: "Text", text: "new" })!;
    expect(inside.path).toEqual([...ARTICLE, "children", kids(d, [...ARTICLE, "children"]).length]);
    const after = insertNear(d, [...ARTICLE, "children", 0], { type: "Divider" })!;
    expect(after.path).toEqual([...ARTICLE, "children", 1]);
    expect(getAt(after.root, after.path)).toEqual({ type: "Divider" });
  });
  it("removes, moves and duplicates inside a screen without touching families", () => {
    const d = news();
    const family = JSON.stringify(d.families);
    const removed = removeNode(d, [...ARTICLE, "children", 0]);
    expect(kids(removed.root, [...ARTICLE, "children"])).toHaveLength(kids(d, [...ARTICLE, "children"]).length - 1);
    const moved = moveNode(d, [...ARTICLE, "children", 0], 1);
    expect(moved.path).toEqual([...ARTICLE, "children", 1]);
    const dup = duplicateNode(d, [...ARTICLE, "children", 1]);
    expect(getAt(dup.root, dup.path)).toEqual(getAt(d, [...ARTICLE, "children", 1]));
    expect(JSON.stringify(dup.root.families)).toBe(family);
    expect(walkNodes(d, ARTICLE).length).toBeGreaterThan(10);
  });
  it("sets a prop of a screen node and the screen title", () => {
    const d = setAt(news(), [...ARTICLE, "spacing"], 20);
    expect(getAt(d, [...ARTICLE, "spacing"])).toBe(20);
    expect(getAt(setAt(d, ["screens", "article", "title"], undefined), ["screens", "article"])).not.toHaveProperty("title");
  });
});

describe("screen management", () => {
  it("validates ids", () => {
    const d = news();
    expect(checkScreenId(d, "reader")).toBeNull();
    expect(checkScreenId(d, "")).toMatch(/name/);
    expect(checkScreenId(d, "my screen")).toMatch(/letters/);
    expect(checkScreenId(d, "1st")).toMatch(/letters/);
    expect(checkScreenId(d, "article")).toMatch(/already/);
    expect(checkScreenId(d, "article", "article")).toBeNull();
  });
  it("suggests a free id", () => {
    expect(suggestScreenId(news())).toBe("screen");
    expect(suggestScreenId(news(), "article")).toBe("article2");
  });
  it("adds a screen whose root is a padded ScrollView with a Text", () => {
    const d = addScreen(news(), "settings");
    expect(screenIds(d)).toEqual(["article", "settings"]);
    const root = d.screens!.settings!.root;
    expect(root).toMatchObject({ type: "ScrollView", padding: 20 });
    expect(root.children![0]).toMatchObject({ type: "Text" });
    expect(AuthoredNodeSchema.safeParse(root).success).toBe(true);
    expect(WidgetDefinitionSchema.safeParse(d).success).toBe(true);
  });
  it("refuses duplicate or invalid ids", () => {
    const d = news();
    expect(addScreen(d, "article")).toBe(d);
    expect(addScreen(d, "no good")).toBe(d);
  });
  it("finds the nodes that open a screen, in widgets and screens", () => {
    const paths = openersOf(news(), "article").map(toPointer);
    expect(paths).toContain("/families/systemSmall/root");
    expect(paths).toContain("/families/systemMedium/root/children/1/children/0");
    expect(paths.some((p) => p.startsWith("/screens/article/"))).toBe(true);
    expect(openersOf(news(), "nope")).toEqual([]);
    expect(deleteMessage(news(), "article")).toMatch(/layers open this screen/);
    expect(deleteMessage(addScreen(news(), "other"), "other")).toBe("This can’t be undone.");
  });
  it("renames a screen, keeping its position and updating every open", () => {
    const d = addScreen(news(), "zzz");
    const r = renameScreen(d, "article", "story");
    expect(screenIds(r)).toEqual(["story", "zzz"]);
    expect(openersOf(r, "article")).toEqual([]);
    expect(openersOf(r, "story").length).toBe(openersOf(d, "article").length);
    expect(getAt(r, ["families", "systemSmall", "root", "open"])).toMatchObject({ screen: "story" });
    expect(getAt(d, ["families", "systemSmall", "root", "open"])).toMatchObject({ screen: "article" }); // input untouched
    expect(renameScreen(d, "article", "zzz")).toBe(d);
    expect(renameScreen(d, "article", "bad name")).toBe(d);
  });
  it("deletes a screen and drops an empty screens map", () => {
    const d = addScreen(news(), "x");
    expect(screenIds(deleteScreen(d, "x"))).toEqual(["article"]);
    expect(deleteScreen(news(), "article").screens).toBeUndefined();
    const same = news();
    expect(deleteScreen(same, "nope")).toBe(same);
  });
});

describe("open / params editing", () => {
  it("reads an open action", () => {
    expect(getOpen({ type: "Text" })).toBeUndefined();
    expect(getOpen({ open: { screen: "a", params: { id: 1 } } })).toEqual({ screen: "a", params: { id: 1 } });
    expect(getOpen({ open: { params: {} } })).toBeUndefined();
  });
  it("switches the target screen and keeps the params", () => {
    expect(withOpenScreen(undefined, "a")).toEqual({ screen: "a" });
    expect(withOpenScreen({ screen: "a", params: { id: "{{ item.id }}" } }, "b")).toEqual({ screen: "b", params: { id: "{{ item.id }}" } });
  });
  it("adds, sets, renames and removes params without mutating", () => {
    const a = { screen: "a" };
    const b = addParam(a);
    expect(b).toEqual({ screen: "a", params: { param: "" } });
    expect(a).toEqual({ screen: "a" });
    const c = setParam(addParam(b), "param", 3);
    expect(paramEntries(c)).toEqual([["param", 3], ["param2", ""]]);
    const d = renameParam(c, "param", "id");
    expect(paramEntries(d).map(([k]) => k)).toEqual(["id", "param2"]); // order kept
    expect(renameParam(d, "id", "param2")).toBe(d); // taken
    expect(renameParam(d, "id", "  ")).toBe(d); // empty
    expect(removeParam(removeParam(d, "id"), "param2")).toEqual({ screen: "a" }); // no empty params object
  });
  it("finds the params of the first open that targets a screen", () => {
    expect(firstOpenParams(news(), "article")).toEqual({ id: "{{ news.items[0].id }}" });
    expect(firstOpenParams(news(), "none")).toBeUndefined();
  });
});

describe("repeat scope", () => {
  const scope = {
    news: {
      source: "Daily",
      items: [{ id: "n1", title: "A", author: { name: "Ana" }, tags: ["x"] }, { id: "n2", title: "B" }],
      none: [],
    },
  };
  it("evaluates simple path expressions", () => {
    expect(evalPath(scope, "{{ news.source }}")).toBe("Daily");
    expect(evalPath(scope, "{{ news.items }}")).toBe(scope.news.items);
    expect(evalPath(scope, "news.items[1].title")).toBe("B");
    expect(evalPath(scope, "{{ news.items[id != $$.params.id] }}")).toBe(scope.news.items); // a filter keeps the list
    expect(evalPath(scope, "news.items.title")).toBe("A"); // field on a list reads the first element
    expect(evalPath(scope, "$count(news.items)")).toBeUndefined();
    expect(evalPath(scope, "news.nope.deep")).toBeUndefined();
  });
  it("derives item fields from the first array element", () => {
    const d = news();
    const inside = ["families", "systemMedium", "root", "children", 1, "children", 0, "children", 0] as const;
    const fields = repeatScope(d, inside, scope);
    const paths = fields.map((f) => f.path);
    expect(paths).toContain("item.id");
    expect(paths).toContain("item.title");
    expect(paths).toContain("item.author.name");
    expect(paths).toContain("item.tags");
    expect(paths).toContain("index");
    expect(fields.find((f) => f.path === "item.title")).toMatchObject({ type: "string", sample: "A" });
    expect(fields.find((f) => f.path === "item.tags")?.type).toBe("array");
  });
  it("has no item paths outside a repeat or on the repeating node itself", () => {
    const d = news();
    expect(repeatScope(d, ["families", "systemSmall", "root", "children", 0], scope)).toEqual([]);
    expect(repeatScope(d, ["families", "systemMedium", "root", "children", 1], scope)).toEqual([]); // its own repeat is for its children
  });
  it("honours `as`, filters, nested repeats and shadowing", () => {
    const def = {
      families: { systemLarge: { root: { type: "VStack",
        repeat: { items: "{{ news.items }}", as: "story" },
        children: [{ type: "HStack", repeat: { items: "{{ story.tags }}", as: "tag" }, children: [{ type: "Text" }] }, { type: "Text" }],
      } } },
    };
    const root = ["families", "systemLarge", "root"] as const;
    expect(repeatScope(def, [...root, "children", 1], scope).map((f) => f.path)).toContain("story.title");
    expect(repeatScope(def, [...root, "children", 1], scope).map((f) => f.path)).not.toContain("item.title");
    const nested = repeatScope(def, [...root, "children", 0, "children", 0], scope).map((f) => f.path);
    expect(nested).toContain("story.id");
    expect(nested).toContain("tag"); // array of strings: the item itself is a value
    const shadow = { families: { systemLarge: { root: { type: "VStack", repeat: { items: "{{ news.items }}" },
      children: [{ type: "VStack", repeat: { items: "{{ item.tags }}" }, children: [{ type: "Text" }] }] } } } };
    const inner = repeatScope(shadow, [...root, "children", 0, "children", 0], scope).map((f) => f.path);
    expect(inner).toContain("item"); // the inner `item` is a tag (a string) and replaces the outer one
    expect(inner).not.toContain("item.title");
  });
  it("copes with an unknown list", () => {
    const def = { families: { systemSmall: { root: { type: "VStack", repeat: { items: "{{ nope }}" }, children: [{ type: "Text" }] } } } };
    expect(repeatScope(def, ["families", "systemSmall", "root", "children", 0], {}).map((f) => f.path)).toEqual(["index"]);
  });
  it("adds screen params to a screen's picker and puts repeat fields first", () => {
    const d = news();
    const base = flattenScope(scope);
    const inScreen = scopeForNode(d, [...ARTICLE, "children", 0], scope, base).map((f) => f.path);
    expect(inScreen).toContain("params.id");
    expect(inScreen).toContain("news.source");
    const more = ["screens", "article", "root", "children", 8, "children", 0] as const;
    const withItem = scopeForNode(d, more, scope, base).map((f) => f.path);
    expect(withItem[0]).toBe("index");
    expect(withItem).toContain("item.title");
    // the API's own `params` in the scope wins
    expect(scopeForNode(d, [...ARTICLE], { params: { id: "n1" } }, []).map((f) => f.path)).toEqual([]);
  });
});

describe("editor pieces", () => {
  it("offers ScrollView only for screens", () => {
    expect(PALETTE.some((p) => p.type === "ScrollView")).toBe(false);
    expect(paletteFor(false).some((p) => p.type === "ScrollView")).toBe(false);
    expect(paletteFor(true).some((p) => p.type === "ScrollView")).toBe(true);
    expect(AuthoredNodeSchema.safeParse(defaultNode("ScrollView")).success).toBe(true);
    expect(fieldsFor("ScrollView").content.map((f) => f.key)).toEqual(["align", "spacing"]);
    const d = news();
    const tree = (inScreen: boolean) => html(createElement(LayerTree, {
      definition: d, rootPath: inScreen ? ARTICLE : ["families", "systemSmall", "root"], selected: inScreen ? ARTICLE : ["families", "systemSmall", "root"],
      onSelect: () => {}, onAdd: () => {}, onDelete: () => {}, onMove: () => {}, onDuplicate: () => {}, inScreen,
    }));
    expect(tree(true)).toContain("ScrollView");
    expect(tree(true)).toContain("Text");
  });
  it("shows On tap and Repeat sections in the property panel", () => {
    const d = news();
    const node = getAt(d, ["families", "systemMedium", "root", "children", 1]) as Record<string, unknown>;
    const out = html(createElement(PropertyPanel, { node, path: [], scope: [], screens: ["article"], onSet: () => {} }));
    expect(out).toContain("On tap");
    expect(out).toContain("Repeats for each item in news.items"); // the summary at the top; it opens the same editor
    expect(out).toContain(repeatHint());
    const text = html(createElement(PropertyPanel, { node: { type: "Text", text: "x" }, path: [], scope: [], onSet: () => {} }));
    expect(text).toContain("On tap");
    expect(text).not.toContain("Repeat for each");
  });
  it("edits On tap: screen select, params with bind buttons", () => {
    const open = { screen: "article", params: { id: "{{ item.id }}" } };
    const out = html(createElement(OnTapEditor, { value: open, screens: ["article", "other"], scope: flattenScope({ x: 1 }), onChange: () => {} }));
    expect(out).toContain("Open a screen");
    expect(out).toContain('value="article"');
    expect(out).toContain("{{ item.id }}");
    expect(out).toContain("Add information");
    expect(out).toContain("bind");
    const none = html(createElement(OnTapEditor, { value: undefined, screens: [], scope: [], onChange: () => {} }));
    expect(none).toContain("Nothing");
    expect(none).not.toContain("Add information");
    const missing = html(createElement(OnTapEditor, { value: { screen: "gone" }, screens: ["a"], scope: [], onChange: () => {} }));
    expect(missing).toContain("gone (missing)");
  });
  it("edits Repeat: hint uses the item name", () => {
    const out = html(createElement(RepeatEditor, { value: { items: "{{ news.items }}", as: "story", limit: 3 }, scope: flattenScope({ news: { items: [{ a: 1 }] } }), onChange: () => {} }));
    expect(out).toContain("children are repeated for each item; use {{ story.… }}");
    expect(out).toContain("{{ news.items }}");
    expect(html(createElement(RepeatEditor, { value: undefined, scope: [], onChange: () => {} }))).not.toContain("are repeated");
  });
  it("renders the screens section", () => {
    const out = html(createElement(ScreenTabs, { def: news(), screen: "article", onSelect: () => {}, onAdd: () => {}, onRename: () => {}, onDelete: () => {} }));
    expect(out).toContain("Screens");
    expect(out).toContain("article");
    expect(out).toContain("Add screen");
    expect(out).toContain("Options for article");
  });
});

describe("screen preview", () => {
  const article = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "schema", "fixtures", "screens", "article.json"), "utf8")) as ScreenSnapshot;
  const render = (props: Record<string, unknown> = {}) =>
    html(createElement(ScreenPreview, { snapshot: article, deviceId: "iphone-6.1", appearance: "light", scale: 0.6, ...props }));

  it("fixture is a valid ScreenSnapshot", () => expect(ScreenSnapshotSchema.safeParse(article).success).toBe(true));
  it.each(["iphone-6.1", "iphone-6.7", "iphone-5.4"])("renders the article fixture on %s in light and dark without throwing", (deviceId) => {
    for (const appearance of ["light", "dark"] as const) {
      const out = render({ deviceId, appearance, debug: true, selectedPath: "/screens/article/root" });
      expect(out).toContain("/screens/article/root");
      expect(out).toContain("City approves new night bus network");
      expect(out).toContain('data-type="ScrollView"');
    }
  });
  it("sizes the frame like the device screen and shows the nav bar", () => {
    expect(render()).toContain("width:393px;height:852px");
    expect(render({ deviceId: "iphone-5.4" })).toContain("width:375px;height:812px");
    const out = render({ onClose: () => {}, onBack: () => {} });
    expect(out).toContain("City"); // resolved title
    expect(out).toContain('aria-label="Close"');
    expect(out).toContain('aria-label="Back"');
    expect(render()).not.toContain('aria-label="Back"');
  });
  it("marks nodes that open a screen so clicks can navigate", () => {
    const out = render({ interact: true, onOpen: () => {} });
    expect(out).toContain("wf-interact");
    expect(out).toContain("data-open=");
    expect(out).toContain("&quot;screen&quot;:&quot;article&quot;");
    expect(render({ onSelect: () => {} })).toContain("wf-selectable");
  });
  it("widget previews support interact mode", () => {
    const widget = { schemaVersion: 1, definitionId: "x", version: 1, family: "systemMedium", generatedAt: "", hash: "", nextRefresh: "",
      root: { type: "Text", text: "tap me", open: { screen: "article", params: { id: "n1" } } } } as never;
    const out = html(createElement(WidgetPreview, { snapshot: widget, deviceId: "iphone-6.1", appearance: "light", interact: true, onOpen: () => {} }));
    expect(out).toContain("wf-interact");
    expect(out).toContain("data-open=");
    expect(out).not.toContain("wf-selectable");
  });
  it("every icon in icons.json resolves, including newspaper and chevron-right", () => {
    for (const { name } of ICONS) expect(ICON_COMPONENTS[name], name).toBeDefined();
    expect(ICONS.map((i) => i.name)).toEqual(expect.arrayContaining(["newspaper", "chevron-right"]));
  });
  it("the preview pane shows the screen frame, the small-widget note and the mode toggle", () => {
    const d = news();
    const base = {
      def: d, family: "systemSmall" as const, onPrefs: () => {}, issues: [], loading: false, selectedPointer: "/screens/article/root",
      onSelectFamily: () => {}, onAddFamily: () => {}, onRemoveFamily: () => {}, onSelectPath: () => {}, onSelectIssue: () => {}, onReload: () => {},
    };
    const prefs = { deviceId: "iphone-6.1", appearance: "light" as const, data: "sample" as const, zoom: 1 as const, view: "selected" as const, debug: false, mode: "interact" as const };
    const onScreen = html(createElement(PreviewPane, { ...base, prefs, screen: "article", screens: { article } }));
    expect(onScreen).toContain("wf-screen");
    expect(onScreen).toContain("Interact");
    expect(onScreen).toContain("Screen · article");
    const missing = html(createElement(PreviewPane, { ...base, prefs, screen: "article", screens: {} }));
    expect(missing).toContain("No preview for this screen yet");
    const snap = { schemaVersion: 1, definitionId: "x", version: 1, family: "systemSmall", generatedAt: "", hash: "", nextRefresh: "", root: { type: "Text", text: "hi" } } as never;
    const onWidget = html(createElement(PreviewPane, { ...base, prefs: { ...prefs, mode: "select" }, snapshots: { systemSmall: snap } }));
    expect(onWidget).toContain(SMALL_WIDGET_NOTE);
    expect(onWidget).not.toContain("wf-screen");
    const noScreens = html(createElement(PreviewPane, { ...base, def: { ...d, screens: undefined }, prefs, snapshots: { systemSmall: snap } }));
    expect(noScreens).not.toContain(SMALL_WIDGET_NOTE);
  });
});
