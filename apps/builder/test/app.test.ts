import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { appHome, ICONS, TEMPLATES, WidgetDefinitionSchema, type WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { AppSection } from "../src/editor/AppSection.tsx";
import { appTile, APP_NO_HOME, mainScreenChoices, mainScreenValue, setApp } from "../src/lib/app.ts";
import { deleteScreen, renameScreen } from "../src/lib/screens.ts";

const habits = (): WidgetDefinition => structuredClone(TEMPLATES.find((t) => t.id === "tpl_habit_tracker")!);
const plain = (): WidgetDefinition => {
  const { app: _app, ...rest } = structuredClone(TEMPLATES.find((t) => t.id === "tpl_bookings_today")!); // the template sets an app
  return rest;
};
const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const valid = (d: WidgetDefinition) => {
  const r = WidgetDefinitionSchema.safeParse(d);
  return r.success ? [] : r.error.issues;
};

describe("setApp", () => {
  it("sets one field and keeps the others", () => {
    const d = setApp(setApp(plain(), { icon: "star" }), { color: "#34C759" });
    expect(d.app).toEqual({ icon: "star", color: "#34C759" });
    expect(valid(d)).toEqual([]);
  });

  it("removes a field set to undefined, and app itself when nothing is left", () => {
    const d = setApp(setApp(plain(), { icon: "star", color: "red" }), { icon: undefined });
    expect(d.app).toEqual({ color: "red" });
    const none = setApp(d, { color: undefined });
    expect(none).not.toHaveProperty("app");
  });

  it("does not mutate the definition it was given", () => {
    const d = plain();
    setApp(d, { icon: "star" });
    expect(d).not.toHaveProperty("app");
  });
});

describe("main screen choices", () => {
  it('offers "None" first, then the screen ids', () => {
    const d = habits();
    expect(mainScreenChoices(d)).toEqual([{ value: APP_NO_HOME, label: "None" }, { value: "habits", label: "habits" }]);
    expect(mainScreenChoices(plain())).toEqual([{ value: APP_NO_HOME, label: "None" }]);
  });

  it("the select shows None unless app.home names a screen", () => {
    const d = habits();
    expect(mainScreenValue(d)).toBe("habits");
    expect(mainScreenValue(setApp(d, { home: undefined }))).toBe(APP_NO_HOME);
    expect(mainScreenValue({ ...d, app: { home: "gone" } })).toBe(APP_NO_HOME);
  });

  it("choosing None clears home; choosing a screen sets it", () => {
    const d = { ...habits(), screens: { ...habits().screens, other: habits().screens!.habits! } };
    expect(setApp(d, { home: "other" }).app?.home).toBe("other");
    expect(appHome(setApp(d, { home: "other" }))).toBe("other");
    expect(setApp(setApp(d, { home: "other" }), { home: undefined }).app).not.toHaveProperty("home");
  });
});

describe("screens and app.home stay in step", () => {
  const two = (): WidgetDefinition => {
    const d = habits();
    d.screens = { habits: d.screens!.habits!, other: d.screens!.habits! };
    d.app = { ...d.app, home: "other" };
    return d;
  };

  it("renaming the main screen moves home with it", () => {
    const d = renameScreen(two(), "other", "extra");
    expect(d.app?.home).toBe("extra");
    expect(valid(d)).toEqual([]);
  });

  it("renaming another screen leaves home alone", () => {
    expect(renameScreen(two(), "habits", "main").app?.home).toBe("other");
  });

  it("deleting the main screen clears home (no main view until another is chosen); deleting another keeps it", () => {
    const gone = deleteScreen(two(), "other");
    expect(gone.app).not.toHaveProperty("home");
    expect(appHome(gone)).toBeUndefined();
    expect(valid(gone).filter((i) => i.path[0] === "app")).toEqual([]);
    expect(deleteScreen(two(), "habits").app?.home).toBe("other");
  });
});

describe("appTile (icon on its color)", () => {
  it("uses the icon and color of the definition", () => {
    const t = appTile({ ...plain(), app: { icon: "star", color: "#34C759" } });
    expect(t).toMatchObject({ icon: "star", background: "#34C759" });
  });

  it("without an icon shows the first letter of the name; without a color uses accent", () => {
    const t = appTile(plain());
    expect(t.icon).toBeUndefined();
    expect(t.letter).toBe("B");
    expect(t.background).toBe("#007AFF");
  });

  it("resolves semantic colors", () => {
    expect(appTile({ ...plain(), app: { color: "green" } }).background).toBe("#34C759");
  });
});

describe("AppSection", () => {
  const noop = () => {};
  const render = (d: WidgetDefinition) => html(createElement(AppSection, { def: d, onChange: noop }));

  it("has plain-language labels, the hint and a preview tile", () => {
    const out = render(habits());
    expect(out).toContain("App");
    expect(out).toContain("How the app looks in Widgfred and on the Home Screen");
    for (const label of ["Icon", "Color", "Main screen"]) expect(out).toContain(label);
    expect(out).toContain(">None<");
    expect(out).toContain("app-tile");
  });

  it("names the Icon and Color controls for screen readers", () => {
    const out = render(habits());
    expect(out).toMatch(/id="app-icon-label"[^>]*>Icon</);
    expect(out).toContain('role="group" aria-labelledby="app-icon-label"');
    expect(out).toMatch(/id="app-color-label"[^>]*>Color</);
    expect(out).toContain('role="group" aria-labelledby="app-color-label"');
  });

  it("lists the screen ids as main screen options and selects the current one", () => {
    const out = render(habits());
    expect(out).toMatch(/<option value="habits"[^>]*>habits<\/option>/);
    expect(out).toMatch(/<option value="habits" selected/);
  });

  it("without screens, offers only None and says to add a screen", () => {
    const out = render(plain());
    expect(out).toContain("Add a screen to choose which one the app opens on.");
    expect(out).not.toMatch(/<option value="[^"]/);
  });

  it("every icon the section can pick is in the icon set", () => {
    expect(ICONS.map((i) => i.name)).toContain(habits().app!.icon);
  });
});
