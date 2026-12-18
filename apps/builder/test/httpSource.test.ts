import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { HTTP_LIMITS, WidgetDefinitionSchema, type HttpSourceRef, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { DefinitionSettings } from "../src/editor/DefinitionSettings.tsx";
import { JsonTree } from "../src/editor/JsonTree.tsx";
import { blankDefinition } from "../src/editor/nodeSpec.ts";
import {
  addHeaderRow, addHttpSource, addSecretHeader, appendIndex, appendKey, bindingOf, checkSample, newHttpSource, renameHeader,
  SAMPLE_MAX_BYTES, withHeaders,
} from "../src/lib/httpSource.ts";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const base = (): WidgetDefinition => ({ id: "wd_1", ...blankDefinition() });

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

describe("source and header helpers", () => {
  it("picks a unique default id", () => {
    expect(newHttpSource(new Set()).id).toBe("api");
    expect(newHttpSource(new Set(["api", "api2"])).id).toBe("api3");
  });
  it("adds a secret as an Authorization header, never over an existing one", () => {
    const h = addSecretHeader({ Authorization: "x" }, "KEY");
    expect(h).toEqual({ Authorization: "x", "Authorization-2": "Bearer {{ secrets.KEY }}" });
  });
  it("respects the header limit", () => {
    let h: Record<string, string> = {};
    for (let i = 0; i < HTTP_LIMITS.headers + 3; i++) h = addHeaderRow(h);
    expect(Object.keys(h)).toHaveLength(HTTP_LIMITS.headers);
    expect(addSecretHeader(h, "K")).toBe(h);
  });
  it("renames keeping the order and refuses a taken name", () => {
    const h = { A: "1", B: "2", C: "3" };
    expect(Object.entries(renameHeader(h, "B", "Z"))).toEqual([["A", "1"], ["Z", "2"], ["C", "3"]]);
    expect(renameHeader(h, "B", "C")).toBe(h);
  });
  it("drops an empty headers object", () => expect(withHeaders({ url: "https://a.b", headers: { A: "1" } }, {})).toEqual({ url: "https://a.b" }));
});

describe("web API sources in a definition", () => {
  it("adding one produces a definition that passes the schema", () => {
    const d = base();
    const next = { ...d, dataSources: addHttpSource(d.dataSources) };
    expect(next.dataSources).toEqual([{ id: "api", http: { url: "https://example.com/" } }]);
    const r = WidgetDefinitionSchema.safeParse(next);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });
  it("stays valid with headers, transform and sample", () => {
    const d = base();
    const ds: HttpSourceRef = {
      id: "weather",
      http: { url: "https://api.example.com/x?q={{ user.name }}", headers: addSecretHeader({}, "KEY"), transform: "{ \"temp\": current.t }" },
      sample: { current: { t: 1 } },
    };
    const r = WidgetDefinitionSchema.safeParse({ ...d, dataSources: [...addHttpSource([]), ds] });
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });
});

describe("DefinitionSettings with web API sources", () => {
  const info = [{ ref: "ds_bookings_today", title: "Bookings today", description: "d", schema: {}, sample: {} }];
  const def = (mode: "push" | "interval" = "push"): WidgetDefinition => ({
    ...base(),
    dataSources: [
      { id: "bookings", ref: "ds_bookings_today", params: { hotelId: "h1" } },
      { id: "weather", http: { url: "https://api.example.com/w", headers: { Authorization: "Bearer {{ secrets.KEY }}" }, transform: "{ 'temp': t }" }, sample: { t: 1 } },
    ],
    refresh: { mode, minIntervalMinutes: 15, fallbackIntervalMinutes: 45 },
  });

  it("renders an http card next to a registered source card", () => {
    const out = html(createElement(DefinitionSettings, {
      def: def(), sources: info, secrets: [{ name: "KEY", hosts: ["api.example.com"] }], onChange: () => {},
    }));
    expect(out).toContain("Bookings today");
    expect(out).toContain("hotelId");
    expect(out).toContain("https://api.example.com/w");
    expect(out).toContain("Authorization");
    expect(out).toContain("{ &#x27;temp&#x27;: t }");
    expect(out).toContain("Test request");
    expect(out).toContain("sample saved");
    expect(out).toContain("only sent to api.example.com");
    expect(out).toContain("Web API (any URL)…");
    expect(out).toContain("/ 2000 characters");
  });
  it("shows the push-mode hint only in push mode", () => {
    const push = html(createElement(DefinitionSettings, { def: def("push"), sources: info, onChange: () => {} }));
    expect(push).toContain("Web APIs don&#x27;t signal changes; this widget updates every 45 minutes");
    expect(push).toContain("Switch to interval");
    const interval = html(createElement(DefinitionSettings, { def: def("interval"), sources: info, onChange: () => {} }));
    expect(interval).not.toContain("Switch to interval");
  });
  it("can add a web API source before the registered sources have loaded", () => {
    const out = html(createElement(DefinitionSettings, { def: base(), sources: undefined, onChange: () => {} }));
    expect(out).toContain("Web API (any URL)…");
    expect(out).not.toContain("disabled");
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
  it("shows the first 20 items and a +N more note", () => {
    const out = html(createElement(JsonTree, { value: Array.from({ length: 25 }, (_, i) => i), rootPath: "list" }));
    expect(out).toContain("[19]");
    expect(out).not.toContain("[20]");
    expect(out).toContain("+5 more");
    expect(out).toContain("Repeat");
  });
  it("is read-only when not copyable", () => {
    const out = html(createElement(JsonTree, { value: { a: 1 }, rootPath: "x", copyable: false }));
    expect(out).not.toContain("Copy {{");
  });
});
