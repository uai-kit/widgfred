// Pure React renderer of a resolved Snapshot node tree with SwiftUI-like layout semantics.
// Every node's outermost element carries `data-path` (JSON pointer into the definition) so the
// canvas can map clicks back to the layer tree.
import { colorToCss, type Appearance, type Color, type Node, type OpenAction } from "@widgfred/schema";
import { createContext, useContext, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { formatDateStyle } from "../lib/dateFormat.ts";
import { ICON_COMPONENTS } from "./icons.ts";
import { useNow } from "./live.ts";
import {
  alignmentParts,
  cssColor,
  FONT_FAMILIES,
  flexItemStyle,
  fontSizeOf,
  fontWeightOf,
  frameDimensions,
  frameStretch,
  gaugeFraction,
  hAlignToFlex,
  hasFrame,
  num,
  paddingCss,
  solidCss,
  squareSize,
  svgPaint,
  vAlignToFlex,
  type Axis,
} from "./style.ts";

export interface PreviewContextValue {
  appearance: Appearance;
  /** Path of the node highlighted as selected. */
  selectedPath?: string;
  /** Debug mode: outline `privacy` nodes. */
  debug?: boolean;
  locale?: string;
  timeZone?: string;
  /** Changes whenever the available space changes, so minScale re-measures. */
  layoutKey?: string;
}

export const PreviewContext = createContext<PreviewContextValue>({ appearance: "light" });

const FLEXIBLE = new Set(["Spacer", "Chart", "Heatmap", "Rectangle", "RoundedRectangle", "Circle", "Capsule"]);
const SHAPES = new Set(["Rectangle", "RoundedRectangle", "Circle", "Capsule"]);
const ACCENT = "#3b6cf6";

/** The `open` action of the closest node under a click target (nodes with `open` carry `data-open`). */
export function openActionOf(target: EventTarget | null): OpenAction | undefined {
  const el = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-open]");
  if (!el?.dataset.open) return undefined;
  try {
    const o = JSON.parse(el.dataset.open) as OpenAction;
    return typeof o?.screen === "string" ? o : undefined;
  } catch {
    return undefined;
  }
}

const gridPos = (v: string) => (v === "flex-start" ? "start" : v === "flex-end" ? "end" : "center");

export function NodeView({ node, path, axis }: { node: Node; path: string; axis: Axis }): ReactNode {
  const ctx = useContext(PreviewContext);
  if (!node || typeof node !== "object" || typeof node.type !== "string") return null;
  if (node.hidden === true) return <span data-path={path} hidden />;

  const type = node.type;
  const frame = hasFrame(node.frame) ? node.frame : undefined;
  const stretch = frameStretch(frame);
  const flexible = FLEXIBLE.has(type);
  const isBar = type === "Progress" || (node.type === "Gauge" && node.style === "linear");

  // How this node wants to grow inside its parent.
  let flexW = stretch.w;
  let flexH = stretch.h;
  if (type === "Spacer") {
    flexW = axis === "row";
    flexH = axis === "column";
  } else if (flexible) {
    flexW ||= frame?.width === undefined;
    flexH ||= frame?.height === undefined;
  } else if (isBar) {
    flexW ||= frame?.width === undefined;
  } else if (type === "HStack" || type === "VStack" || type === "ZStack") {
    // As in SwiftUI, a stack holding a Spacer (here or in a nested stack) grows along that axis in its parent too.
    flexW ||= frame?.width === undefined && flexibleAlong(node, "row");
    flexH ||= frame?.height === undefined && flexibleAlong(node, "column");
  } else if (type === "ScrollView") {
    // A scroll view takes all the room it is given and scrolls inside it.
    flexW = true;
    flexH = true;
  }
  const item = flexItemStyle(axis, flexW, flexH, flexible);

  // Decoration: background, clipping, opacity, selection and debug outlines.
  const cornerRadius = num(node.cornerRadius);
  const decor: CSSProperties = {
    background: cssColor(node.background, ctx.appearance),
    borderRadius: cornerRadius,
    overflow: cornerRadius ? "hidden" : undefined,
    opacity: num(node.opacity),
  };
  if (ctx.debug && node.privacy === true) {
    decor.outline = "1.5px dashed #c026d3";
    decor.outlineOffset = -1;
  }
  if (ctx.selectedPath === path) {
    decor.outline = `2px solid ${ACCENT}`;
    decor.outlineOffset = -2;
  }

  const [inner, innerStyle] = renderContent(node, path, axis, ctx);
  const pad = paddingCss(node.padding);
  const dataProps = {
    "data-path": path,
    "data-type": type,
    "data-open": node.open ? JSON.stringify(node.open) : undefined,
    // A check button does nothing in the preview, but shows what the data says: checked or not.
    "data-check": node.check ? JSON.stringify({ list: node.check.list, item: node.check.item }) : undefined,
    "data-check-done": node.check ? String(node.check.done === true) : undefined,
    // Same for a change button: it shows what the data says (its label) and does nothing when tapped. Only `open` acts.
    "data-change": node.change ? JSON.stringify({ store: node.change.store, item: node.change.item }) : undefined,
    "data-change-label": node.change?.label,
    "data-privacy": node.privacy === true ? "true" : undefined,
    title: ctx.debug && node.privacy === true ? "privacy: redacted on the Lock Screen" : undefined,
  };

  if (!frame) {
    return (
      <div {...dataProps} style={{ ...item, ...decor, ...pad, ...innerStyle, ...shapeOverride(node, decor, innerStyle) }}>
        {inner}
      </div>
    );
  }

  // A frame is its own box: padding goes inside it, background/clip/opacity outside it.
  const [h, v] = alignmentParts(frame.alignment);
  // As in SwiftUI, a stack holding a Spacer (directly or in a nested stack) is flexible along that axis, so it fills
  // the frame instead of hugging its content. The frame box is a row: `flex` grows the width, `stretch` the height.
  const grow: CSSProperties = {
    ...(flexibleAlong(node, "row") ? { flex: "1 1 auto" } : {}),
    ...(flexibleAlong(node, "column") ? { alignSelf: "stretch" } : {}),
  };
  return (
    <div
      {...dataProps}
      style={{
        display: "flex",
        alignItems: v,
        justifyContent: h,
        ...frameDimensions(frame),
        ...item,
        ...decor,
        ...shapeOverride(node, decor, innerStyle),
      }}
    >
      <div
        style={{
          minWidth: 0,
          minHeight: 0,
          ...pad,
          ...innerStyle,
          background: undefined,
          ...grow,
          ...(flexible ? { flex: "1 1 auto", alignSelf: "stretch" } : {}),
        }}
      >
        {inner}
      </div>
    </div>
  );
}

/**
 * A stack that grows along `axis` because a visible child does, as in SwiftUI: a Spacer along the stack's own axis, a
 * shape/chart/heatmap without a fixed size on that axis, a child framed to `infinity` on it, or a nested stack that does.
 */
function flexibleAlong(node: Node, axis: "row" | "column", depth = 0): boolean {
  if (depth > 8 || !node || node.hidden === true) return false;
  if (node.type !== "HStack" && node.type !== "VStack" && node.type !== "ZStack") return false;
  const own = (node.type === "HStack" && axis === "row") || (node.type === "VStack" && axis === "column");
  if (!Array.isArray(node.children)) return false;
  return node.children.some((c) => c && c.hidden !== true && childFlexible(c, axis, own, depth));
}

function childFlexible(c: Node, axis: "row" | "column", own: boolean, depth: number): boolean {
  const f = hasFrame(c.frame) ? c.frame : undefined;
  const fixed = axis === "row" ? f?.width !== undefined : f?.height !== undefined;
  if (fixed) return false;
  if ((axis === "row" ? f?.maxWidth : f?.maxHeight) === "infinity") return true;
  if (c.type === "Spacer") return own;
  if (FLEXIBLE.has(c.type)) return true;
  return flexibleAlong(c, axis, depth + 1);
}

/** A shape's own fill wins over the common `background` modifier. */
function shapeOverride(node: Node, decor: CSSProperties, inner: CSSProperties): CSSProperties {
  if (!SHAPES.has(node.type)) return {};
  return { background: inner.background ?? decor.background, borderRadius: decor.borderRadius ?? inner.borderRadius };
}

function renderChildren(children: unknown, path: string, axis: Axis): ReactNode {
  if (!Array.isArray(children)) return null;
  return children.map((child, i) => <NodeView key={i} node={child as Node} path={`${path}/children/${i}`} axis={axis} />);
}

function renderContent(node: Node, path: string, axis: Axis, ctx: PreviewContextValue): [ReactNode, CSSProperties] {
  const mode = ctx.appearance;
  switch (node.type) {
    case "VStack":
      return [
        renderChildren(node.children, path, "column"),
        { display: "flex", flexDirection: "column", alignItems: hAlignToFlex(node.align), gap: num(node.spacing) ?? 8 },
      ];
    case "HStack":
      return [
        renderChildren(node.children, path, "row"),
        { display: "flex", flexDirection: "row", alignItems: vAlignToFlex(node.align), gap: num(node.spacing) ?? 8 },
      ];
    case "ScrollView":
      return [
        renderChildren(node.children, path, "column"),
        {
          display: "flex", flexDirection: "column", alignItems: hAlignToFlex(node.align), gap: num(node.spacing) ?? 8,
          overflowY: "auto", minHeight: 0,
        },
      ];
    case "ZStack": {
      const [h, v] = alignmentParts(node.align);
      return [
        renderChildren(node.children, path, "stack"),
        { display: "grid", justifyItems: gridPos(h), alignItems: gridPos(v) },
      ];
    }
    case "Spacer": {
      const min = num(node.minLength) ?? 0;
      return [null, axis === "row" ? { minWidth: min } : axis === "column" ? { minHeight: min } : {}];
    }
    case "Divider": {
      const bg = solidCss(node.color, mode, "tertiary");
      const horizontal = axis !== "row";
      return [
        null,
        horizontal
          ? { height: 1, background: bg, alignSelf: "stretch", justifySelf: "stretch", flexShrink: 0 }
          : { width: 1, background: bg, alignSelf: "stretch", flexShrink: 0 },
      ];
    }
    case "Text": {
      // SwiftUI gives the least flexible text its full width first, so in a row a short value ("1525") stays whole and
      // the long title next to it truncates. Approximation: short text in a row shrinks very little, so a longer
      // neighbour gives way first, yet a row of short labels can still compress to fit.
      const shrink = axis === "row" ? { flexShrink: String(node.text ?? "").length <= 12 ? 0.02 : 1 } : {};
      return [<TextContent node={node} />, { ...textStyle(node, mode), ...shrink }];
    }
    case "Icon": {
      const Icon = ICON_COMPONENTS[node.name];
      const size = num(node.size) ?? 17;
      const style: CSSProperties = { display: "inline-flex", flexShrink: 0, color: solidCss(node.color, mode), lineHeight: 0 };
      if (!Icon) {
        return [<span title={`Unknown icon: ${String(node.name)}`} style={{ fontSize: size * 0.8 }}>?</span>, style];
      }
      return [<Icon size={size} strokeWidth={iconStroke(node.weight)} aria-hidden />, style];
    }
    case "Gauge":
      return [<GaugeContent node={node} />, node.style === "linear" ? { minWidth: 48 } : { flexShrink: 0 }];
    case "Progress":
      return [<ProgressContent node={node} />, { minWidth: 48 }];
    case "Chart":
      return [<ChartContent node={node} />, { display: "flex", flexDirection: "column", minWidth: 40, minHeight: 24 }];
    case "Heatmap":
      return [<HeatmapContent node={node} />, { display: "flex", flexDirection: "column", minWidth: 24, minHeight: 16 }];
    case "Rectangle":
    case "RoundedRectangle":
    case "Circle":
    case "Capsule": {
      const radius =
        node.type === "Rectangle" ? 0 : node.type === "Circle" ? "50%" : node.type === "Capsule" ? 9999 : num(node.radius) ?? 8;
      return [
        null,
        {
          background: colorToCss(node.fill ?? "primary", mode),
          borderRadius: node.cornerRadius === undefined ? radius : undefined,
          minWidth: 0,
          minHeight: 0,
          ...(node.type === "Circle" && !node.frame ? { aspectRatio: "1 / 1" } : {}),
        },
      ];
    }
    default:
      return [null, {}];
  }
}

// ---------------------------------------------------------------------------------------------- Text

/** Inheritable text properties live on the node's box; size and line clamping live on the inner span. */
function textStyle(node: Extract<Node, { type: "Text" }>, mode: Appearance): CSSProperties {
  const s: CSSProperties = {
    fontWeight: fontWeightOf(node.font, node.weight),
    fontFamily: FONT_FAMILIES[node.design ?? "default"] ?? FONT_FAMILIES.default,
    color: solidCss(node.color, mode),
    lineHeight: 1.2,
    minWidth: 0,
    // A start-aligned column sizes items to fit-content, which a long word ("$44,457.44") pushes past the column;
    // capping the box lets minScale see the overflow and shrink, like SwiftUI's proposed width.
    maxWidth: "100%",
    overflowWrap: "break-word",
    textAlign: node.multilineAlign === "center" ? "center" : node.multilineAlign === "trailing" ? "right" : "left",
  };
  if (node.monospacedDigit) s.fontVariantNumeric = "tabular-nums";
  return s;
}

function iconStroke(weight: unknown): number {
  switch (weight) {
    case "ultraLight": return 0.75;
    case "thin": return 1;
    case "light": return 1.5;
    case "medium": return 2.25;
    case "semibold": return 2.5;
    case "bold": return 2.75;
    case "heavy": return 3;
    case "black": return 3.25;
    default: return 2;
  }
}

/** minScale: shrink the font until the text fits, but never below `minScale` × its size. */
function useMinScale(ref: RefObject<HTMLSpanElement | null>, base: number, minScale: number | undefined, key: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.fontSize = `${base}px`;
    if (!minScale || minScale >= 1) return;
    const overflows = () => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    let scale = 1;
    while (scale > minScale && overflows()) {
      scale = Math.max(minScale, scale - 0.04);
      el.style.fontSize = `${base * scale}px`;
    }
  }, [ref, base, minScale, key]);
}

function TextContent({ node }: { node: Extract<Node, { type: "Text" }> }): ReactNode {
  const ctx = useContext(PreviewContext);
  if (node.date !== undefined && node.date !== "") return <DateText node={node} ctx={ctx} />;
  return <FitText node={node} ctx={ctx}>{node.text === undefined ? "" : String(node.text)}</FitText>;
}

function DateText({ node, ctx }: { node: Extract<Node, { type: "Text" }>; ctx: PreviewContextValue }): ReactNode {
  const now = useNow();
  const text = formatDateStyle(node.dateStyle, node.date, now, { locale: ctx.locale, timeZone: ctx.timeZone });
  return <FitText node={node} ctx={ctx}>{text}</FitText>;
}

/**
 * The text element has its box styles on the NodeView wrapper; this inner span only exists to
 * measure overflow for minScale, and renders nothing special otherwise.
 */
function FitText({ node, ctx, children }: { node: Extract<Node, { type: "Text" }>; ctx: PreviewContextValue; children: string }): ReactNode {
  const ref = useRef<HTMLSpanElement>(null);
  const base = fontSizeOf(node.font);
  useMinScale(ref, base, num(node.minScale), `${children}|${ctx.layoutKey ?? ""}|${node.lineLimit ?? ""}`);
  return <span ref={ref} style={fitStyle(node)}>{children}</span>;
}

function fitStyle(node: Extract<Node, { type: "Text" }>): CSSProperties {
  // The span carries the font size (so it can shrink) and clips like the parent's line clamp.
  const lines = num(node.lineLimit);
  return {
    fontSize: fontSizeOf(node.font),
    display: lines ? "-webkit-box" : "block",
    WebkitLineClamp: lines && lines >= 1 ? lines : undefined,
    WebkitBoxOrient: lines ? "vertical" : undefined,
    overflow: lines ? "hidden" : undefined,
  };
}

// ---------------------------------------------------------------------------------- Gauge / Progress

const GAUGE_START = 135;
const GAUGE_SWEEP = 270;

function arcPoint(angleDeg: number, r = 40): [number, number] {
  const a = (angleDeg * Math.PI) / 180;
  return [50 + r * Math.cos(a), 50 + r * Math.sin(a)];
}

export function arcPath(fraction: number): string {
  const sweep = GAUGE_SWEEP * fraction;
  const [x0, y0] = arcPoint(GAUGE_START);
  const [x1, y1] = arcPoint(GAUGE_START + sweep);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A 40 40 0 ${sweep > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function GaugeContent({ node }: { node: Extract<Node, { type: "Gauge" }> }): ReactNode {
  const { appearance: mode } = useContext(PreviewContext);
  const fraction = gaugeFraction(node.value, node.min, node.max);
  const paint = svgPaint(node.color, mode, "accent");
  const textColor = solidCss(undefined, mode, "primary");
  const secondary = solidCss(undefined, mode, "secondary");

  if (node.style === "linear") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 3, width: "100%" }}>
        {(node.label || node.currentValueLabel) && (
          <div style={{ display: "flex", justifyContent: "space-between", gap: 6, fontSize: 11, lineHeight: 1.2, color: secondary }}>
            <span>{node.label}</span>
            <span style={{ color: textColor, fontWeight: 600 }}>{node.currentValueLabel}</span>
          </div>
        )}
        <Bar fraction={fraction} paint={paint} />
      </div>
    );
  }

  const size = squareSize(node.frame, 52);
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
      <div style={{ position: "relative", width: size, height: size }}>
        <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
          <path d={arcPath(1)} fill="none" stroke={paint.fill} strokeOpacity={0.2 * paint.opacity} strokeWidth={11} strokeLinecap="round" />
          {fraction > 0 && (
            <path d={arcPath(fraction)} fill="none" stroke={paint.fill} strokeOpacity={paint.opacity} strokeWidth={11} strokeLinecap="round" />
          )}
        </svg>
        {node.currentValueLabel !== undefined && (
          <div
            style={{
              position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: Math.max(9, size * 0.27), fontWeight: 600, color: textColor, lineHeight: 1,
            }}
          >
            {node.currentValueLabel}
          </div>
        )}
      </div>
      {node.label && <div style={{ fontSize: 10, lineHeight: 1.2, color: secondary }}>{node.label}</div>}
    </div>
  );
}

function Bar({ fraction, paint }: { fraction: number; paint: { fill: string; opacity: number } }): ReactNode {
  return (
    <div style={{ position: "relative", height: 6, borderRadius: 3, overflow: "hidden", width: "100%" }}>
      <div style={{ position: "absolute", inset: 0, background: paint.fill, opacity: 0.2 * paint.opacity }} />
      <div style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: `${fraction * 100}%`, background: paint.fill, opacity: paint.opacity, borderRadius: 3 }} />
    </div>
  );
}

function ProgressContent({ node }: { node: Extract<Node, { type: "Progress" }> }): ReactNode {
  const { appearance: mode } = useContext(PreviewContext);
  const fraction = gaugeFraction(node.value, 0, 1);
  const paint = svgPaint(node.color, mode, "accent");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, width: "100%" }}>
      {node.label && <div style={{ fontSize: 11, lineHeight: 1.2, color: solidCss(undefined, mode, "secondary") }}>{node.label}</div>}
      <Bar fraction={fraction} paint={paint} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ Chart

export interface ChartGeometry {
  bars: { x: number; y: number; w: number; h: number }[];
  line: string;
  area: string;
  baseline: number;
}

/** Geometry in a 100×50 box. Exported for tests. */
export function chartGeometry(points: { x: string; y: number }[]): ChartGeometry {
  const W = 100, H = 50, PAD = 3;
  const n = points.length;
  const ys = points.map((p) => p.y);
  const lo = Math.min(0, ...ys);
  const hi = Math.max(0, ...ys);
  const span = hi - lo || 1;
  const yOf = (v: number) => H - PAD - ((v - lo) / span) * (H - 2 * PAD);
  const baseline = yOf(0);
  const slot = W / Math.max(n, 1);
  const bars = points.map((p, i) => {
    const y = yOf(p.y);
    return { x: i * slot + slot * 0.2, y: Math.min(y, baseline), w: slot * 0.6, h: Math.max(Math.abs(baseline - y), 0.6) };
  });
  const coords = points.map((p, i) => [(i + 0.5) * slot, yOf(p.y)] as const);
  const line = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const area = coords.length
    ? `${line} L ${coords[coords.length - 1]![0].toFixed(2)} ${baseline.toFixed(2)} L ${coords[0]![0].toFixed(2)} ${baseline.toFixed(2)} Z`
    : "";
  return { bars, line, area, baseline };
}

function ChartContent({ node }: { node: Extract<Node, { type: "Chart" }> }): ReactNode {
  const { appearance: mode } = useContext(PreviewContext);
  const points = Array.isArray(node.data)
    ? node.data.filter((p) => p && typeof p === "object" && typeof (p as { y: unknown }).y === "number").map((p) => ({ x: String(p.x), y: p.y }))
    : [];
  const paint = svgPaint(node.color, mode, "accent");
  const secondary = solidCss(undefined, mode, "secondary");
  if (points.length === 0) {
    return <div style={{ margin: "auto", fontSize: 10, color: secondary }}>No data</div>;
  }
  const g = chartGeometry(points);
  const step = Math.ceil(points.length / 7);
  return (
    <>
      <svg viewBox="0 0 100 50" preserveAspectRatio="none" style={{ flex: "1 1 0px", width: "100%", minHeight: 0, overflow: "visible" }} aria-hidden>
        {node.chart === "bar" &&
          g.bars.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx={1} fill={paint.fill} opacity={paint.opacity} />)}
        {node.chart === "area" && <path d={g.area} fill={paint.fill} opacity={0.25 * paint.opacity} />}
        {(node.chart === "line" || node.chart === "area") && (
          <path d={g.line} fill="none" stroke={paint.fill} strokeOpacity={paint.opacity} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        )}
        {node.showAxis === true && (
          <line x1={0} x2={100} y1={g.baseline} y2={g.baseline} stroke={secondary} strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.5} />
        )}
      </svg>
      {node.showAxis === true && (
        <div style={{ display: "flex", fontSize: 9, lineHeight: 1.3, color: secondary, marginTop: 2 }}>
          {points.map((p, i) => (
            <div key={i} style={{ flex: 1, textAlign: "center", whiteSpace: "nowrap", overflow: "visible", minWidth: 0 }}>
              {i % step === 0 ? p.x : ""}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------- Heatmap

/** A cell is this many units wide in the svg; the gap is `spacing` units. The svg then scales to fit its box. */
export const HEATMAP_CELL = 10;

export interface HeatmapGeometry {
  rows: number;
  cols: number;
  /** viewBox size: cols*(cell+gap)-gap by rows*(cell+gap)-gap. */
  width: number;
  height: number;
  /** In value order (oldest first): the grid is filled column by column. */
  cells: { x: number; y: number; col: number; row: number; done: boolean }[];
}

/** The grid of a heatmap. `rows` is 1…14 (default 7) and `gap` 0…8, so odd input is clamped rather than trusted. */
export function heatmapGeometry(values: readonly unknown[], rows: unknown, gap: unknown): HeatmapGeometry {
  const r = Math.min(14, Math.max(1, Math.round(num(rows) ?? 7)));
  const g = Math.min(8, Math.max(0, num(gap) ?? 2));
  const cols = Math.ceil(values.length / r);
  const step = HEATMAP_CELL + g;
  return {
    rows: r, cols,
    width: cols * step - g, height: r * step - g,
    cells: values.map((v, i) => {
      const col = Math.floor(i / r);
      const row = i % r;
      return { x: col * step, y: row * step, col, row, done: Boolean(v) };
    }),
  };
}

function HeatmapContent({ node }: { node: Extract<Node, { type: "Heatmap" }> }): ReactNode {
  const { appearance: mode } = useContext(PreviewContext);
  // A single value counts as a list of one (the server does the same); anything that isn't a number or yes/no is skipped.
  const raw: unknown[] = Array.isArray(node.values) ? node.values : typeof node.values === "number" || typeof node.values === "boolean" ? [node.values] : [];
  const values = raw.filter((v) => typeof v === "number" || typeof v === "boolean");
  if (values.length === 0) {
    return <div style={{ margin: "auto", fontSize: 10, color: solidCss(undefined, mode, "secondary") }}>No data</div>;
  }
  const g = heatmapGeometry(values, node.rows, node.spacing);
  const done = svgPaint(node.color, mode, "accent");
  // Empty cells: their own color, else the done color at 15% opacity.
  const empty = node.emptyColor !== undefined
    ? svgPaint(node.emptyColor, mode, "accent")
    : { fill: done.fill, opacity: 0.15 * done.opacity };
  const count = g.cells.filter((c) => c.done).length;
  const label = `${count} of ${values.length} ${values.length === 1 ? "day" : "days"} done`;
  return (
    <svg
      viewBox={`0 0 ${g.width} ${g.height}`} preserveAspectRatio="xMidYMid meet" width="100%" height="100%"
      role="img" aria-label={label} style={{ flex: "1 1 0px", minHeight: 0 }}
    >
      {g.cells.map((c, i) => {
        const paint = c.done ? done : empty;
        return node.shape === "circle"
          ? <circle key={i} cx={c.x + HEATMAP_CELL / 2} cy={c.y + HEATMAP_CELL / 2} r={HEATMAP_CELL / 2} fill={paint.fill} fillOpacity={paint.opacity} />
          : <rect key={i} x={c.x} y={c.y} width={HEATMAP_CELL} height={HEATMAP_CELL} rx={1.5} fill={paint.fill} fillOpacity={paint.opacity} />;
      })}
    </svg>
  );
}

export type { Color };
