import type { WidgetDefinition } from "./types.ts";

/**
 * The mini app's main view: `app.home` when it names a screen, else undefined (no main view). There is no
 * fallback to the first screen: detail screens usually need the params of a tap.
 */
export function appHome(definition: Pick<WidgetDefinition, "app" | "screens">): string | undefined {
  const screens = definition.screens ?? {};
  const home = definition.app?.home;
  return home !== undefined && Object.hasOwn(screens, home) ? home : undefined;
}
