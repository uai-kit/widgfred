// Right column "Design" tab: a form generated from the selected node's type.
import { BINDING_RE, HEATMAP_MAX_VALUES, type Color, type Repeat } from "@widgfred/schema";
import { Repeat as RepeatIcon, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { storeSources } from "../lib/change.ts";
import { repeatNamesByList, trackerSources } from "../lib/check.ts";
import { repeatSummary } from "../lib/listNode.ts";
import type { ScopeField } from "../lib/scope.ts";
import { toPointer, type Path } from "../lib/tree.ts";
import {
  BindButton, ColorField, FrameEditor, IconPicker, NumInput, PaddingEditor, Select, Toggle, isBinding,
} from "./controls.tsx";
import { OnTapEditor, RepeatEditor } from "./ActionEditors.tsx";
import {
  COMMON_FLAGS, COMMON_NUMBER_FIELDS, REPEATABLE, TEXT_STYLES, fieldsFor, type FieldSpec,
} from "./nodeSpec.ts";

type Props = {
  node: Record<string, unknown>;
  path: Path;
  /** Fields the bind picker offers for this node (data scope plus repeat item fields / screen params). */
  scope: ScopeField[];
  /** The whole definition: "Check today" and "Change a value" need its built-in lists and values and the repeats around the node. */
  def?: unknown;
  /** Ids of the definition's screens, for "On tap". */
  screens?: string[];
  /** Set (or with undefined remove) a prop of the selected node. */
  onSet: (key: string, value: unknown) => void;
};

export function PropertyPanel({ node, path, scope, def, screens = [], onSet }: Props) {
  const type = String(node.type);
  const { content, style } = fieldsFor(type);
  const trackers = trackerSources(def);
  const stores = storeSources(def);
  const repeatAs = repeatNamesByList(def, path, [...trackers, ...stores]);
  const field = (spec: FieldSpec) => (
    <PropField key={`${toPointer(path)}:${spec.key}`} spec={spec} value={node[spec.key]} scope={scope} onChange={(v) => onSet(spec.key, v)} />
  );
  return (
    <div className="props">
      {REPEATABLE.includes(type) && <RepeatBox key={JSON.stringify(path)} type={type} repeat={node.repeat} scope={scope} onChange={(v) => onSet("repeat", v)} />}
      {content.length > 0 && <Section title="Content">{content.map(field)}</Section>}
      {style.length > 0 && <Section title="Style">{style.map(field)}</Section>}
      <Section title="Layout">
        <Row label="Padding" help="Space inside the node">
          <PaddingEditor value={node.padding} onChange={(v) => onSet("padding", v)} />
        </Row>
        <Row label="Size (frame)" help="Fixed or flexible width and height">
          <FrameEditor value={node.frame} onChange={(v) => onSet("frame", v)} />
        </Row>
      </Section>
      <Section title="Appearance">
        <Row label="Background">
          <ColorField value={node.background} onChange={(v) => onSet("background", v)} fallback="clear" />
        </Row>
        {COMMON_NUMBER_FIELDS.map(field)}
      </Section>
      <Section title="On tap" open={node.open !== undefined || node.check !== undefined || node.change !== undefined}>
        <OnTapEditor
          value={node.open} check={node.check} change={node.change} screens={screens} scope={scope} trackers={trackers} stores={stores} repeatAs={repeatAs}
          onChange={(v) => onSet("open", v)} onCheck={(v) => onSet("check", v)} onChangeValue={(v) => onSet("change", v)}
        />
      </Section>
      <Section title="Behaviour">{COMMON_FLAGS.map(field)}</Section>
    </div>
  );
}

const KIND_NAME: Record<string, string> = { VStack: "column", HStack: "row", ScrollView: "scrolling column" };

/**
 * Right at the top of a Column / Row / Scrolling column: the way to show a list. Without a repeat it is a call to action,
 * with one it is a one-line summary; either way it opens the same Repeat editor. One element in both states, so the
 * editor keeps focus while the first list is being typed.
 */
function RepeatBox({ type, repeat, scope, onChange }: { type: string; repeat: unknown; scope: ScopeField[]; onChange: (v: Repeat | undefined) => void }) {
  const rep = repeat && typeof repeat === "object" && !Array.isArray(repeat) ? (repeat as { items?: unknown; limit?: unknown }) : undefined;
  // Keyed by the selected layer: a layer that already repeats opens ready to edit; one that doesn't starts closed.
  const [open, setOpen] = useState(rep !== undefined);
  return (
    <details className={`repeat-box${rep ? " is-set" : ""}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <RepeatIcon size={14} aria-hidden="true" />
        <span className="repeat-box-text">
          <strong>{rep ? repeatSummary(rep) : "Repeat for each item in a list"}</strong>
          {!rep && <span className="help">Shows one copy of this {KIND_NAME[type] ?? "layer"}’s contents for every item in your data.</span>}
        </span>
      </summary>
      <div className="repeat-box-body">
        <RepeatEditor value={repeat} scope={scope} onChange={onChange} />
      </div>
    </details>
  );
}

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="section" open={open}>
      <summary>{title}</summary>
      <div className="section-body">{children}</div>
    </details>
  );
}

function Row({ label, help, children, head }: { label: string; help?: string; children: ReactNode; head?: ReactNode }) {
  return (
    <div className="field">
      <div className="field-head"><label>{label}</label>{head}</div>
      {children}
      {help && <div className="help">{help}</div>}
    </div>
  );
}

// ------------------------------------------------------------------------------------- PropField

export function PropField({ spec, value, scope, onChange }: {
  spec: FieldSpec;
  value: unknown;
  scope: ScopeField[];
  onChange: (v: unknown) => void;
}) {
  const textRef = useRef<HTMLInputElement>(null);
  const bound = isBinding(value) && spec.kind !== "text" && spec.kind !== "chartData" && spec.kind !== "heatmapData";

  const onPick = (path: string) => {
    // Picking `item.days[0].done` for a heatmap means every day, `item.days.done`.
    const token = `{{ ${spec.kind === "heatmapData" ? path.replace(/\[0\](?=\.[^.[]+$)/, "") : path} }}`;
    if (spec.kind === "text") {
      const el = textRef.current;
      const s = typeof value === "string" ? value : "";
      const start = el?.selectionStart ?? s.length;
      const end = el?.selectionEnd ?? start;
      onChange(s.slice(0, start) + token + s.slice(end));
    } else {
      onChange(token);
    }
  };

  let control: ReactNode;
  if (bound) {
    control = (
      <div className="bound-row">
        <input className="input input-bound" value={value as string} spellCheck={false} onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)} />
        <button type="button" className="icon-btn" title="Remove the binding" aria-label="Remove binding" onClick={() => onChange(undefined)}><X size={14} /></button>
      </div>
    );
  } else {
    switch (spec.kind) {
      case "text":
        control = (
          <input
            ref={textRef}
            className={`input${isBinding(value) ? " input-bound" : ""}`}
            value={typeof value === "string" ? value : ""}
            placeholder={spec.placeholder}
            onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
          />
        );
        break;
      case "number":
        control = <NumInput value={value} min={spec.min} max={spec.max} step={spec.step} onChange={onChange} />;
        break;
      case "select":
        control = <Select value={value} options={spec.options ?? []} labels={spec.optionLabels} allowEmpty={!spec.required} onChange={onChange} />;
        break;
      case "boolean":
        control = <Toggle checked={value === true} onChange={(v) => onChange(v ? true : undefined)} label={spec.label} />;
        break;
      case "color":
        control = <ColorField value={value} onChange={onChange as (v: Color | undefined) => void} />;
        break;
      case "icon":
        control = <IconPicker value={value} onChange={onChange} />;
        break;
      case "font":
        control = <FontControl value={value} onChange={onChange} />;
        break;
      case "chartData":
        control = (
          <ListDataControl
            value={value} onChange={onChange} accepts={() => true}
            expected={<>a {"{{ binding }}"} or a JSON list like [{"{"}"x": "Mon", "y": 3{"}"}]</>}
          />
        );
        break;
      case "heatmapData":
        control = (
          <ListDataControl
            value={value} onChange={onChange} compact rows={3}
            accepts={(list) => list.length <= HEATMAP_MAX_VALUES && list.every((v) => typeof v === "number" || typeof v === "boolean")}
            expected={<>a {"{{ binding }}"} or a JSON list of 1s and 0s like [1, 0, 1], with at most {HEATMAP_MAX_VALUES} entries</>}
          />
        );
        break;
    }
  }

  const inline = spec.kind === "boolean" && !bound;
  return (
    <div className={`field${inline ? " field-inline" : ""}`}>
      <div className="field-head">
        <label>{spec.label}{spec.required && <span className="req" title="Required"> *</span>}</label>
        {inline && control}
        <BindButton fields={scope} onPick={onPick} />
      </div>
      {!inline && control}
      {spec.help && <div className="help">{spec.help}</div>}
    </div>
  );
}

function FontControl({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const custom = typeof value === "number";
  return (
    <div className="row gap-6">
      <select
        className="input"
        value={custom ? "__custom" : typeof value === "string" ? value : ""}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "" ? undefined : v === "__custom" ? 17 : v);
        }}
      >
        <option value="">Default (body)</option>
        {TEXT_STYLES.map((s) => <option key={s} value={s}>{s}</option>)}
        <option value="__custom">Custom size…</option>
      </select>
      {custom && <NumInput value={value} min={6} className="input-narrow" onChange={onChange} />}
    </div>
  );
}

/** A {{ binding }} string, or a JSON list that `accepts` (Chart data, Heatmap values). Bad input is flagged but not applied. */
function ListDataControl({ value, onChange, accepts, expected, compact, rows = 5 }: {
  value: unknown;
  onChange: (v: unknown) => void;
  accepts: (list: unknown[]) => boolean;
  /** Finishes "Not applied yet: expected …". */
  expected: ReactNode;
  /** One line of JSON instead of one entry per line. */
  compact?: boolean;
  rows?: number;
}) {
  const text = typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, compact ? undefined : 1);
  const [draft, setDraft] = useState(text);
  const [valid, setValid] = useState(true);
  const emitted = useRef<unknown>(value);
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setDraft(text);
      setValid(true);
    }
  }, [value, text]);

  const parse = (raw: string): { ok: true; value: unknown } | { ok: false } => {
    if (raw.trim() === "") return { ok: true, value: undefined };
    if (BINDING_RE.test(raw)) return { ok: true, value: raw };
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) && accepts(v) ? { ok: true, value: v } : { ok: false };
    } catch {
      return { ok: false };
    }
  };
  return (
    <>
      <textarea
        className={`input textarea mono${valid ? "" : " is-invalid"}`}
        rows={rows}
        value={draft}
        spellCheck={false}
        onChange={(e) => {
          setDraft(e.target.value);
          const r = parse(e.target.value);
          setValid(r.ok);
          if (r.ok) {
            emitted.current = r.value;
            onChange(r.value);
          }
        }}
      />
      {!valid && <div className="help help-error">Not applied yet: expected {expected}</div>}
    </>
  );
}
