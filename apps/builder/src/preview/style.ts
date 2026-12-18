// Pure helpers that translate schema values into CSS. No React here, so they are unit-testable.
import {
  colorToCss,
  colorToHex,
  TEXT_STYLE_SIZES,
  type Alignment,
  type Appearance,
  type Color,
  type Frame,
  type FontDesign,
  type FontWeight,
  type Padding,
} from "@widgfred/schema";
import type { CSSProperties } from "react";

/** "row" = inside an HStack, "column" = inside a VStack, "stack" = inside a ZStack or the widget root. */
export type Axis = "row" | "column" | "stack";

export const FONT_WEIGHTS: Record<FontWeight, number> = {
  ultraLight: 100, thin: 200, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800, black: 900,
};

export const FONT_FAMILIES: Record<FontDesign, string> = {
  default: "system-ui, -apple-system, 'SF Pro Text', 'Helvetica Neue', sans-serif",
  rounded: "ui-rounded, 'SF Pro Rounded', system-ui, sans-serif",
  monospaced: "ui-monospace, 'SF Mono', Menlo, monospace",
  serif: "ui-serif, 'New York', Georgia, serif",
};

export function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export function fontSizeOf(font: unknown): number {
  if (typeof font === "number") return font;
  if (typeof font === "string" && font in TEXT_STYLE_SIZES) return TEXT_STYLE_SIZES[font as keyof typeof TEXT_STYLE_SIZES];
  return TEXT_STYLE_SIZES.body;
}

/** Text styles carry a default weight in iOS: headline is semibold. */
export function fontWeightOf(font: unknown, weight: unknown): number {
  if (typeof weight === "string" && weight in FONT_WEIGHTS) return FONT_WEIGHTS[weight as FontWeight];
  return font === "headline" ? 600 : 400;
}

export function paddingCss(p: Padding | undefined): CSSProperties {
  if (p === undefined || p === null) return {};
  if (typeof p === "number") return { padding: p };
  if (typeof p !== "object") return {};
  const top = p.top ?? p.vertical ?? 0;
  const bottom = p.bottom ?? p.vertical ?? 0;
  const left = p.leading ?? p.horizontal ?? 0;
  const right = p.trailing ?? p.horizontal ?? 0;
  return { padding: `${top}px ${right}px ${bottom}px ${left}px` };
}

type Pos = "flex-start" | "center" | "flex-end";

/** [horizontal, vertical] placement for an alignment. */
export function alignmentParts(a: Alignment | undefined): [Pos, Pos] {
  switch (a) {
    case "leading": return ["flex-start", "center"];
    case "trailing": return ["flex-end", "center"];
    case "top": return ["center", "flex-start"];
    case "bottom": return ["center", "flex-end"];
    case "topLeading": return ["flex-start", "flex-start"];
    case "topTrailing": return ["flex-end", "flex-start"];
    case "bottomLeading": return ["flex-start", "flex-end"];
    case "bottomTrailing": return ["flex-end", "flex-end"];
    default: return ["center", "center"];
  }
}

export function hAlignToFlex(a: unknown): Pos {
  return a === "leading" ? "flex-start" : a === "trailing" ? "flex-end" : "center";
}
export function vAlignToFlex(a: unknown): Pos {
  return a === "top" ? "flex-start" : a === "bottom" ? "flex-end" : "center";
}

/** SVG/Canvas cannot paint a CSS gradient, so gradients collapse to their first stop. */
export function solidCss(c: Color | undefined, mode: Appearance, fallback: Color = "primary"): string {
  const color = c ?? fallback;
  if (typeof color === "object" && "gradient" in color) return colorToCss(color.colors[0]!, mode);
  return colorToCss(color, mode);
}

export function cssColor(c: Color | undefined, mode: Appearance): string | undefined {
  return c === undefined ? undefined : colorToCss(c, mode);
}

export function hasFrame(f: Frame | undefined): f is Frame {
  return !!f && typeof f === "object" && Object.values(f).some((v) => v !== undefined);
}

/** Which axes of a frame stretch to fill the parent (`maxWidth/maxHeight: "infinity"`). */
export function frameStretch(f: Frame | undefined): { w: boolean; h: boolean } {
  return {
    w: !!f && f.width === undefined && f.maxWidth === "infinity",
    h: !!f && f.height === undefined && f.maxHeight === "infinity",
  };
}

/**
 * Sizing of a node (or of its frame wrapper) as a child of a stack.
 * `flexW` / `flexH`: the node wants to take all the room offered on that axis.
 * `basis0`: split free space equally (Spacer, shapes) instead of adding it to the natural size.
 */
export function flexItemStyle(axis: Axis, flexW: boolean, flexH: boolean, basis0 = false): CSSProperties {
  const s: CSSProperties = {};
  const grow = basis0 ? "1 1 0px" : "1 1 auto";
  if (axis === "row") {
    if (flexW) { s.flex = grow; s.minWidth = 0; }
    if (flexH) s.alignSelf = "stretch";
  } else if (axis === "column") {
    if (flexH) { s.flex = grow; s.minHeight = 0; }
    if (flexW) s.alignSelf = "stretch";
  } else {
    // ZStack / root: every child sits in the same grid cell.
    s.gridArea = "1 / 1";
    if (flexW) s.justifySelf = "stretch";
    if (flexH) s.alignSelf = "stretch";
  }
  return s;
}

/** Fixed/min/max dimensions of a frame (the stretch part is handled by flexItemStyle). */
export function frameDimensions(f: Frame): CSSProperties {
  const s: CSSProperties = {};
  const set = (k: "width" | "height" | "minWidth" | "minHeight" | "maxWidth" | "maxHeight", v: unknown) => {
    const n = num(v);
    if (n !== undefined) s[k] = n;
  };
  set("width", f.width);
  set("height", f.height);
  set("minWidth", f.minWidth);
  set("minHeight", f.minHeight);
  set("maxWidth", f.maxWidth);
  set("maxHeight", f.maxHeight);
  if (f.width !== undefined) s.flexShrink = 0;
  return s;
}

/** Side length used by circular gauges: the smaller explicit frame side, else a default. */
export function squareSize(f: Frame | undefined, fallback: number): number {
  const sizes = [num(f?.width), num(f?.height)].filter((v): v is number => v !== undefined);
  return sizes.length ? Math.min(...sizes) : fallback;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function gaugeFraction(value: unknown, min: unknown, max: unknown): number {
  const v = num(value) ?? 0;
  const lo = num(min) ?? 0;
  const hi = num(max) ?? 1;
  return hi === lo ? 0 : clamp01((v - lo) / (hi - lo));
}

/** Solid hex for SVG attributes that cannot take rgba(): returns #RRGGBB plus the alpha separately. */
export function svgPaint(c: Color | undefined, mode: Appearance, fallback: Color): { fill: string; opacity: number } {
  const color = c ?? fallback;
  const solid = typeof color === "object" && "gradient" in color ? color.colors[0]! : color;
  const hex = colorToHex(solid, mode);
  return { fill: hex.slice(0, 7), opacity: hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1 };
}
