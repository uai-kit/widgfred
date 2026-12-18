import { describe, expect, it } from "vitest";
import {
  canMove, duplicateNode, getAt, insertChild, insertNear, moveNode, nodeSummary, parsePointer, removeNode, setAt, toPointer, walkNodes,
} from "../src/lib/tree.ts";

const def = () => ({
  name: "w",
  families: {
    systemSmall: {
      root: {
        type: "VStack",
        children: [
          { type: "Text", text: "a" },
          { type: "HStack", children: [{ type: "Icon", name: "star" }, { type: "Spacer" }] },
          { type: "Text", text: "c" },
        ],
      },
    },
  },
});
const ROOT = ["families", "systemSmall", "root"] as const;

describe("pointers", () => {
  it("round-trips pointers with numeric segments", () => {
    const p = parsePointer("/families/systemSmall/root/children/1");
    expect(p).toEqual(["families", "systemSmall", "root", "children", 1]);
    expect(toPointer(p)).toBe("/families/systemSmall/root/children/1");
  });
  it("escapes ~ and /", () => {
    expect(parsePointer("/a~1b/c~0d")).toEqual(["a/b", "c~d"]);
    expect(toPointer(["a/b", "c~d"])).toBe("/a~1b/c~0d");
  });
  it("empty pointer is the root", () => expect(parsePointer("")).toEqual([]));
});

describe("getAt / setAt", () => {
  it("reads nested values", () => expect(getAt(def(), [...ROOT, "children", 0, "text"])).toBe("a"));
  it("returns undefined for a missing path", () => expect(getAt(def(), ["nope", 1, "x"])).toBeUndefined());
  it("sets immutably", () => {
    const d = def();
    const next = setAt(d, [...ROOT, "children", 0, "text"], "z");
    expect(getAt(next, [...ROOT, "children", 0, "text"])).toBe("z");
    expect(getAt(d, [...ROOT, "children", 0, "text"])).toBe("a");
    expect(next.families.systemSmall.root.children[2]).toBe(d.families.systemSmall.root.children[2]);
  });
  it("removes a key when the value is undefined", () => {
    const next = setAt(def(), [...ROOT, "children", 0, "text"], undefined);
    expect(getAt(next, [...ROOT, "children", 0])).toEqual({ type: "Text" });
  });
  it("creates intermediate objects", () => {
    expect(getAt(setAt({}, ["a", "b"], 1), ["a", "b"])).toBe(1);
  });
});

describe("insert", () => {
  it("appends a child to a container and returns its path", () => {
    const r = insertChild(def(), ROOT, { type: "Divider" });
    expect(r.path).toEqual([...ROOT, "children", 3]);
    expect(getAt(r.root, r.path)).toEqual({ type: "Divider" });
  });
  it("inserts at an index", () => {
    const r = insertChild(def(), ROOT, { type: "Divider" }, 1);
    expect(getAt(r.root, [...ROOT, "children", 1])).toEqual({ type: "Divider" });
    expect(getAt(r.root, [...ROOT, "children", 2, "type"])).toBe("HStack");
  });
  it("insertNear goes inside a selected container", () => {
    const r = insertNear(def(), ROOT, { type: "Divider" })!;
    expect(r.path).toEqual([...ROOT, "children", 3]);
  });
  it("insertNear goes after a selected leaf", () => {
    const r = insertNear(def(), [...ROOT, "children", 0], { type: "Divider" })!;
    expect(r.path).toEqual([...ROOT, "children", 1]);
  });
  it("insertNear returns null for a leaf root", () => {
    expect(insertNear({ families: { systemSmall: { root: { type: "Text" } } } }, ROOT, { type: "Divider" })).toBeNull();
  });
});

describe("remove / move / duplicate", () => {
  it("removes a node and selects its neighbour", () => {
    const r = removeNode(def(), [...ROOT, "children", 1]);
    expect(getAt(r.root, [...ROOT, "children"])).toHaveLength(2);
    expect(r.path).toEqual([...ROOT, "children", 1]);
  });
  it("selects the parent after removing the only child", () => {
    const parent = [...ROOT, "children", 1];
    let r = removeNode(def(), [...parent, "children", 0]);
    r = removeNode(r.root, [...parent, "children", 0]);
    expect(r.path).toEqual(parent);
  });
  it("never removes the root", () => {
    const d = def();
    expect(removeNode(d, ROOT).root).toBe(d);
  });
  it("moves up and down", () => {
    const down = moveNode(def(), [...ROOT, "children", 0], 1);
    expect(down.path).toEqual([...ROOT, "children", 1]);
    expect(getAt(down.root, [...ROOT, "children", 0, "type"])).toBe("HStack");
    const up = moveNode(down.root, down.path, -1);
    expect(getAt(up.root, [...ROOT, "children", 0, "text"])).toBe("a");
  });
  it("does not move past the ends", () => {
    expect(canMove(def(), [...ROOT, "children", 0], -1)).toBe(false);
    expect(canMove(def(), [...ROOT, "children", 2], 1)).toBe(false);
    expect(canMove(def(), [...ROOT, "children", 1], 1)).toBe(true);
    const d = def();
    expect(moveNode(d, [...ROOT, "children", 0], -1).root).toBe(d);
  });
  it("duplicates deeply right after the original", () => {
    const r = duplicateNode(def(), [...ROOT, "children", 1]);
    expect(r.path).toEqual([...ROOT, "children", 2]);
    const a = getAt(r.root, [...ROOT, "children", 1]);
    const b = getAt(r.root, [...ROOT, "children", 2]);
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
    expect(getAt(r.root, [...ROOT, "children", 3, "text"])).toBe("c");
  });
});

describe("walk / summary", () => {
  it("lists every node path depth-first", () => {
    expect(walkNodes(def(), ROOT).map((p) => p.length)).toEqual([3, 5, 5, 7, 7, 5]);
  });
  it("summarises nodes", () => {
    expect(nodeSummary({ type: "Text", text: "Hello" })).toBe("Hello");
    expect(nodeSummary({ type: "Icon", name: "star" })).toBe("star");
    expect(nodeSummary({ type: "Text", date: "2026-01-01", dateStyle: "timer" })).toContain("timer");
    expect(nodeSummary({ type: "Text", text: "x".repeat(60) }).length).toBeLessThanOrEqual(28);
  });
});
