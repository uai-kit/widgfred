import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AUTO_OPEN_ROWS, defaultOpenDepth, JsonTree, rowsWhenTwoLevelsOpen } from "../src/editor/JsonTree.tsx";
import { appendIndex, appendKey, bindingOf, checkSample, SAMPLE_MAX_BYTES, uniqueName } from "../src/lib/httpSource.ts";
import { copyToClipboard } from "../src/ui/clipboard.ts";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");

describe("binding paths", () => {
  it("joins identifier keys with dots", () => expect(appendKey(appendKey("weather", "current"), "temperature_2m")).toBe("weather.current.temperature_2m"));
  it("quotes keys that are not identifiers with backticks", () => {
    expect(appendKey("weather", "temperature_2m max")).toBe("weather.`temperature_2m max`");
    expect(appendKey("weather", "2m")).toBe("weather.`2m`");
    expect(appendKey("a", "x-y")).toBe("a.`x-y`");
  });
  it("uses [i] for array items, also nested", () => {
    expect(appendKey(appendIndex("api", 0), "name")).toBe("api[0].name");
    expect(appendIndex(appendIndex(appendKey("api", "grid"), 1), 2)).toBe("api.grid[1][2]");
  });
  it("the root list path is the source id", () => {
    expect(bindingOf("news")).toBe("{{ news }}");
    expect(bindingOf(appendIndex("news", 3))).toBe("{{ news[3] }}");
    expect(bindingOf(appendKey("weather", "daily max"))).toBe("{{ weather.`daily max` }}");
  });
});

describe("sample size guard", () => {
  const sized = (bytes: number) => ({ s: "x".repeat(bytes - '{"s":""}'.length) });
  it("accepts exactly 64 KB", () => {
    const body = sized(SAMPLE_MAX_BYTES);
    expect(checkSample(body)).toEqual({ ok: true, bytes: SAMPLE_MAX_BYTES });
  });
  it("rejects larger responses with a reason", () => {
    const r = checkSample(sized(SAMPLE_MAX_BYTES + 1));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/at most 64 KB/);
  });
  it("counts bytes, not characters", () => expect(checkSample({ s: "é" }).bytes).toBe(10));
});

describe("unique names", () => {
  it("picks the first free name", () => {
    expect(uniqueName("api", new Set())).toBe("api");
    expect(uniqueName("api", new Set(["api", "api2"]))).toBe("api3");
  });
});

describe("clipboard", () => {
  it("resolves true when the write works", async () => {
    let written = "";
    expect(await copyToClipboard("{{ a }}", { clipboard: { writeText: async (t) => { written = t; } } })).toBe(true);
    expect(written).toBe("{{ a }}");
  });
  it("resolves false when there is no clipboard", async () => {
    expect(await copyToClipboard("x", {})).toBe(false);
    expect(await copyToClipboard("x", undefined)).toBe(false);
  });
  it("resolves false when the browser refuses the write", async () => {
    expect(await copyToClipboard("x", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } })).toBe(false);
  });
});

describe("JsonTree", () => {
  it("renders objects and arrays", () => {
    const out = html(createElement(JsonTree, { value: { city: "Madrid", temp: 21.5, tags: ["a", "b"], "daily max": 30 }, rootPath: "weather", openDepth: 2 }));
    expect(out).toContain("city");
    expect(out).toContain("&quot;Madrid&quot;");
    expect(out).toContain("21.5");
    expect(out).toContain("list · 2 items");
    expect(out).toContain("[1]");
    expect(out).toContain("Copy {{ weather.`daily max` }}");
    expect(out).toContain("Copy {{ weather.tags[0] }}");
  });
  it("makes the whole tree one tab stop, with the binding in each row's accessible name", () => {
    const out = html(createElement(JsonTree, { value: { city: "Madrid", tags: ["a"] }, rootPath: "weather", openDepth: 2 }));
    const rows = out.match(/<div[^>]*role="treeitem"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(4); // root, city, tags, tags[0]
    expect(rows.filter((r) => r.includes('tabindex="0"'))).toHaveLength(1);
    expect(rows.filter((r) => r.includes('tabindex="-1"'))).toHaveLength(3);
    expect(rows.some((r) => r.includes('aria-label="city: &quot;Madrid&quot;. Copy {{ weather.city }}"'))).toBe(true);
    expect(out).not.toContain("<button"); // no nested buttons: a row is the only control
  });
  it("shows the first 20 items and a +N more note", () => {
    const out = html(createElement(JsonTree, { value: Array.from({ length: 25 }, (_, i) => i), rootPath: "list" }));
    expect(out).toContain("[19]");
    expect(out).not.toContain("[20]");
    expect(out).toContain("+5 more");
    expect(out).toContain("Repeat");
  });
  it("opens the first two levels by default when the result is small, so values show right away", () => {
    const out = html(createElement(JsonTree, { value: { city: "Madrid", current: { temp: 21.5 }, days: [{ high: 10 }] }, rootPath: "weather" }));
    expect(out).toContain("21.5"); // level 2 (current.temp)
    expect(out).toContain("list · 1 item");
    expect(out).not.toContain("high"); // level 3 stays closed
  });
  it("keeps only the root open when two levels would show more than 40 rows", () => {
    const big = { rows: Array.from({ length: 30 }, (_, i) => ({ i })), other: Array.from({ length: 20 }, (_, i) => i) };
    expect(rowsWhenTwoLevelsOpen(big)).toBeGreaterThan(AUTO_OPEN_ROWS);
    expect(defaultOpenDepth(big)).toBe(1);
    const out = html(createElement(JsonTree, { value: big, rootPath: "x" }));
    expect(out).toContain("list · 30 items");
    expect(out).not.toContain("[0]");
    expect(defaultOpenDepth({ a: 1, b: { c: 2 } })).toBe(2);
  });
  it("an explicit openDepth still wins", () => {
    const out = html(createElement(JsonTree, { value: { a: { b: 1 } }, rootPath: "x", openDepth: 1 }));
    expect(out).not.toContain("&gt;b");
    expect(out).not.toContain(">b<");
  });
  it("is read-only when not copyable (still browsable)", () => {
    const out = html(createElement(JsonTree, { value: { a: 1 }, rootPath: "x", copyable: false }));
    expect(out).not.toContain("Copy {{");
    expect(out).toContain("treeitem");
  });
});
