// Left column: the layer tree of the selected family plus the add / move / duplicate / delete toolbar.
import type { Family, NodeType } from "@widgfred/schema";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CircleCheck, CirclePlus, Copy, EyeOff, MousePointerClick, Plus, Repeat, Trash2 } from "lucide-react";
import { useState } from "react";
import { canMove, childrenOf, getAt, isChildPath, isContainerType, nodeSummary, toPointer, type Path } from "../lib/tree.ts";
import { Popover } from "./controls.tsx";
import { FALLBACK_NODE_ICON, NODE_ICONS } from "./nodeIcons.ts";
import { dataPaletteFor, paletteFor, type DataPaletteEntry, type PaletteEntry } from "./nodeSpec.ts";

interface Props {
  definition: unknown;
  rootPath: Path;
  selected: Path;
  onSelect: (p: Path) => void;
  onAdd: (type: NodeType) => void;
  /** "List" in the Add menu: opens the window that builds a list from the user's data. */
  onAddList?: () => void;
  onDelete: () => void;
  onMove: (delta: -1 | 1) => void;
  onDuplicate: () => void;
  /** The tree being edited is a screen: the palette also offers the scrolling column. */
  inScreen?: boolean;
  /** The size being edited: the one-line Lock Screen size only offers Text and Icon. */
  family?: Family;
}

export function LayerTree({ definition, rootPath, selected, onSelect, onAdd, onAddList, onDelete, onMove, onDuplicate, inScreen = false, family }: Props) {
  const palette = paletteFor(inScreen, family);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (p: Path) =>
    setCollapsed((s) => {
      const n = new Set(s);
      const k = toPointer(p);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const sel = getAt(definition, selected) as { type?: string } | undefined;
  const target = isContainerType(sel?.type) ? `inside ${sel?.type}` : isChildPath(selected) ? "after the selected layer" : "";
  const selKey = toPointer(selected);

  const row = (path: Path, depth: number) => {
    const node = getAt(definition, path) as Record<string, unknown> | undefined;
    if (!node || typeof node !== "object") return null;
    const kids = childrenOf(node);
    const key = toPointer(path);
    const open = !collapsed.has(key);
    const Icon = NODE_ICONS[String(node.type)] ?? FALLBACK_NODE_ICON;
    const summary = nodeSummary(node);
    const hidden = node.hidden === true;
    return (
      <li key={key}>
        <div
          className={`layer${key === selKey ? " is-selected" : ""}${hidden ? " is-hidden" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => onSelect(path)}
          role="treeitem"
          aria-selected={key === selKey}
          data-layer={key}
        >
          {kids.length > 0 ? (
            <button type="button" className="twisty" aria-label={open ? "Collapse" : "Expand"} onClick={(e) => { e.stopPropagation(); toggle(path); }}>
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="twisty" />
          )}
          <Icon size={14} className="layer-icon" />
          <span className="layer-type">{String(node.type)}</span>
          {summary && <span className="layer-summary" title={summary}>{summary}</span>}
          {isContainerType(node.type) && kids.length === 0 && <span className="layer-summary">(empty)</span>}
          {node.repeat !== undefined && <Repeat size={12} className="layer-flag" aria-label="repeats" />}
          {node.open !== undefined && <MousePointerClick size={12} className="layer-flag" aria-label="opens a screen" />}
          {node.check !== undefined && <CircleCheck size={12} className="layer-flag" aria-label="checks today" />}
          {node.change !== undefined && <CirclePlus size={12} className="layer-flag" aria-label="changes a value" />}
          {(hidden || typeof node.hidden === "string") && <EyeOff size={12} className="layer-flag" aria-label="hidden" />}
        </div>
        {kids.length > 0 && open && <ul role="group">{kids.map((_, i) => row([...path, "children", i], depth + 1))}</ul>}
      </li>
    );
  };

  const canChild = isChildPath(selected);
  return (
    <div className="layers">
      <div className="layers-toolbar">
        <Popover
          wide
          trigger={(_, t) => <button type="button" className="btn btn-primary btn-small" data-add-layer="" onClick={t}><Plus size={14} /> Add</button>}
        >
          {(close) => (
            <Palette
              palette={palette} dataPalette={onAddList ? dataPaletteFor(family) : []} target={target} onAdd={onAdd} onAddList={onAddList ?? (() => {})} close={close}
            />
          )}
        </Popover>
        <div className="spacer" />
        <button type="button" className="icon-btn" title="Move up" aria-label="Move up" disabled={!canMove(definition, selected, -1)} onClick={() => onMove(-1)}><ArrowUp size={15} /></button>
        <button type="button" className="icon-btn" title="Move down" aria-label="Move down" disabled={!canMove(definition, selected, 1)} onClick={() => onMove(1)}><ArrowDown size={15} /></button>
        <button type="button" className="icon-btn" title="Duplicate" aria-label="Duplicate" disabled={!canChild} onClick={onDuplicate}><Copy size={15} /></button>
        <button type="button" className="icon-btn icon-danger" title="Delete" aria-label="Delete" disabled={!canChild} onClick={onDelete}><Trash2 size={15} /></button>
      </div>
      <ul className="layer-list" role="tree">{row(rootPath, 0)}</ul>
    </div>
  );
}

/** The contents of the Add menu: Data first (List), then the node types by group. */
export function Palette({ palette, dataPalette, target, onAdd, onAddList, close }: {
  palette: PaletteEntry[];
  dataPalette: DataPaletteEntry[];
  /** "inside VStack", "after the selected layer", or "" when nothing can take a new layer. */
  target: string;
  onAdd: (type: NodeType) => void;
  onAddList: () => void;
  close: () => void;
}) {
  const groups: { name: string; entries: { type: string; label: string; hint: string }[] }[] = [
    { name: "Data", entries: dataPalette },
    ...(["Layout", "Content", "Shapes"] as const).map((g) => ({ name: g, entries: palette.filter((p) => p.group === g) })),
  ].filter((g) => g.entries.length > 0);
  return (
    <div className="palette">
      <div className="palette-target muted small">{target ? `Adds ${target}` : "Select a column, row or layer to add into"}</div>
      {groups.map((g) => (
        <div key={g.name} className="palette-group">
          <div className="palette-title">{g.name}</div>
          <div className="palette-items">
            {g.entries.map((p) => {
              const Icon = NODE_ICONS[p.type] ?? FALLBACK_NODE_ICON;
              return (
                <button
                  key={p.type} type="button" className="palette-item" disabled={!target} title={p.hint}
                  onClick={() => { if (p.type === "List") onAddList(); else onAdd(p.type as NodeType); close(); }}
                >
                  <Icon size={16} />
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
