// Pure helpers for the screens of a WidgetDefinition (tap → full screen) and for editing a node's `open` action.
import type { AuthoredNode, OpenAction, ScreenLayout, WidgetDefinition } from "@widgfred/schema";
import { childrenOf, getAt, type Path } from "./tree.ts";

export type ParamValue = string | number | boolean;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export const isIdentifier = (id: string): boolean => IDENT.test(id);

export function screenIds(def: Pick<WidgetDefinition, "screens">): string[] {
  return Object.keys(def.screens ?? {});
}

/** null when `id` can be used as a (new) screen id. `current` is the id being renamed, which may keep its own name. */
export function checkScreenId(def: Pick<WidgetDefinition, "screens">, id: string, current?: string): string | null {
  if (id === "") return "Give the screen a name.";
  if (!IDENT.test(id)) return "Use letters, numbers and underscores, starting with a letter (for example article).";
  if (id !== current && def.screens?.[id]) return `There is already a screen called “${id}”.`;
  return null;
}

/** First free id like `screen`, `screen2`, … */
export function suggestScreenId(def: Pick<WidgetDefinition, "screens">, base = "screen"): string {
  let id = base;
  for (let n = 2; def.screens?.[id]; n++) id = `${base}${n}`;
  return id;
}

/** What a new screen starts with. */
export type ScreenStarter = "blank" | "detail";

export const SCREEN_STARTERS: readonly { id: ScreenStarter; title: string; description: string }[] = [
  { id: "blank", title: "Blank", description: "A scrolling page with one line of text to replace." },
  { id: "detail", title: "List detail", description: "A title and a text filled in by the item that was tapped (the params title and text)." },
];

/** A new screen: a scrolling column. Blank has one text; the detail starter shows `params.title` and `params.text`. */
export function newScreen(starter: ScreenStarter = "blank"): ScreenLayout<AuthoredNode> {
  if (starter === "detail") {
    return {
      title: "{{ params.title }}",
      root: {
        type: "ScrollView", align: "leading", spacing: 12, padding: 20,
        children: [
          { type: "Text", text: "{{ params.title }}", font: "title" },
          { type: "Text", text: "{{ params.text }}", font: "body" },
        ],
      },
    };
  }
  return {
    title: "New screen",
    root: {
      type: "ScrollView", align: "leading", spacing: 12, padding: 20,
      children: [{ type: "Text", text: "Screen content", font: "body" }],
    },
  };
}

export function addScreen(def: WidgetDefinition, id: string, starter: ScreenStarter = "blank"): WidgetDefinition {
  if (checkScreenId(def, id)) return def;
  return { ...def, screens: { ...def.screens, [id]: newScreen(starter) } };
}

/** Visits every node of every family and screen with its JSON pointer. */
export function forEachNode(def: unknown, fn: (node: Record<string, unknown>, path: Path) => void): void {
  const visit = (node: unknown, path: Path) => {
    if (!isObject(node)) return;
    fn(node, path);
    childrenOf(node).forEach((c, i) => visit(c, [...path, "children", i]));
  };
  const d = def as { families?: Record<string, { root?: unknown }>; screens?: Record<string, { root?: unknown }> };
  for (const [f, l] of Object.entries(d.families ?? {})) visit(l?.root, ["families", f, "root"]);
  for (const [s, l] of Object.entries(d.screens ?? {})) visit(l?.root, ["screens", s, "root"]);
}

/** Paths of every node whose `open` targets `screen`. */
export function openersOf(def: unknown, screen: string): Path[] {
  const out: Path[] = [];
  forEachNode(def, (n, p) => {
    if (isObject(n.open) && n.open.screen === screen) out.push(p);
  });
  return out;
}

/** Renames a screen (keeping its position) and every `open` that targets it. */
export function renameScreen(def: WidgetDefinition, from: string, to: string): WidgetDefinition {
  if (!def.screens?.[from] || from === to || checkScreenId(def, to, from)) return def;
  const next = structuredClone(def);
  next.screens = Object.fromEntries(Object.entries(def.screens).map(([k, v]) => [k === from ? to : k, structuredClone(v)]));
  forEachNode(next, (n) => {
    if (isObject(n.open) && n.open.screen === from) n.open.screen = to;
  });
  if (next.app?.home === from) next.app = { ...next.app, home: to };
  return next;
}

/**
 * Removes a screen. Nodes that opened it keep their (now dangling) `open`: the checks flag them.
 * When it was the app's main screen, `app.home` is cleared (no main view until another is chosen).
 */
export function deleteScreen(def: WidgetDefinition, id: string): WidgetDefinition {
  if (!def.screens?.[id]) return def;
  const { [id]: _gone, ...rest } = def.screens;
  const next = { ...def, screens: Object.keys(rest).length > 0 ? rest : undefined };
  if (def.app?.home === id) {
    const { home: _home, ...app } = def.app;
    if (Object.keys(app).length > 0) next.app = app;
    else delete next.app;
  }
  return next;
}

// ---------------------------------------------------------------------------------- open action

export function getOpen(node: unknown): OpenAction | undefined {
  const o = isObject(node) ? node.open : undefined;
  return isObject(o) && typeof o.screen === "string" ? (o as unknown as OpenAction) : undefined;
}

/** Points the action at `screen`, keeping any params. */
export function withOpenScreen(open: OpenAction | undefined, screen: string): OpenAction {
  return open ? { ...open, screen } : { screen };
}

export function paramEntries(open: OpenAction | undefined): [string, ParamValue][] {
  return Object.entries(open?.params ?? {});
}

const cleanParams = (open: OpenAction, params: Record<string, ParamValue>): OpenAction => {
  const { params: _old, ...rest } = open;
  return Object.keys(params).length > 0 ? { ...rest, params } : rest;
};

/** Adds an empty parameter with a free name (`param`, `param2`, …). */
export function addParam(open: OpenAction): OpenAction {
  const params = { ...open.params };
  let key = "param";
  for (let n = 2; key in params; n++) key = `param${n}`;
  params[key] = "";
  return { ...open, params };
}

export function setParam(open: OpenAction, key: string, value: ParamValue): OpenAction {
  return cleanParams(open, { ...open.params, [key]: value });
}

/** Renames a key in place. Empty or already used names are ignored. */
export function renameParam(open: OpenAction, from: string, to: string): OpenAction {
  const name = to.trim();
  if (name === from || name === "" || !(from in (open.params ?? {})) || name in (open.params ?? {})) return open;
  const params = Object.fromEntries(Object.entries(open.params ?? {}).map(([k, v]) => [k === from ? name : k, v]));
  return cleanParams(open, params);
}

export function removeParam(open: OpenAction, key: string): OpenAction {
  const { [key]: _gone, ...rest } = open.params ?? {};
  return cleanParams(open, rest);
}

/** Params of the first `open` that targets `screen`, in tree order (families first). */
export function firstOpenParams(def: unknown, screen: string): Record<string, ParamValue> | undefined {
  const first = openersOf(def, screen)[0];
  if (!first) return undefined;
  return getOpen(getAt(def, first))?.params;
}
