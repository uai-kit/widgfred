import { alpha, colorToHex, contrastRatio, WIDGET_BACKGROUND, type Appearance } from "./colors.ts";
import { TEXT_STYLE_SIZES } from "./families.ts";
import { ResolvedFamilyLayout } from "./node.ts";
import type { Color, Family, FamilyLayout, Node, ValidationIssue } from "./types.ts";

export const BUDGETS = {
  maxNodesPerFamily: 400,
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
export function validateResolvedLayout(family: Family, layout: unknown): ValidationIssue[] {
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

  for (const mode of ["light", "dark"] as Appearance[]) {
    const bg = l.background ? colorToHex(l.background, mode) : WIDGET_BACKGROUND[mode];
    walk(l.root, `${base}/root`, solid(bg, WIDGET_BACKGROUND[mode]), mode, family, issues);
  }
  return dedupe(issues);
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
        layerBg = solid(colorToHex(child.fill, mode), layerBg);
      }
    });
  }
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
