import { describe, expect, it } from "vitest";
import {
  AuthoredNodeSchema,
  isTapDay,
  isVariantKey,
  ResolvedNode,
  ScreenSnapshotSchema,
  SnapshotSchema,
  VARIANT_LIMITS,
  type DeviceCheckRequest,
  type DeviceUndoRequest,
  type DeviceValueRequest,
  type UndoErrorCode,
} from "../src/index.ts";

const KEY = "0123456789ab";
const tap = { type: "Text", text: "+" };
const change = { store: "vals", item: "water", add: 1, op: "add", value: 3, kind: "count", itemName: "Glasses", label: "Add 1 to Glasses, 3" };

describe("variant on resolved actions", () => {
  it("is allowed on resolved change and check actions as a 12-hex key", () => {
    expect(ResolvedNode.safeParse({ ...tap, change: { ...change, variant: KEY } }).success).toBe(true);
    expect(ResolvedNode.safeParse({ ...tap, check: { list: "habits", item: "run", done: false, variant: KEY } }).success).toBe(true);
  });

  it("rejects keys that aren't 12 lowercase hex characters", () => {
    for (const variant of ["", "0123456789a", "0123456789abc", "0123456789AB", "0123456789az", 12]) {
      expect(ResolvedNode.safeParse({ ...tap, change: { ...change, variant } }).success, String(variant)).toBe(false);
      expect(ResolvedNode.safeParse({ ...tap, check: { list: "habits", item: "run", variant } }).success, String(variant)).toBe(false);
    }
  });

  it("is never authored", () => {
    expect(AuthoredNodeSchema.safeParse({ ...tap, change: { store: "vals", item: "water", add: 1, variant: KEY } }).success).toBe(false);
    expect(AuthoredNodeSchema.safeParse({ ...tap, check: { list: "habits", item: "run", variant: KEY } }).success).toBe(false);
  });

  it("isVariantKey matches the same rule", () => {
    expect(isVariantKey(KEY)).toBe(true);
    expect(isVariantKey("0123456789AB")).toBe(false);
    expect(isVariantKey(1)).toBe(false);
  });
});

describe("snapshot variants, day and time zone", () => {
  const snap = {
    schemaVersion: 1, definitionId: "w", version: 1, family: "systemSmall", generatedAt: "2026-12-19T10:00:00Z", hash: "h",
    root: tap, nextRefresh: "2026-12-19T11:00:00Z",
  };
  const screen = {
    schemaVersion: 1, definitionId: "w", version: 1, screen: "home", params: {}, generatedAt: "2026-12-19T10:00:00Z", hash: "h", root: tap,
  };
  const variants = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i.toString(16).padStart(12, "0"), { root: tap }]));

  it("stay optional, so older snapshots still parse", () => {
    expect(SnapshotSchema.safeParse(snap).success).toBe(true);
    expect(ScreenSnapshotSchema.safeParse(screen).success).toBe(true);
  });

  it("parse with day, timeZone and up to the variant limit", () => {
    expect(VARIANT_LIMITS.perSnapshot).toBe(8);
    const extra = { day: "2026-12-19", timeZone: "Europe/Madrid", variants: variants(8) };
    const a = SnapshotSchema.safeParse({ ...snap, ...extra });
    expect(a.success ? [] : a.error.issues).toEqual([]);
    const b = ScreenSnapshotSchema.safeParse({ ...screen, ...extra });
    expect(b.success ? [] : b.error.issues).toEqual([]);
  });

  it("reject more than 8 variants, bad keys, nested variants and a bad day", () => {
    for (const s of [snap, screen]) {
      const parse = (extra: object) => (s === snap ? SnapshotSchema : ScreenSnapshotSchema).safeParse({ ...s, ...extra }).success;
      expect(parse({ variants: variants(9) })).toBe(false);
      expect(parse({ variants: { NOTHEX000000: { root: tap } } })).toBe(false);
      expect(parse({ variants: { [KEY]: { root: tap, variants: {} } } })).toBe(false);
      expect(parse({ variants: { [KEY]: {} } })).toBe(false);
      expect(parse({ day: "2026-13-40" })).toBe(false);
      expect(parse({ timeZone: "" })).toBe(false);
    }
  });
});

describe("device tap requests", () => {
  it("isTapDay accepts YYYY-MM-DD days only", () => {
    expect(isTapDay("2026-12-19")).toBe(true);
    for (const d of ["2026-12-32", "2026-2-1", "yesterday", 20261219, null]) expect(isTapDay(d), String(d)).toBe(false);
  });

  it("type the new request fields", () => {
    const value: DeviceValueRequest = { definitionId: "w", store: "vals", item: "water", add: 1, requestId: "r1", day: "2026-12-19" };
    const check: DeviceCheckRequest = { definitionId: "w", list: "habits", item: "run", done: true, requestId: "r2", day: "2026-12-19" };
    const undo: DeviceUndoRequest = { definitionId: "w", requestId: "r1" };
    const codes: UndoErrorCode[] = ["changed_since", "too_late", "not_found"];
    expect([value.day, check.requestId, undo.requestId, codes.length]).toEqual(["2026-12-19", "r2", "r1", 3]);
  });
});
