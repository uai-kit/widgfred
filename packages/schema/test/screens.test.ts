import { describe, expect, it } from "vitest";
import {
  AuthoredNodeSchema,
  openUrl,
  parseOpenUrl,
  ResolvedNode,
  ScreenSnapshotSchema,
  TEMPLATES,
  validateResolvedLayout,
  validateResolvedScreen,
  WidgetDefinitionSchema,
} from "../src/index.ts";

const article = { type: "Text", text: "Headline", open: { screen: "article", params: { id: "a1" } } };

describe("open (tap → full screen)", () => {
  it("is a common prop on resolved nodes", () => {
    expect(ResolvedNode.safeParse(article).success).toBe(true);
    expect(ResolvedNode.safeParse({ type: "Text", text: "x", open: { params: {} } }).success).toBe(false);
  });

  it("accepts bindings in params when authored", () => {
    const n = { type: "Text", text: "x", open: { screen: "article", params: { id: "{{ item.id }}" } } };
    expect(AuthoredNodeSchema.safeParse(n).success).toBe(true);
  });

  it("errors when it targets a screen the definition doesn't have", () => {
    const issues = validateResolvedLayout("systemMedium", { root: article }, []);
    expect(issues).toContainEqual(expect.objectContaining({ level: "error", message: expect.stringContaining("article") }));
    expect(validateResolvedLayout("systemMedium", { root: article }, ["article"]).filter((i) => i.level === "error")).toEqual([]);
  });

  it("warns in systemSmall when several different targets exist (iOS allows only a whole-widget tap)", () => {
    const root = { type: "VStack", children: [article, { ...article, open: { screen: "article", params: { id: "a2" } } }] };
    const issues = validateResolvedLayout("systemSmall", { root }, ["article"]);
    expect(issues).toContainEqual(expect.objectContaining({ level: "warning", message: expect.stringContaining("systemSmall") }));
  });

  it("round-trips through the deep link URL", () => {
    const url = openUrl("wd_1", { screen: "article", params: { id: "a 1/ü", n: 3 } });
    expect(url.startsWith("widgfred://open?")).toBe(true);
    expect(parseOpenUrl(url)).toEqual({ definitionId: "wd_1", screen: "article", params: { id: "a 1/ü", n: 3 } });
    expect(parseOpenUrl("widgfred://pair?code=X")).toBeUndefined();
  });

  it("rejects ids that are not plain identifiers (deep links can come from any page)", () => {
    expect(parseOpenUrl("widgfred://open?definition=..%2F..%2Fdevice&screen=article")).toBeUndefined();
    expect(parseOpenUrl("widgfred://open?definition=wd_1&screen=a%2Fb")).toBeUndefined();
    expect(parseOpenUrl("widgfred://open?definition=wd_3f2a-1&screen=article_2")).toBeDefined();
  });
});

describe("repeat (lists from data)", () => {
  const repeated = {
    type: "VStack",
    repeat: { items: "{{ news.items }}", as: "item", limit: 3 },
    children: [{ type: "Text", text: "{{ item.title }}" }],
  };

  it("is authored-only: the server expands it", () => {
    expect(AuthoredNodeSchema.safeParse(repeated).success).toBe(true);
    expect(ResolvedNode.safeParse({ ...repeated, children: [{ type: "Text", text: "a" }] }).success).toBe(false);
  });
});

describe("screens", () => {
  const screenLayout = {
    title: "Article",
    root: { type: "ScrollView", children: [{ type: "Text", text: "Body" }] },
  };

  it("validates a resolved screen", () => {
    expect(validateResolvedScreen("article", screenLayout, ["article"]).filter((i) => i.level === "error")).toEqual([]);
  });

  it("rejects ScrollView inside a widget family (widgets can't scroll)", () => {
    const issues = validateResolvedLayout("systemLarge", { root: screenLayout.root }, []);
    expect(issues).toContainEqual(expect.objectContaining({ level: "error", message: expect.stringContaining("ScrollView") }));
  });

  it("parses a screen snapshot", () => {
    const snap = {
      schemaVersion: 1, definitionId: "wd_1", version: 2, screen: "article", params: { id: "a1" },
      title: "Article", generatedAt: "2026-12-18T09:00:00.000Z", hash: "h", root: screenLayout.root,
    };
    const r = ScreenSnapshotSchema.safeParse(snap);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it("rejects invalid screen ids in a definition", () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_news_reader")!;
    expect(WidgetDefinitionSchema.safeParse({ ...def, screens: { "bad id": screenLayout } }).success).toBe(false);
  });

  it("caps screen ids at 64 characters, the limit deep links accept", () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_news_reader")!;
    expect(WidgetDefinitionSchema.safeParse({ ...def, screens: { ...def.screens, ["s".repeat(65)]: screenLayout } }).success).toBe(false);
    expect(ResolvedNode.safeParse({ type: "Text", text: "x", open: { screen: "s".repeat(65) } }).success).toBe(false);
  });
});

describe("news reader template", () => {
  it("exists, is valid, and has an article screen opened from its widgets", () => {
    const def = TEMPLATES.find((t) => t.id === "tpl_news_reader");
    expect(def).toBeDefined();
    const r = WidgetDefinitionSchema.safeParse(def);
    expect(r.success ? [] : r.error.issues).toEqual([]);
    expect(Object.keys(def!.screens ?? {})).toContain("article");
    expect(JSON.stringify(def!.families)).toContain('"screen":"article"');
  });
});
