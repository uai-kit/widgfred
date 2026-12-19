import { alpha, colorToHex, contrastRatio, WIDGET_BACKGROUND, type Appearance } from "./colors.ts";
import { TEXT_STYLE_SIZES } from "./families.ts";
import { BINDING_RE, isAccessoryFamily, ResolvedFamilyLayout, ResolvedScreenLayout } from "./node.ts";
import { isStoreSource } from "./types.ts";
import type { Color, Family, FamilyLayout, Node, ScreenLayout, StoreItem, ValidationIssue, WidgetDefinition } from "./types.ts";

export const BUDGETS = {
  maxNodesPerFamily: 400,
  maxNodesPerScreen: 1000,
  maxSnapshotBytes: 64 * 1024,
} as const;

/** Deterministic JSON (sorted keys) so equal trees hash equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function countNodes(node: Node): number {
  const children = "children" in node ? node.children : [];
  return 1 + children.reduce((n, c) => n + countNodes(c), 0);
}

/**
 * Validates one resolved family layout: schema, budgets, text content, contrast.
 * Errors block publishing; warnings are shown in the builder.
 */
export function validateResolvedLayout(
  family: Family, layout: unknown, screenIds?: string[], trackerLists?: string[], storeIds?: string[],
): ValidationIssue[] {
  const base = `/families/${family}`;
  const parsed = ResolvedFamilyLayout.safeParse(layout);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({
      level: "error" as const,
      family,
      path: `${base}/${i.path.join("/")}`,
      message: i.message,
    }));
  }
  const l = parsed.data as FamilyLayout;
  const issues: ValidationIssue[] = [];

  const nodes = countNodes(l.root);
  if (nodes > BUDGETS.maxNodesPerFamily) {
    issues.push({ level: "error", family, path: `${base}/root`, message: `${nodes} nodes exceeds the budget of ${BUDGETS.maxNodesPerFamily}` });
  }
  const bytes = new TextEncoder().encode(JSON.stringify(l)).length;
  if (bytes > BUDGETS.maxSnapshotBytes) {
    issues.push({ level: "error", family, path: base, message: `snapshot is ${bytes} bytes, budget is ${BUDGETS.maxSnapshotBytes}` });
  }

  const accessory = isAccessoryFamily(family);
  // The Lock Screen is drawn by the system in one tint: colors become levels of it, so contrast can't be judged here.
  for (const mode of accessory ? [] : (["light", "dark"] as Appearance[])) {
    const bg = l.background ? colorToHex(l.background, mode) : WIDGET_BACKGROUND[mode];
    walk(l.root, `${base}/root`, solid(bg, WIDGET_BACKGROUND[mode]), mode, family, issues);
  }
  if (accessory) {
    walkContent(l.root, `${base}/root`, family, issues);
    if (l.background !== undefined) {
      issues.push({ level: "error", family, path: `${base}/background`, message: "Lock Screen widgets have no background of their own: the Lock Screen shows through" });
    }
    if (l.fullBleed !== undefined) {
      issues.push({ level: "error", family, path: `${base}/fullBleed`, message: "Lock Screen widgets have no margins to remove: full bleed doesn't apply" });
    }
  }
  if (family === "accessoryInline") checkInline(l.root, `${base}/root`, issues);

  const targets = collectNodes(l.root, `${base}/root`);
  for (const t of targets) {
    if (t.node.type === "ScrollView") {
      issues.push({ level: "error", family, path: t.path, message: "ScrollView is only allowed in screens: widgets can't scroll" });
    }
  }
  checkLinks(targets, screenIds, issues, { family });
  checkChecks(targets, trackerLists, issues, { family });
  checkChanges(targets, storeIds, issues, { family });
  if (family === "systemSmall" || accessory) {
    const distinct = new Set(targets.filter((t) => t.node.open).map((t) => canonicalJson(t.node.open)));
    if (distinct.size > 1) {
      issues.push({
        level: "warning", family, path: `${base}/root`,
        message: accessory
          ? "Lock Screen widgets only support a whole-widget tap: only the first `open` is used"
          : "systemSmall only supports a whole-widget tap: only the first `open` is used",
      });
    }
  }
  return dedupe(issues);
}

const INLINE_SHAPE = "The one-line Lock Screen widget shows one icon and one line of text";
const INLINE_BUTTONS = "The one-line Lock Screen widget can't have buttons. Tapping it opens the app.";

/** accessoryInline: a Text, or an HStack of exactly an Icon then a Text; no `change` or `check` anywhere. */
function checkInline(root: Node, path: string, issues: ValidationIssue[]): void {
  const kids = root.type === "HStack" ? root.children : undefined;
  const ok = root.type === "Text" || (kids?.length === 2 && kids[0]!.type === "Icon" && kids[1]!.type === "Text");
  if (!ok) issues.push({ level: "error", family: "accessoryInline", path, message: INLINE_SHAPE });
  for (const t of collectNodes(root, path)) {
    if (t.node.change || t.node.check) issues.push({ level: "error", family: "accessoryInline", path: t.path, message: INLINE_BUTTONS });
  }
}

/** The content checks of `walk` that don't depend on colors (Lock Screen families skip contrast). */
function walkContent(node: Node, path: string, family: Family, issues: ValidationIssue[]): void {
  if (node.hidden) return;
  if (node.type === "Text" && node.text === undefined && node.date === undefined) {
    issues.push({ level: "error", family, path, message: "Text needs `text` or `date`" });
  }
  if (node.type === "Gauge") {
    const min = node.min ?? 0;
    const max = node.max ?? 1;
    if (node.value < min || node.value > max) {
      issues.push({ level: "warning", family, path, message: `Gauge value ${node.value} is outside ${min}…${max}` });
    }
  }
  if ("children" in node) node.children.forEach((c, i) => walkContent(c, `${path}/children/${i}`, family, issues));
}

/** Validates one resolved full screen: schema, budgets, links and contrast (screens use the system background). */
export function validateResolvedScreen(
  screen: string, layout: unknown, screenIds?: string[], trackerLists?: string[], storeIds?: string[],
): ValidationIssue[] {
  const base = `/screens/${screen}`;
  const parsed = ResolvedScreenLayout.safeParse(layout);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({ level: "error" as const, screen, path: `${base}/${i.path.join("/")}`, message: i.message }));
  }
  const l = parsed.data as ScreenLayout;
  const issues: ValidationIssue[] = [];
  const nodes = countNodes(l.root);
  if (nodes > BUDGETS.maxNodesPerScreen) {
    issues.push({ level: "error", screen, path: `${base}/root`, message: `${nodes} nodes exceeds the budget of ${BUDGETS.maxNodesPerScreen}` });
  }
  const familyIssues: ValidationIssue[] = [];
  for (const mode of ["light", "dark"] as Appearance[]) {
    const bg = l.background ? colorToHex(l.background, mode) : SCREEN_BACKGROUND[mode];
    walk(l.root, `${base}/root`, solid(bg, SCREEN_BACKGROUND[mode]), mode, "systemLarge", familyIssues);
  }
  issues.push(...familyIssues.map(({ family: _f, ...i }) => ({ ...i, screen })));
  const targets = collectNodes(l.root, `${base}/root`);
  checkLinks(targets, screenIds, issues, { screen });
  checkChecks(targets, trackerLists, issues, { screen });
  checkChanges(targets, storeIds, issues, { screen });
  return dedupe(issues);
}

const SCREEN_BACKGROUND: Record<Appearance, string> = { light: "#FFFFFF", dark: "#000000" };

interface Located { node: Node; path: string }

/** Every node in tree order with its path (used for link and placement checks). */
function collectNodes(node: Node, path: string, out: Located[] = []): Located[] {
  out.push({ node, path });
  if ("children" in node && !node.hidden) node.children.forEach((c, i) => collectNodes(c, `${path}/children/${i}`, out));
  return out;
}

function checkLinks(
  nodes: Located[], screenIds: string[] | undefined, issues: ValidationIssue[], where: { family?: Family; screen?: string },
): void {
  if (!screenIds) return;
  for (const { node, path } of nodes) {
    if (node.open && !node.hidden && !screenIds.includes(node.open.screen)) {
      issues.push({ level: "error", ...where, path: `${path}/open`, message: `opens screen "${node.open.screen}", which this widget doesn't define` });
    }
  }
}

/**
 * `check` and `open` are two different taps on one node: not allowed together. When `trackerLists` is known,
 * `check.list` must be one of them. (Check buttons are not `open` targets, so they never count for the systemSmall rule.)
 */
function checkChecks(
  nodes: Located[], trackerLists: string[] | undefined, issues: ValidationIssue[], where: { family?: Family; screen?: string },
): void {
  for (const { node, path } of nodes) {
    if (!node.check || node.hidden) continue;
    if (node.open) {
      issues.push({ level: "error", ...where, path, message: "a node can't have both `check` and `open`: pick one tap action" });
    }
    if (trackerLists && !trackerLists.includes(node.check.list)) {
      issues.push({
        level: "error", ...where, path: `${path}/check`,
        message: `checks list "${node.check.list}", which this widget doesn't define as a built-in list`,
      });
    }
  }
}

/**
 * `change` is a third tap action: not allowed together with `open` or `check`. When `storeIds` is known,
 * `change.store` must be one of them.
 */
function checkChanges(
  nodes: Located[], storeIds: string[] | undefined, issues: ValidationIssue[], where: { family?: Family; screen?: string },
): void {
  for (const { node, path } of nodes) {
    if (!node.change || node.hidden) continue;
    if (node.open) {
      issues.push({ level: "error", ...where, path, message: "a node can't have both `change` and `open`: pick one tap action" });
    }
    if (node.check) {
      issues.push({ level: "error", ...where, path, message: "a node can't have both `change` and `check`: pick one tap action" });
    }
    if (storeIds && !storeIds.includes(node.change.store)) {
      issues.push({
        level: "error", ...where, path: `${path}/change`,
        message: `changes store "${node.change.store}", which this widget doesn't define as built-in values`,
      });
    }
  }
}

type AuthoredLike = { type?: unknown; children?: unknown; open?: unknown; check?: unknown; change?: unknown };

/**
 * Publish checks of the authored `change` actions of a definition (families and screens): a node can't also have
 * `open` or `check`; `store` names a store source; a literal `item` exists in it; the operation fits the item's kind;
 * a literal `set` option exists. Bound `item`/`set` values can't be checked here: the resolver checks them per item.
 */
export function validateDefinitionChanges(definition: WidgetDefinition): ValidationIssue[] {
  const stores = new Map(definition.dataSources.filter(isStoreSource).map((ds) => [ds.id, ds.store.items]));
  const issues: ValidationIssue[] = [];
  const visit = (node: unknown, path: string, where: { family?: Family; screen?: string }) => {
    const n = node as AuthoredLike;
    if (!n || typeof n !== "object") return;
    if (n.change && typeof n.change === "object") {
      const change = n.change as { store?: unknown; item?: unknown; add?: unknown; set?: unknown; today?: unknown };
      const at = `${path}/change`;
      const error = (p: string, message: string) => issues.push({ level: "error", ...where, path: p, message });
      if (n.open) error(path, "a node can't have both `change` and `open`: pick one tap action");
      if (n.check) error(path, "a node can't have both `change` and `check`: pick one tap action");
      const items = typeof change.store === "string" ? stores.get(change.store) : undefined;
      if (!items) {
        error(at, `changes store "${String(change.store)}", which this widget doesn't define as built-in values`);
      } else if (typeof change.item === "string" && !BINDING_RE.test(change.item)) {
        const item = items.find((i) => i.id === change.item);
        if (!item) error(at, `changes item "${change.item}", which store "${String(change.store)}" doesn't have`);
        else checkOperation(item, change, at, error);
      }
    }
    if (Array.isArray(n.children)) n.children.forEach((c, i) => visit(c, `${path}/children/${i}`, where));
  };
  for (const family of Object.keys(definition.families) as Family[]) {
    visit(definition.families[family]?.root, `/families/${family}/root`, { family });
  }
  for (const [id, layout] of Object.entries(definition.screens ?? {})) visit(layout.root, `/screens/${id}/root`, { screen: id });
  return dedupe(issues);
}

function checkOperation(
  item: StoreItem, change: { add?: unknown; set?: unknown; today?: unknown }, path: string, error: (path: string, message: string) => void,
): void {
  if (change.add !== undefined) {
    if (item.kind !== "count") error(path, `can't add to "${item.id}": it is a ${item.kind} item and only count items take \`add\``);
  } else if (change.today !== undefined) {
    if (item.kind !== "date") error(path, `can't set "${item.id}" to today: it is a ${item.kind} item and only date items take \`today\``);
  } else if (change.set === null) {
    if (item.kind === "count") error(path, `can't clear "${item.id}": it is a count item (clear takes a choice or date item)`);
  } else if (typeof change.set === "string") {
    if (item.kind !== "choice") {
      error(path, `can't set "${item.id}" to an option: it is a ${item.kind} item and only choice items take an option id`);
    } else if (!BINDING_RE.test(change.set) && !item.options.some((o) => o.id === change.set)) {
      error(path, `sets option "${change.set}", which "${item.id}" doesn't have`);
    }
  }
}

function solid(hex: string, fallback: string): string {
  return alpha(hex) < 1 ? fallback : hex.slice(0, 7);
}

function walk(node: Node, path: string, bg: string, mode: Appearance, family: Family, issues: ValidationIssue[]): void {
  if (node.hidden) return;
  const here = node.background ? solid(colorToHex(node.background, mode), bg) : bg;

  if (node.type === "Text") {
    if (node.text === undefined && node.date === undefined) {
      issues.push({ level: "error", family, path, message: "Text needs `text` or `date`" });
    }
    checkContrast(node.color ?? "primary", here, textSize(node.font), node.weight, path, mode, family, issues);
  }
  if (node.type === "Icon") {
    checkContrast(node.color ?? "primary", here, node.size ?? 17, node.weight, path, mode, family, issues);
  }
  if (node.type === "Gauge") {
    const min = node.min ?? 0;
    const max = node.max ?? 1;
    if (node.value < min || node.value > max) {
      issues.push({ level: "warning", family, path, message: `Gauge value ${node.value} is outside ${min}…${max}` });
    }
  }

  if ("children" in node) {
    let layerBg = here;
    node.children.forEach((child, i) => {
      walk(child, `${path}/children/${i}`, layerBg, mode, family, issues);
      // In a ZStack, a filled shape acts as the background of the siblings drawn after it.
      if (node.type === "ZStack" && isShape(child) && child.fill && !child.hidden) {
        const fill = solid(colorToHex(child.fill, mode), layerBg);
        const opacity = typeof child.opacity === "number" ? Math.min(1, Math.max(0, child.opacity)) : 1;
        layerBg = opacity < 1 ? mix(fill, layerBg, opacity) : fill;
      }
    });
  }
}

/** `top` drawn at `opacity` over the opaque `under` (both `#RRGGBB`). */
function mix(top: string, under: string, opacity: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(ch(top, i) * opacity + ch(under, i) * (1 - opacity)).toString(16).padStart(2, "0")).join("");
}

function isShape(n: Node): n is Extract<Node, { type: "Rectangle" | "RoundedRectangle" | "Circle" | "Capsule" }> {
  return n.type === "Rectangle" || n.type === "RoundedRectangle" || n.type === "Circle" || n.type === "Capsule";
}

function textSize(font: string | number | undefined): number {
  if (typeof font === "number") return font;
  if (font && font in TEXT_STYLE_SIZES) return TEXT_STYLE_SIZES[font as keyof typeof TEXT_STYLE_SIZES];
  return TEXT_STYLE_SIZES.body;
}

function checkContrast(
  fg: Color, bg: string, size: number, weight: string | undefined,
  path: string, mode: Appearance, family: Family, issues: ValidationIssue[],
): void {
  const fgHex = colorToHex(fg, mode);
  if (alpha(fgHex) < 1) return;
  const bold = weight === "semibold" || weight === "bold" || weight === "heavy" || weight === "black";
  const large = size >= 18 || (bold && size >= 14);
  const required = large ? 3 : 4.5;
  const ratio = contrastRatio(fgHex.slice(0, 7), bg);
  if (ratio < required) {
    issues.push({
      level: "warning",
      family,
      path,
      message: `low contrast in ${mode} mode: ${ratio.toFixed(2)}:1 (needs ${required}:1)`,
    });
  }
}

function dedupe(issues: ValidationIssue[]): ValidationIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.level}|${i.path}|${i.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
