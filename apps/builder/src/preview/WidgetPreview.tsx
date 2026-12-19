// The widget container: exact point sizes (1 CSS px = 1 pt), content margin, corner radius, background.
import {
  colorToCss,
  familyFrame,
  familySize,
  isAccessoryFamily,
  WIDGET_BACKGROUND,
  WIDGET_CONTENT_MARGIN,
  WIDGET_CORNER_RADIUS,
  type Appearance,
  type OpenAction,
  type Snapshot,
} from "@widgfred/schema";
import { useMemo, type MouseEvent } from "react";
import { NodeView, openActionOf, PreviewContext, type PreviewContextValue } from "./Renderer.tsx";

export interface WidgetPreviewProps {
  snapshot: Snapshot;
  deviceId: string;
  appearance: Appearance;
  zoom?: number;
  selectedPath?: string;
  debug?: boolean;
  onSelect?: (path: string) => void;
  /** Interact mode: clicking a node with `open` calls `onOpen` instead of selecting. */
  interact?: boolean;
  onOpen?: (open: OpenAction) => void;
}

/** The Lock Screen shows a widget in one tint: the content goes grey, with a cool tint (D3: the builder previews the tinted look). */
export const LOCK_SCREEN_FILTER = "grayscale(1) sepia(0.12) hue-rotate(190deg) brightness(1.1)";
/** A dark wallpaper behind Lock Screen widgets. */
const WALLPAPER = "linear-gradient(160deg, #1c2438 0%, #0d1018 100%)";
/** The soft translucent backdrop the system draws behind round and rectangle widgets. */
const BACKDROP = "rgba(255, 255, 255, 0.16)";

export function rootPathOf(snapshot: Pick<Snapshot, "family">): string {
  return `/families/${snapshot.family}/root`;
}

export function WidgetPreview({ snapshot, deviceId, appearance, zoom = 1, selectedPath, debug, onSelect, interact, onOpen }: WidgetPreviewProps) {
  const size = familySize(snapshot.family, deviceId);
  // Lock Screen sizes: the family's own margin and shape, on a dark wallpaper, always drawn as on a dark screen.
  const lock = isAccessoryFamily(snapshot.family);
  const frame = familyFrame(snapshot.family);
  const radius = frame.shape === "circle" ? "50%" : frame.shape === "roundedRectangle" ? frame.cornerRadius : 0;
  const margin = lock ? frame.margin : snapshot.fullBleed ? 0 : WIDGET_CONTENT_MARGIN;
  const backdrop = lock && frame.shape !== "none" && snapshot.lockScreenBackground !== false;
  const look: Appearance = lock ? "dark" : appearance;
  const root = rootPathOf(snapshot);
  const ctx = useMemo<PreviewContextValue>(
    () => ({ appearance: look, selectedPath, debug, layoutKey: `${deviceId}|${snapshot.family}|${zoom}` }),
    [look, selectedPath, debug, deviceId, snapshot.family, zoom],
  );
  const background = lock ? WALLPAPER : snapshot.background ? colorToCss(snapshot.background, appearance) : WIDGET_BACKGROUND[appearance];

  const selectable = !!onSelect && !interact;
  const click =
    interact && onOpen
      ? (e: MouseEvent<HTMLDivElement>) => {
          const open = openActionOf(e.target);
          if (open) onOpen(open);
        }
      : selectable
        ? (e: MouseEvent<HTMLDivElement>) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
            onSelect(el?.dataset.path ?? root);
          }
        : undefined;

  const over = (e: MouseEvent<HTMLDivElement>) => {
    const host = e.currentTarget;
    host.querySelector("[data-hover]")?.removeAttribute("data-hover");
    (e.target as HTMLElement).closest<HTMLElement>("[data-path]")?.setAttribute("data-hover", "true");
  };

  return (
    <div className="wf-zoom" style={{ width: size.width * zoom, height: size.height * zoom }}>
      <div
        className={`wf-widget${lock ? " wf-wallpaper" : ""}${selectable ? " wf-selectable" : ""}${interact ? " wf-interact" : ""}`}
        data-family={snapshot.family}
        onClick={click}
        onMouseOver={selectable ? over : undefined}
        onMouseLeave={selectable ? (e) => e.currentTarget.querySelector("[data-hover]")?.removeAttribute("data-hover") : undefined}
        style={{
          width: size.width,
          height: size.height,
          transform: zoom === 1 ? undefined : `scale(${zoom})`,
          transformOrigin: "0 0",
          background,
          borderRadius: lock ? radius : WIDGET_CORNER_RADIUS,
          padding: margin,
          colorScheme: look,
          color: colorToCss("primary", look),
        }}
      >
        {backdrop && <div className="wf-backdrop" style={{ background: BACKDROP, borderRadius: radius }} />}
        <PreviewContext.Provider value={ctx}>
          {lock ? (
            <div className="wf-tint" style={{ filter: LOCK_SCREEN_FILTER }}>
              <div className="wf-root">
                <NodeView node={snapshot.root} path={root} axis="stack" />
              </div>
            </div>
          ) : (
            <div className="wf-root">
              <NodeView node={snapshot.root} path={root} axis="stack" />
            </div>
          )}
        </PreviewContext.Provider>
      </div>
    </div>
  );
}
