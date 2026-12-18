import type { Color, ColorLiteral, SemanticColor } from "./types.ts";

export type Appearance = "light" | "dark";

/** Approximate iOS system colors, used by the web preview and the contrast check. */
export const SEMANTIC_COLORS: Record<SemanticColor, { light: string; dark: string }> = {
  primary: { light: "#000000", dark: "#FFFFFF" },
  // label colors are translucent on iOS; these are their values over the widget background
  secondary: { light: "#8A8A8E", dark: "#98989D" },
  tertiary: { light: "#C4C4C7", dark: "#5A5A5F" },
  accent: { light: "#007AFF", dark: "#0A84FF" },
  white: { light: "#FFFFFF", dark: "#FFFFFF" },
  black: { light: "#000000", dark: "#000000" },
  clear: { light: "#00000000", dark: "#00000000" },
  red: { light: "#FF3B30", dark: "#FF453A" },
  orange: { light: "#FF9500", dark: "#FF9F0A" },
  yellow: { light: "#FFCC00", dark: "#FFD60A" },
  green: { light: "#34C759", dark: "#30D158" },
  mint: { light: "#00C7BE", dark: "#63E6E2" },
  teal: { light: "#30B0C7", dark: "#40C8E0" },
  cyan: { light: "#32ADE6", dark: "#64D2FF" },
  blue: { light: "#007AFF", dark: "#0A84FF" },
  indigo: { light: "#5856D6", dark: "#5E5CE6" },
  purple: { light: "#AF52DE", dark: "#BF5AF2" },
  pink: { light: "#FF2D55", dark: "#FF375F" },
  brown: { light: "#A2845E", dark: "#AC8E68" },
  gray: { light: "#8E8E93", dark: "#8E8E93" },
};

/** Default widget container background per appearance. */
export const WIDGET_BACKGROUND: Record<Appearance, string> = { light: "#FFFFFF", dark: "#1C1C1E" };

export function literalToHex(c: ColorLiteral, mode: Appearance): string {
  if (c.startsWith("#")) return c.toUpperCase();
  const s = SEMANTIC_COLORS[c as SemanticColor];
  return s ? s[mode] : "#000000";
}

/** Resolve any Color to a single solid hex for the given appearance (gradients → first stop). */
export function colorToHex(c: Color, mode: Appearance): string {
  if (typeof c === "string") return literalToHex(c, mode);
  if ("gradient" in c) return literalToHex(c.colors[0]!, mode);
  return literalToHex(c[mode], mode);
}

/** CSS value for the web preview. */
export function colorToCss(c: Color, mode: Appearance): string {
  if (typeof c === "string") return hexToCss(literalToHex(c, mode));
  if ("gradient" in c) {
    const angle = c.angle ?? 180;
    return `linear-gradient(${angle}deg, ${c.colors.map((x) => hexToCss(literalToHex(x, mode))).join(", ")})`;
  }
  return hexToCss(literalToHex(c[mode], mode));
}

function hexToCss(hex: string): string {
  if (hex.length === 9) {
    const a = parseInt(hex.slice(7, 9), 16) / 255;
    const [r, g, b] = rgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
  }
  return hex;
}

export function alpha(hex: string): number {
  return hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1;
}

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two opaque hex colors. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
