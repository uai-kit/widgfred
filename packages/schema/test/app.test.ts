import { describe, expect, it } from "vitest";
import { appHome, ICON_NAMES, TEMPLATES, WidgetDefinitionSchema, type WidgetDefinition } from "../src/index.ts";

const screen = { title: "S", root: { type: "ScrollView", children: [{ type: "Text", text: "x" }] } };
const base = (): WidgetDefinition => structuredClone(TEMPLATES.find((t) => t.id === "tpl_bookings_today")!);
const withScreens = (): WidgetDefinition => ({ ...base(), screens: { list: screen, detail: screen } } as unknown as WidgetDefinition);

const issuesOf = (def: unknown) => {
  const r = WidgetDefinitionSchema.safeParse(def);
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
};

describe("app (identity of a mini app)", () => {
  it("is optional and accepts icon, color and home", () => {
    expect(issuesOf(base())).toEqual([]);
    expect(issuesOf({ ...withScreens(), app: { icon: "star", color: "#34C759", home: "detail" } })).toEqual([]);
    expect(issuesOf({ ...base(), app: { color: "indigo" } })).toEqual([]);
    expect(issuesOf({ ...base(), app: {} })).toEqual([]);
  });

  it("rejects an icon outside the icon set", () => {
    const issues = issuesOf({ ...base(), app: { icon: "rocket-ship" } });
    expect(issues).toEqual([expect.objectContaining({ path: "app.icon", message: expect.stringContaining("icon") })]);
    expect(ICON_NAMES).not.toContain("rocket-ship");
  });

  it("rejects a color that is not a hex or a semantic color (no light/dark pairs, no gradients)", () => {
    for (const color of ["banana", "#12", { light: "#FFFFFF", dark: "#000000" }, { gradient: "linear", colors: ["red", "blue"] }]) {
      expect(issuesOf({ ...base(), app: { color } }).map((i) => i.path), JSON.stringify(color)).toEqual(["app.color"]);
    }
  });

  it("rejects a home that is not a screen of the definition", () => {
    const issues = issuesOf({ ...withScreens(), app: { home: "missing" } });
    expect(issues).toEqual([{ path: "app.home", message: expect.stringContaining("missing") }]);
    expect(issuesOf({ ...base(), app: { home: "list" } }).map((i) => i.path)).toEqual(["app.home"]);
  });

  it("rejects unknown keys in app (the schema is strict everywhere)", () => {
    expect(issuesOf({ ...base(), app: { name: "x" } })).toEqual([expect.objectContaining({ path: "app" })]);
  });
});

describe("appHome", () => {
  it("is app.home when it names a screen", () => {
    expect(appHome({ ...withScreens(), app: { home: "detail" } })).toBe("detail");
  });

  it("is undefined without app.home (or when it names no screen): detail screens need tap params", () => {
    expect(appHome(withScreens())).toBeUndefined();
    expect(appHome({ ...withScreens(), app: { icon: "star" } })).toBeUndefined();
    expect(appHome({ ...withScreens(), app: { home: "gone" } })).toBeUndefined();
  });

  it("is undefined without screens", () => {
    expect(appHome(base())).toBeUndefined();
    expect(appHome({ ...base(), screens: {} })).toBeUndefined();
    expect(appHome({ ...base(), app: { home: "x" } })).toBeUndefined();
  });
});

describe("templates with an app", () => {
  it("every template with screens sets app with an icon from the icon set and a color", () => {
    for (const t of TEMPLATES.filter((x) => Object.keys(x.screens ?? {}).length > 0)) {
      expect(t.app?.icon, t.id).toBeDefined();
      expect(ICON_NAMES, t.id).toContain(t.app!.icon);
      expect(t.app?.color, t.id).toBeDefined();
    }
  });

  it("the habit tracker's main screen is habits", () => {
    const t = TEMPLATES.find((x) => x.id === "tpl_habit_tracker")!;
    expect(t.app?.home).toBe("habits");
    expect(appHome(t)).toBe("habits");
  });
});
