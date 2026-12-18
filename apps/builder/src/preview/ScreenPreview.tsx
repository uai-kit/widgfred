// A full-screen preview: an iPhone-sized frame with a status bar, a navigation bar (title, back, close)
// and the resolved screen tree. Paths are `/screens/<id>/root/...`, like the editor's selection.
import { colorToCss, REFERENCE_DEVICES, type Appearance, type OpenAction, type ScreenSnapshot } from "@widgfred/schema";
import { ChevronLeft, X } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { NodeView, openActionOf, PreviewContext, type PreviewContextValue } from "./Renderer.tsx";

export interface ScreenPreviewProps {
  snapshot: ScreenSnapshot;
  deviceId: string;
  appearance: Appearance;
  selectedPath?: string;
  debug?: boolean;
  /** Select mode: click a node to select it. */
  onSelect?: (path: string) => void;
  /** Interact mode: clicking a node with `open` navigates. */
  interact?: boolean;
  onOpen?: (open: OpenAction) => void;
  /** Shown as a back button when the screen was pushed from another one. */
  onBack?: () => void;
  onClose?: () => void;
  /** Fixed scale (tests); by default the frame shrinks to fit the preview area. */
  scale?: number;
}

export function screenRootPathOf(snapshot: Pick<ScreenSnapshot, "screen">): string {
  return `/screens/${snapshot.screen}/root`;
}

export function screenSizeOf(deviceId: string): { width: number; height: number } {
  return (REFERENCE_DEVICES.find((d) => d.id === deviceId) ?? REFERENCE_DEVICES[0]!).screen;
}

/** Scale that fits `size` into the nearest `.stage` (or the window), never above 1. */
function useFitScale(size: { width: number; height: number }, fixed?: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(fixed ?? 0.6);
  useLayoutEffect(() => {
    if (fixed !== undefined) return setScale(fixed);
    const el = ref.current;
    if (!el) return;
    const host = el.closest<HTMLElement>(".stage") ?? document.body;
    const measure = () => {
      const w = host.clientWidth - 56;
      const h = host.clientHeight - 56 - 30;
      const s = Math.min(1, w / size.width, h / size.height);
      setScale(Math.max(0.3, Number.isFinite(s) ? s : 0.6));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, [size.width, size.height, fixed]);
  return [ref, scale] as const;
}

const NAV_BAR = 44;
const STATUS_BAR = 47;

export function ScreenPreview({
  snapshot, deviceId, appearance, selectedPath, debug, onSelect, interact, onOpen, onBack, onClose, scale: fixedScale,
}: ScreenPreviewProps) {
  const size = screenSizeOf(deviceId);
  const [ref, scale] = useFitScale(size, fixedScale);
  const root = screenRootPathOf(snapshot);
  const ctx = useMemo<PreviewContextValue>(
    () => ({ appearance, selectedPath, debug, layoutKey: `${deviceId}|${snapshot.screen}|${scale.toFixed(2)}` }),
    [appearance, selectedPath, debug, deviceId, snapshot.screen, scale],
  );
  const background = snapshot.background ? colorToCss(snapshot.background, appearance) : appearance === "dark" ? "#000" : "#fff";
  const selectable = !!onSelect && !interact;

  const click = (e: MouseEvent<HTMLDivElement>) => {
    if (interact) {
      const open = openActionOf(e.target);
      if (open) onOpen?.(open);
    } else if (onSelect) {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
      onSelect(el?.dataset.path ?? root);
    }
  };
  const over = (e: MouseEvent<HTMLDivElement>) => {
    e.currentTarget.querySelector("[data-hover]")?.removeAttribute("data-hover");
    (e.target as HTMLElement).closest<HTMLElement>("[data-path]")?.setAttribute("data-hover", "true");
  };

  return (
    <div ref={ref} className="wf-zoom" style={{ width: size.width * scale, height: size.height * scale }}>
      <div
        className="wf-screen"
        data-screen={snapshot.screen}
        style={{
          width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: "0 0",
          background, colorScheme: appearance, color: colorToCss("primary", appearance),
        }}
      >
        <div className="wf-statusbar" style={{ height: STATUS_BAR }}><span>9:41</span></div>
        <div className="wf-navbar" style={{ height: NAV_BAR }}>
          <div className="wf-navbar-side">
            {onBack && (
              <button type="button" className="wf-navbtn" onClick={onBack} aria-label="Back"><ChevronLeft size={22} /> Back</button>
            )}
          </div>
          <div className="wf-navtitle">{snapshot.title ?? ""}</div>
          <div className="wf-navbar-side wf-navbar-end">
            {onClose && (
              <button type="button" className="wf-navbtn wf-navclose" onClick={onClose} aria-label="Close"><X size={16} /></button>
            )}
          </div>
        </div>
        <div
          className={`wf-screen-body${selectable ? " wf-selectable" : ""}${interact ? " wf-interact" : ""}`}
          onClick={onSelect || onOpen ? click : undefined}
          onMouseOver={selectable ? over : undefined}
          onMouseLeave={selectable ? (e) => e.currentTarget.querySelector("[data-hover]")?.removeAttribute("data-hover") : undefined}
        >
          <PreviewContext.Provider value={ctx}>
            <div className="wf-root">
              <NodeView node={snapshot.root} path={root} axis="stack" />
            </div>
          </PreviewContext.Provider>
        </div>
      </div>
    </div>
  );
}
