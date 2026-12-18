// The widget container: exact point sizes (1 CSS px = 1 pt), content margin, corner radius, background.
import {
  colorToCss,
  familySize,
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

export function rootPathOf(snapshot: Pick<Snapshot, "family">): string {
  return `/families/${snapshot.family}/root`;
}

export function WidgetPreview({ snapshot, deviceId, appearance, zoom = 1, selectedPath, debug, onSelect, interact, onOpen }: WidgetPreviewProps) {
  const size = familySize(snapshot.family, deviceId);
  const margin = snapshot.fullBleed ? 0 : WIDGET_CONTENT_MARGIN;
  const root = rootPathOf(snapshot);
  const ctx = useMemo<PreviewContextValue>(
    () => ({ appearance, selectedPath, debug, layoutKey: `${deviceId}|${snapshot.family}|${zoom}` }),
    [appearance, selectedPath, debug, deviceId, snapshot.family, zoom],
  );
  const background = snapshot.background ? colorToCss(snapshot.background, appearance) : WIDGET_BACKGROUND[appearance];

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
        className={`wf-widget${selectable ? " wf-selectable" : ""}${interact ? " wf-interact" : ""}`}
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
          borderRadius: WIDGET_CORNER_RADIUS,
          padding: margin,
          colorScheme: appearance,
          color: colorToCss("primary", appearance),
        }}
      >
        <PreviewContext.Provider value={ctx}>
          <div className="wf-root">
            <NodeView node={snapshot.root} path={root} axis="stack" />
          </div>
        </PreviewContext.Provider>
      </div>
    </div>
  );
}
