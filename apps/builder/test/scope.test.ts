import { describe, expect, it } from "vitest";
import { filterScope, flattenScope } from "../src/lib/scope.ts";

const scope = {
  user: { id: "u1", name: "Ada", defaultHotel: "h_mirador" },
  now: "2026-12-18T09:30:00Z",
  bookings: {
    count: 12,
    open: true,
    nextArrival: { guest: "Grace", room: 204 },
    byHour: [{ label: "9", n: 3 }, { label: "10", n: 5 }],
    tags: [],
    gone: null,
  },
};

describe("flattenScope", () => {
  const fields = flattenScope(scope);
  const byPath = Object.fromEntries(fields.map((f) => [f.path, f]));

  it("flattens nested objects into dotted paths", () => {
    expect(byPath["bookings.count"]).toMatchObject({ type: "number", sample: "12" });
    expect(byPath["bookings.nextArrival.guest"]).toMatchObject({ type: "string", sample: "Grace" });
    expect(byPath["user.defaultHotel"]).toBeDefined();
    expect(byPath["now"]).toBeDefined();
  });
  it("types booleans and nulls", () => {
    expect(byPath["bookings.open"]!.type).toBe("boolean");
    expect(byPath["bookings.gone"]!.type).toBe("null");
  });
  it("lists arrays and the first element's fields", () => {
    expect(byPath["bookings.byHour"]).toMatchObject({ type: "array", sample: "2 items" });
    expect(byPath["bookings.byHour[0].label"]).toBeDefined();
    expect(byPath["bookings.tags"]!.sample).toBe("0 items");
  });
  it("does not list intermediate objects", () => {
    expect(byPath["bookings"]).toBeUndefined();
    expect(byPath["bookings.nextArrival"]).toBeUndefined();
  });
  it("quotes keys that are not identifiers", () => {
    expect(flattenScope({ a: { "b-c": 1 } })[0]!.path).toBe("a.`b-c`");
  });
  it("respects maxFields and handles non-objects", () => {
    expect(flattenScope(scope, { maxFields: 2 })).toHaveLength(2);
    expect(flattenScope(undefined)).toEqual([]);
    expect(flattenScope(null)).toEqual([]);
  });
  it("filters by path or sample", () => {
    expect(filterScope(fields, "nextarrival").map((f) => f.path)).toEqual(["bookings.nextArrival.guest", "bookings.nextArrival.room"]);
    expect(filterScope(fields, "grace")).toHaveLength(1);
    expect(filterScope(fields, "  ")).toBe(fields);
  });
});
