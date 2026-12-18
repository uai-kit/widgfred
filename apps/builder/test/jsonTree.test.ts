// JsonTree keyboard model: the pure visible-row list and focus movement, plus an ARIA structure render test.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JsonTree } from "../src/editor/JsonTree.tsx";
import { initialOpen, navigate, visibleRows } from "../src/lib/jsonTreeNav.ts";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const value = { city: "Madrid", current: { temp: 21.5, wind: 3 }, tags: ["a", "b"], empty: {} };
const paths = (rows: { path: string }[]) => rows.map((r) => r.path);

describe("visibleRows", () => {
  it("lists the root alone when nothing is open", () => {
    expect(paths(visibleRows(value, "w", new Set()))).toEqual(["w"]);
  });
  it("lists children of open containers, depth first, with depth and parent", () => {
    const rows = visibleRows(value, "w", new Set(["w", "w.current"]));
    expect(paths(rows)).toEqual(["w", "w.city", "w.current", "w.current.temp", "w.current.wind", "w.tags", "w.empty"]);
    expect(rows.find((r) => r.path === "w.current.temp")).toMatchObject({ depth: 2, parent: "w.current", container: false });
    expect(rows[0]).toMatchObject({ depth: 0, parent: undefined, container: true, expandable: true, open: true });
    expect(rows.find((r) => r.path === "w.tags")).toMatchObject({ container: true, expandable: true, open: false });
  });
  it("initialOpen opens containers above openDepth", () => {
    expect([...initialOpen(value, "w", 2)].sort()).toEqual(["w", "w.current", "w.tags"]);
    expect([...initialOpen(value, "w", 1)]).toEqual(["w"]);
    expect([...initialOpen("x", "w", 2)]).toEqual([]);
  });
});

describe("navigate (roving focus)", () => {
  const open = new Set(["w", "w.current"]);
  const rows = visibleRows(value, "w", open);
  const go = (current: string, key: string, copyable = true) => navigate(rows, current, key, copyable);

  it("moves with Up/Down and stops at the ends", () => {
    expect(go("w.city", "ArrowDown")).toEqual({ focus: "w.current" });
    expect(go("w.current", "ArrowUp")).toEqual({ focus: "w.city" });
    expect(go("w", "ArrowUp")).toEqual({});
    expect(go("w.empty", "ArrowDown")).toEqual({});
  });
  it("Home and End jump to the first and last visible row", () => {
    expect(go("w.city", "Home")).toEqual({ focus: "w" });
    expect(go("w.city", "End")).toEqual({ focus: "w.empty" });
  });
  it("Right expands a closed group, then moves into it; does nothing on leaves or empty groups", () => {
    expect(go("w.tags", "ArrowRight")).toEqual({ setOpen: true });
    expect(go("w.current", "ArrowRight")).toEqual({ focus: "w.current.temp" });
    expect(go("w.city", "ArrowRight")).toEqual({});
  });
  it("Left collapses an open group, otherwise moves to the parent", () => {
    expect(go("w.current", "ArrowLeft")).toEqual({ setOpen: false });
    expect(go("w.current.temp", "ArrowLeft")).toEqual({ focus: "w.current" });
    expect(go("w.tags", "ArrowLeft")).toEqual({ focus: "w" });
    expect(go("w", "ArrowLeft")).toEqual({ setOpen: false });
  });
  it("an empty object is not expandable", () => {
    expect(rows.find((r) => r.path === "w.empty")).toMatchObject({ container: true, expandable: false, open: false });
    expect(go("w.empty", "ArrowRight")).toEqual({});
    expect(go("w.empty", "Enter", false)).toEqual({});
  });
  it("Enter/Space copy when copyable, toggle expandable rows when not", () => {
    expect(go("w.city", "Enter")).toEqual({ copy: true });
    expect(go("w.city", " ")).toEqual({ copy: true });
    expect(go("w.current", "Enter", false)).toEqual({ setOpen: false });
    expect(go("w.tags", " ", false)).toEqual({ setOpen: true });
    expect(go("w.city", "Enter", false)).toEqual({});
  });
  it("ignores other keys and unknown rows", () => {
    expect(go("w.city", "a")).toEqual({});
    expect(go("missing", "ArrowDown")).toEqual({});
  });
});

describe("JsonTree ARIA structure", () => {
  const tabindexes = (out: string) => (out.match(/<div[^>]*role="treeitem"[^>]*>/g) ?? []).map((r) => /tabindex="(-?\d)"/.exec(r)?.[1]);

  it.each([true, false])("has exactly one tab stop and role=group around children (copyable=%s)", (copyable) => {
    const out = html(createElement(JsonTree, { value: { ...value, deep: { x: { y: 1 } } }, rootPath: "w", openDepth: 2, copyable }));
    const stops = tabindexes(out);
    expect(stops.length).toBeGreaterThan(5);
    expect(stops.filter((t) => t === "0")).toHaveLength(1);
    expect(stops.filter((t) => t === "-1")).toHaveLength(stops.length - 1);
    expect(out).toContain('role="tree"');
    expect(out.match(/role="group"/g)?.length).toBe(4); // root, current, tags, deep (x is closed; the empty object can't expand)
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain('aria-expanded="false"');
  });
  it("only expandable rows have aria-expanded; leaves don't", () => {
    const out = html(createElement(JsonTree, { value: { a: 1 }, rootPath: "x", openDepth: 2 }));
    const items = out.match(/<div[^>]*role="treeitem"[^>]*>/g) ?? [];
    expect(items).toHaveLength(2);
    expect(items.filter((i) => i.includes("aria-expanded"))).toHaveLength(1);
  });
  it("a read-only tree still has treeitems and no copy hints", () => {
    const out = html(createElement(JsonTree, { value: { a: 1 }, rootPath: "x", copyable: false }));
    expect(out).toContain('role="treeitem"');
    expect(out).not.toContain("Copy {{");
    expect(out).not.toContain("Click a row");
  });
});
