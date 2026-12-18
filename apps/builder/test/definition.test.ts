import { describe, expect, it } from "vitest";
import type { WidgetDefinition } from "@widgfred/schema";
import { addFamily, breadcrumb, checkDefinitionShape, definedFamilies, familyOfPath, nearestNodePath, removeFamily } from "../src/lib/definition.ts";
import { blankDefinition } from "../src/editor/nodeSpec.ts";
import { coerceParam } from "../src/editor/DefinitionSettings.tsx";

const def = (): WidgetDefinition => ({ id: "wd_1", ...blankDefinition() });

describe("checkDefinitionShape", () => {
  it("accepts a valid definition", () => expect(checkDefinitionShape(def(), "wd_1")).toBeNull());
  it("rejects non-objects", () => {
    expect(checkDefinitionShape(null)).toMatch(/object/);
    expect(checkDefinitionShape([])).toMatch(/object/);
  });
  it("requires the id to stay the same", () => expect(checkDefinitionShape({ ...def(), id: "other" }, "wd_1")).toMatch(/id/));
  it("requires families with a root node", () => {
    expect(checkDefinitionShape({ ...def(), families: undefined })).toMatch(/families/);
    expect(checkDefinitionShape({ ...def(), families: {} })).toMatch(/one family/);
    expect(checkDefinitionShape({ ...def(), families: { systemSmall: {} } })).toMatch(/root/);
    expect(checkDefinitionShape({ ...def(), families: { huge: { root: { type: "Text" } } } })).toMatch(/Unknown family/);
  });
  it("requires dataSources and refresh", () => {
    expect(checkDefinitionShape({ ...def(), dataSources: undefined })).toMatch(/dataSources/);
    expect(checkDefinitionShape({ ...def(), refresh: undefined })).toMatch(/refresh/);
  });
});

describe("families", () => {
  it("copies a family and keeps it independent", () => {
    const d = addFamily(def(), "systemMedium", "systemSmall");
    expect(definedFamilies(d)).toEqual(["systemSmall", "systemMedium"]);
    expect(d.families.systemMedium).toEqual(d.families.systemSmall);
    expect(d.families.systemMedium).not.toBe(d.families.systemSmall);
  });
  it("does not overwrite an existing family or copy from a missing one", () => {
    const d = def();
    expect(addFamily(d, "systemSmall", "systemSmall")).toBe(d);
    expect(addFamily(d, "systemLarge", "systemMedium")).toBe(d);
  });
  it("removes a family but never the last one", () => {
    const two = addFamily(def(), "systemMedium", "systemSmall");
    expect(definedFamilies(removeFamily(two, "systemSmall"))).toEqual(["systemMedium"]);
    const one = def();
    expect(removeFamily(one, "systemSmall")).toBe(one);
  });
});

describe("paths", () => {
  it("finds the family of a path", () => {
    expect(familyOfPath(["families", "systemLarge", "root"])).toBe("systemLarge");
    expect(familyOfPath(["name"])).toBeUndefined();
  });
  it("maps an issue pointer to the nearest node", () => {
    const d = def();
    expect(nearestNodePath(d, "/families/systemSmall/root/children/1/color")).toEqual(["families", "systemSmall", "root", "children", 1]);
    expect(nearestNodePath(d, "/families/systemSmall/root/children/9")).toEqual(["families", "systemSmall", "root"]);
    expect(nearestNodePath(d, "/nothing")).toBeUndefined();
  });
  it("builds a breadcrumb", () => {
    expect(breadcrumb(def(), ["families", "systemSmall", "root", "children", 0])).toEqual(["VStack", "Text"]);
  });
});

describe("coerceParam", () => {
  it("keeps bindings as text and converts plain numbers and booleans", () => {
    expect(coerceParam("{{ user.defaultHotel }}")).toBe("{{ user.defaultHotel }}");
    expect(coerceParam("12")).toBe(12);
    expect(coerceParam("true")).toBe(true);
    expect(coerceParam("h_1")).toBe("h_1");
    expect(coerceParam("")).toBe("");
  });
});
