// Helpers for whole WidgetDefinitions: structural checks for the JSON view, family operations, path → family.
import { FAMILIES, isAccessoryFamily, type AuthoredNode, type Family, type WidgetDefinition } from "@widgfred/schema";
import { getAt, isNodePath, parsePointer, type Path } from "./tree.ts";

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The editor needs this much structure to render its tree. Anything finer (types, ranges) is left to
 * the JSON schema diagnostics and the API's validation, which explain it better.
 */
export function checkDefinitionShape(value: unknown, expectedId?: string): string | null {
  if (!isObject(value)) return "The JSON must be an object.";
  if (expectedId !== undefined && value.id !== expectedId) return `The "id" must stay "${expectedId}".`;
  if (!isObject(value.families)) return 'Missing "families" object.';
  const keys = Object.keys(value.families);
  if (keys.length === 0) return "At least one family is required.";
  for (const k of keys) {
    if (!(FAMILIES as readonly string[]).includes(k)) return `Unknown family "${k}". Use ${FAMILIES.join(", ")}.`;
    const layout = (value.families as Record<string, unknown>)[k];
    if (!isObject(layout) || !isObject(layout.root) || typeof layout.root.type !== "string") return `families.${k}.root must be a node with a "type".`;
  }
  if (value.screens !== undefined) {
    if (!isObject(value.screens)) return '"screens" must be an object keyed by screen id.';
    for (const [id, s] of Object.entries(value.screens)) {
      if (!isObject(s) || !isObject(s.root) || typeof s.root.type !== "string") return `screens.${id}.root must be a node with a "type".`;
    }
  }
  if (!Array.isArray(value.dataSources)) return 'Missing "dataSources" list.';
  if (!isObject(value.refresh)) return 'Missing "refresh" object.';
  if (typeof value.name !== "string") return 'Missing "name".';
  return null;
}

export function definedFamilies(def: Pick<WidgetDefinition, "families">): Family[] {
  return FAMILIES.filter((f) => def.families?.[f] !== undefined);
}

/**
 * What a new Lock Screen size starts as: they are too different from the Home Screen sizes to copy one.
 * Round: a gauge. Rectangle: an icon, a title and a value. One line: an icon and a text.
 * The Lock Screen draws no margin of its own, so the rectangle brings a little padding.
 */
export function starterLayout(family: Family): { root: AuthoredNode } {
  switch (family) {
    case "accessoryCircular":
      return { root: { type: "Gauge", value: 0.6, style: "circular", currentValueLabel: "60%", label: "Label", color: "accent" } };
    case "accessoryRectangular":
      return {
        root: {
          type: "VStack", align: "leading", spacing: 2, padding: 8,
          frame: { maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" },
          children: [
            {
              type: "HStack", align: "center", spacing: 4,
              children: [{ type: "Icon", name: "star", size: 14 }, { type: "Text", text: "Title", font: "headline", lineLimit: 1 }],
            },
            { type: "Text", text: "Value", font: "title2", weight: "semibold", lineLimit: 1, minScale: 0.5 },
          ],
        },
      };
    case "accessoryInline":
      return {
        root: { type: "HStack", align: "center", spacing: 4, children: [{ type: "Icon", name: "star" }, { type: "Text", text: "Short text" }] },
      };
    default:
      throw new Error(`${family} has no starting layout: it starts as a copy`);
  }
}

/** A Lock Screen size starts from its own layout, a Home Screen size as a copy of another size. */
export function addFamily(def: WidgetDefinition, family: Family, copyFrom: Family): WidgetDefinition {
  if (def.families[family]) return def;
  if (isAccessoryFamily(family)) return { ...def, families: { ...def.families, [family]: starterLayout(family) } };
  const source = def.families[copyFrom];
  if (!source) return def;
  return { ...def, families: { ...def.families, [family]: structuredClone(source) } };
}

/** The soft backdrop only exists in the round and rectangle sizes. */
export function hasBackdropSize(def: Pick<WidgetDefinition, "families">): boolean {
  return def.families?.accessoryCircular !== undefined || def.families?.accessoryRectangular !== undefined;
}

/** Off writes `false`; on removes the field (missing means on). */
export function setLockScreenBackground(def: WidgetDefinition, on: boolean): WidgetDefinition {
  const { lockScreenBackground: _was, ...rest } = def;
  return on ? rest : { ...rest, lockScreenBackground: false };
}

export function removeFamily(def: WidgetDefinition, family: Family): WidgetDefinition {
  if (definedFamilies(def).length <= 1) return def;
  const { [family]: _gone, ...rest } = def.families;
  return { ...def, families: rest };
}

export function familyOfPath(path: Path): Family | undefined {
  const f = path[0] === "families" ? path[1] : undefined;
  return typeof f === "string" && (FAMILIES as readonly string[]).includes(f) ? (f as Family) : undefined;
}

export function rootPathFor(family: Family): Path {
  return ["families", family, "root"];
}

/** The screen id when `path` points into `screens/<id>/…`. */
export function screenOfPath(path: Path): string | undefined {
  const s = path[0] === "screens" ? path[1] : undefined;
  return typeof s === "string" ? s : undefined;
}

export function screenRootPath(screen: string): Path {
  return ["screens", screen, "root"];
}

/** Nearest existing node at or above a pointer (issue paths may point at a prop of a node). */
export function nearestNodePath(def: unknown, pointer: string): Path | undefined {
  let p = parsePointer(pointer);
  while (p.length > 0) {
    if (isNodePath(def, p)) return p;
    p = p.slice(0, -1);
  }
  return undefined;
}

export function nodeAt(def: unknown, path: Path): Record<string, unknown> | undefined {
  const n = getAt(def, path);
  return isObject(n) && typeof n.type === "string" ? n : undefined;
}

/** "Small › VStack › Text" breadcrumb for a node path. */
export function breadcrumb(def: unknown, path: Path): string[] {
  const out: string[] = [];
  for (let i = 3; i <= path.length; i++) {
    const p = path.slice(0, i);
    const n = nodeAt(def, p);
    if (n) out.push(String(n.type));
  }
  return out;
}
