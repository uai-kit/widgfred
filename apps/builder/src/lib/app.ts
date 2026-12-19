// Pure helpers for the "App" section of the definition settings: how the mini app looks in Widgfred and on the Home Screen.
import { colorToHex, type AppInfo, type WidgetDefinition } from "@widgfred/schema";

/** The main screen select's value for "None" (no `app.home`: the app has no main view). */
export const APP_NO_HOME = "";

/** Changes some fields of `app`. A field set to `undefined` is removed; `app` goes away when nothing is left. */
export function setApp(def: WidgetDefinition, patch: { [K in keyof AppInfo]?: AppInfo[K] | undefined }): WidgetDefinition {
  const merged = Object.fromEntries(Object.entries({ ...def.app, ...patch }).filter(([, v]) => v !== undefined)) as AppInfo;
  const { app: _old, ...rest } = def;
  return Object.keys(merged).length > 0 ? { ...rest, app: merged } : rest;
}

/** "None" (the default), then every screen id in key order. */
export function mainScreenChoices(def: Pick<WidgetDefinition, "screens">): { value: string; label: string }[] {
  return [{ value: APP_NO_HOME, label: "None" }, ...Object.keys(def.screens ?? {}).map((id) => ({ value: id, label: id }))];
}

/** What the select shows: `app.home` when it names a screen, else "None". */
export function mainScreenValue(def: Pick<WidgetDefinition, "app" | "screens">): string {
  const home = def.app?.home;
  return home !== undefined && Object.hasOwn(def.screens ?? {}, home) ? home : APP_NO_HOME;
}

/** The small preview: the icon on its color; without an icon, the first letter of the name. Without a color, accent. */
export function appTile(def: Pick<WidgetDefinition, "app" | "name">): { icon?: string; letter: string; background: string } {
  const letter = [...def.name.trim()][0]?.toUpperCase() ?? "?";
  return {
    ...(def.app?.icon !== undefined && { icon: def.app.icon }),
    letter,
    background: colorToHex(def.app?.color ?? "accent", "light"),
  };
}
