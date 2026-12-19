import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, type ValidationIssue } from "@widgfred/schema";
import { createBindingResolver, createEvaluator, EXPRESSION_TIMEOUT_MS } from "../src/resolver/bindings.ts";
import { makeHarness } from "./helpers.ts";

const scope = {
  user: { id: "demo-user", locale: "en-US" },
  bookings: {
    count: 12,
    checkIns: 7,
    open: true,
    revenue: 1234567.891,
    ratio: 0.824,
    byHour: [{ label: "08", n: 1 }, { label: "09", n: 3 }],
    only: [{ label: "08", n: 1 }],
  },
};

function setup(locale = "en-US", timeZone = "Europe/Madrid") {
  const issues: ValidationIssue[] = [];
  const resolve = createBindingResolver(createEvaluator(locale, timeZone), scope, issues);
  return { issues, resolve };
}

describe("bindings", () => {
  it("keeps the raw value for a string that is exactly one binding", async () => {
    const { resolve, issues } = setup();
    expect(await resolve("{{ bookings.count }}", "/p")).toBe(12);
    expect(await resolve("{{bookings.open}}", "/p")).toBe(true);
    expect(await resolve("{{ bookings.byHour.n }}", "/p")).toEqual([1, 3]);
    expect(issues).toEqual([]);
  });

  it("interpolates as text when a string mixes literals and bindings", async () => {
    const { resolve } = setup();
    expect(await resolve("{{ bookings.checkIns }} in · {{ bookings.count - bookings.checkIns }} out", "/p")).toBe("7 in · 5 out");
    expect(await resolve("count: {{ bookings.count }}", "/p")).toBe("count: 12");
    expect(await resolve("{{ bookings.count }} ", "/p")).toBe("12 "); // trailing text → not a single binding
    expect(await resolve("no bindings", "/p")).toBe("no bindings");
  });

  it("drops props whose binding is undefined, at any depth", async () => {
    const { resolve } = setup();
    const out = await resolve(
      { type: "VStack", spacing: "{{ nothing.here }}", children: [{ type: "Text", text: "{{ nothing }}", font: "body" }] },
      "/root",
    );
    expect(out).toEqual({ type: "VStack", children: [{ type: "Text", font: "body" }] });
  });

  it("wraps a Chart `data` that resolves to a single object in an array", async () => {
    const { resolve } = setup();
    const single = await resolve({ type: "Chart", data: "{{ bookings.only.{ 'x': label, 'y': n } }}" }, "/c");
    expect(single).toEqual({ type: "Chart", data: [{ x: "08", y: 1 }] });
    const many = await resolve({ type: "Chart", data: "{{ bookings.byHour.{ 'x': label, 'y': n } }}" }, "/c");
    expect(many).toEqual({ type: "Chart", data: [{ x: "08", y: 1 }, { x: "09", y: 3 }] });
  });

  describe("custom formatters use the user's locale and time zone", () => {
    it("formats numbers, currency, percent and compact values", async () => {
      const en = setup("en-US").resolve;
      expect(await en("{{ $number(bookings.revenue) }}", "/p")).toBe("1,234,567.891");
      expect(await en("{{ $number(3.14159, 2) }}", "/p")).toBe("3.14");
      expect(await en("{{ $currency(1234.5, 'EUR') }}", "/p")).toBe("€1,234.50");
      expect(await en("{{ $percent(bookings.ratio) }}", "/p")).toBe("82%");
      expect(await en("{{ $compact(1200) }}", "/p")).toBe("1.2K");

      const de = setup("de-DE").resolve;
      expect(await de("{{ $number(bookings.revenue) }}", "/p")).toBe("1.234.567,891");
      expect(await de("{{ $currency(1234.5, 'EUR') }}", "/p")).toMatch(/^1\.234,50\s€$/);
    });

    it("formats dates and times in the user's time zone", async () => {
      // 23:30 UTC on Dec 18 is already 00:30 on Dec 19 in Madrid.
      const iso = "2026-12-18T23:30:00Z";
      const madrid = setup("en-US", "Europe/Madrid").resolve;
      expect(await madrid(`{{ $date('${iso}', 'short') }}`, "/p")).toBe("12/19/26");
      expect(await madrid(`{{ $date('${iso}') }}`, "/p")).toBe("Dec 19, 2026");
      expect(await madrid(`{{ $date('${iso}', 'long') }}`, "/p")).toBe("December 19, 2026");
      expect(await madrid(`{{ $time('${iso}') }}`, "/p")).toMatch(/^12:30\sAM$/);
      const utc = setup("en-US", "UTC").resolve;
      expect(await utc(`{{ $time('${iso}') }}`, "/p")).toMatch(/^11:30\sPM$/);
    });

    it("returns undefined for undefined input so the prop is dropped", async () => {
      const { resolve, issues } = setup();
      expect(await resolve({ text: "{{ $number(bookings.missing) }}" }, "/p")).toEqual({});
      expect(issues).toEqual([]);
    });
  });

  describe("failures", () => {
    it("turns a syntax error into an issue with a path and drops the prop", async () => {
      const { resolve, issues } = setup();
      const out = await resolve({ type: "Text", text: "{{ $number( }}" }, "/families/systemSmall/root");
      expect(out).toEqual({ type: "Text" });
      expect(issues).toEqual([
        expect.objectContaining({ level: "error", path: "/families/systemSmall/root/text", message: expect.stringContaining("binding failed") }),
      ]);
    });

    it("turns a runtime error (bad formatter arguments) into an issue", async () => {
      const { resolve, issues } = setup();
      await resolve({ text: "{{ $currency(5) }}" }, "/p");
      expect(issues[0]).toMatchObject({ path: "/p/text", message: expect.stringContaining("currency code") });
    });

    it("aborts an expression that runs longer than the timebox", async () => {
      const { resolve, issues } = setup();
      const started = Date.now();
      // A tail call never grows the stack (JSONata trampolines it), so only the timebox can stop it.
      const out = await resolve({ text: "{{ ($f := function($n) { $f($n + 1) }; $f(0)) }}" }, "/p");
      expect(out).toEqual({});
      expect(issues[0]).toMatchObject({ path: "/p/text", message: expect.stringContaining(`timed out after ${EXPRESSION_TIMEOUT_MS} ms`) });
      expect(Date.now() - started).toBeLessThan(EXPRESSION_TIMEOUT_MS + 3000);
    });

    it("does not time out cheap expressions evaluated concurrently (timebox is per expression, not shared)", async () => {
      // JSONata's timebox measures wall-clock time across awaits, so interleaved evaluations used to
      // eat each other's budget: under load, publish failed with spurious timeouts.
      const evaluate = createEvaluator("en-US", "Europe/Madrid");
      const results = await Promise.allSettled(
        Array.from({ length: 3000 }, (_, i) => evaluate(`$string(a.b) & ' ${i}'`, { a: { b: 1 } })),
      );
      // Together they take far longer than one expression's budget; each one alone is trivial.
      expect(results.filter((r) => r.status === "rejected").length).toBe(0);
    });

    it("aborts runaway recursion at the depth limit", async () => {
      const { resolve, issues } = setup();
      // Not a tail call (`1 + …`): JSONata trampolines tail calls, which would only stop at the timeout.
      await resolve({ text: "{{ ($f := function($n) { 1 + $f($n + 1) }; $f(0)) }}" }, "/p");
      expect(issues[0]).toMatchObject({ message: expect.stringContaining("recursion depth limit of 100") });
    });

    it("keeps resolving other props after one fails", async () => {
      const { resolve, issues } = setup();
      const out = await resolve({ a: "{{ $oops( }}", b: "{{ bookings.count }}" }, "/p");
      expect(out).toEqual({ b: 12 });
      expect(issues).toHaveLength(1);
    });
  });
});

describe("snapshot production", () => {
  it("hashes the canonical layout, sets nextRefresh from the fallback interval and validates each family", async () => {
    const h = makeHarness();
    const def = await (await h.req("POST", "/v1/builder/definitions", { body: { templateId: "tpl_revenue_gauge" } })).json() as any;
    const res = await h.req("POST", "/v1/builder/preview", { body: { definition: def, data: "sample" } });
    const { snapshots, issues } = (await res.json()) as any;
    expect(issues.filter((i: ValidationIssue) => i.level === "error")).toEqual([]);

    const snap = snapshots.systemSmall;
    const { root, background, fullBleed, day, timeZone, variants } = snap;
    expect(snap.hash).toBe(createHash("sha256").update(canonicalJson({ root, background, fullBleed, day, timeZone, variants })).digest("hex"));
    expect(Date.parse(snap.nextRefresh) - Date.parse(snap.generatedAt)).toBe(def.refresh.fallbackIntervalMinutes * 60_000);
    expect(JSON.stringify(snap)).not.toContain("{{");
  });

  it("evaluates data source params against the user, so live data uses the user's hotel", async () => {
    const h = makeHarness();
    const def = await (await h.req("POST", "/v1/builder/definitions", { body: { templateId: "tpl_bookings_today" } })).json() as any;
    const { scope, issues } = (await (await h.req("POST", "/v1/builder/preview", { body: { definition: def, data: "live" } })).json()) as any;
    expect(issues.filter((i: ValidationIssue) => i.level === "error")).toEqual([]);
    expect(scope.bookings.hotel.id).toBe("h_mirador");
  });
});
