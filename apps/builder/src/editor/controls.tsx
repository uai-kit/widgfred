// Small reusable form controls for the property panel. All values are plain JSON; a string holding a
// {{ binding }} is accepted wherever a literal is.
import { BINDING_RE, ICONS, SEMANTIC_COLORS, colorToCss, type Color, type ColorLiteral, type Frame, type Padding } from "@widgfred/schema";
import { Braces, Search, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { filterScope, type ScopeField } from "../lib/scope.ts";
import { ICON_COMPONENTS } from "../preview/icons.ts";
import { useDismiss } from "../ui/hooks.ts";
import { ALIGNMENTS } from "./nodeSpec.ts";

export const isBinding = (v: unknown): v is string => typeof v === "string" && BINDING_RE.test(v);

// --------------------------------------------------------------------------------------- Popover

export function Popover({ trigger, children, align = "left", wide }: {
  trigger: (open: boolean, toggle: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false), open);
  return (
    <div className="popover-host" ref={ref}>
      {trigger(open, () => setOpen((o) => !o))}
      {open && <div className={`popover popover-${align}${wide ? " popover-wide" : ""}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

// ------------------------------------------------------------------------------------ Binding picker

/** The "bind" affordance: pick a data field and get `{{ path }}` back. */
export function BindButton({ fields, onPick, disabled }: { fields: ScopeField[]; onPick: (path: string) => void; disabled?: boolean }) {
  const [q, setQ] = useState("");
  return (
    <Popover
      align="right"
      wide
      trigger={(open, toggle) => (
        <button type="button" className={`bind-btn${open ? " is-open" : ""}`} onClick={toggle} title="Insert live data ({{ }})" disabled={disabled}>
          <Braces size={12} /> bind
        </button>
      )}
    >
      {(close) => {
        const list = filterScope(fields, q);
        return (
          <div className="picker">
            <div className="picker-search"><Search size={13} /><input autoFocus placeholder="Search data fields…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            {fields.length === 0 && (
              <div className="picker-empty">No data yet. Add a data source in <strong>Data &amp; settings</strong> and the fields appear here.</div>
            )}
            <ul className="picker-list">
              {list.slice(0, 120).map((f) => (
                <li key={f.path}>
                  <button type="button" onClick={() => { onPick(f.path); close(); setQ(""); }}>
                    <code>{f.path}</code>
                    <span className={`chip chip-${f.type}`}>{f.type}</span>
                    <span className="picker-sample">{f.sample}</span>
                  </button>
                </li>
              ))}
              {fields.length > 0 && list.length === 0 && <li className="picker-empty">No match</li>}
            </ul>
            <div className="picker-foot">You can also type any expression, e.g. <code>{"{{ $number(bookings.count) }}"}</code></div>
          </div>
        );
      }}
    </Popover>
  );
}

// ------------------------------------------------------------------------------------------ Inputs

/**
 * Number input. Keeps what the user is typing as a draft so "1." or "-" survive a re-render.
 * A value that is a binding string is shown as plain text.
 */
export function NumInput({ value, onChange, placeholder, min, max, className }: {
  value: unknown;
  onChange: (v: number | string | undefined) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (typeof value === "string") {
    return (
      <input className={`input input-bound ${className ?? ""}`} value={value} onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)} spellCheck={false} />
    );
  }
  const shown = draft ?? (typeof value === "number" ? String(value) : "");
  return (
    <input
      className={`input ${className ?? ""}`}
      inputMode="decimal"
      value={shown}
      placeholder={placeholder}
      onBlur={() => {
        setDraft(null);
        if (typeof value === "number") {
          const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));
          if (clamped !== value) onChange(clamped);
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === "") return onChange(undefined);
        if (BINDING_RE.test(raw)) return onChange(raw);
        if (/^-?(\d+\.?\d*|\.\d+)$/.test(raw.trim())) onChange(Number(raw));
      }}
    />
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch${checked ? " is-on" : ""}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Select({ value, options, onChange, allowEmpty = true, emptyLabel = "Default", labels }: {
  value: unknown;
  options: readonly string[];
  onChange: (v: string | undefined) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  /** Names shown instead of the option values. */
  labels?: Readonly<Record<string, string>>;
}) {
  return (
    <select className="input" value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || undefined)}>
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {options.map((o) => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
    </select>
  );
}

// ------------------------------------------------------------------------------------------- Color

const SEMANTIC_NAMES = Object.keys(SEMANTIC_COLORS).filter((c) => c !== "clear") as ColorLiteral[];

function isHex(v: string): boolean {
  return /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v);
}

/** One solid color: a swatch grid of the named colors, or any hex. With no `value` the button says `placeholder`. */
export function LiteralPicker({ value, onChange, placeholder = "accent", label }: {
  value: ColorLiteral | undefined;
  onChange: (v: ColorLiteral) => void;
  placeholder?: string;
  /** Accessible name of the button, e.g. "Item 2 color". */
  label?: string;
}) {
  const [hex, setHex] = useState("");
  const css = value === undefined ? "transparent" : colorToCss(value, "light");
  return (
    <Popover
      trigger={(_, toggle) => (
        <button type="button" className="color-btn" onClick={toggle} aria-label={label ? `${label}: ${value ?? placeholder}` : undefined}>
          <span className="swatch" style={{ background: css }} />
          <span>{value ?? placeholder}</span>
        </button>
      )}
    >
      {(close) => (
        <div className="color-pop">
          <div className="swatch-grid">
            {SEMANTIC_NAMES.map((c) => (
              <button
                key={c} type="button" title={c}
                className={`swatch swatch-lg${value === c ? " is-selected" : ""}`}
                style={{ background: colorToCss(c, "light") }}
                onClick={() => { onChange(c); close(); }}
              />
            ))}
          </div>
          <div className="color-custom">
            <input type="color" value={value !== undefined && isHex(value) ? value.slice(0, 7) : "#3b6cf6"} onChange={(e) => onChange(e.target.value.toUpperCase())} />
            <input
              className="input" placeholder="#RRGGBB or #RRGGBBAA" value={hex}
              onChange={(e) => { setHex(e.target.value); if (isHex(e.target.value)) onChange(e.target.value.toUpperCase()); }}
            />
          </div>
          <div className="muted small">Names like <em>primary</em> and <em>accent</em> adapt to light and dark mode.</div>
        </div>
      )}
    </Popover>
  );
}

type ColorMode = "solid" | "pair" | "gradient";
const colorMode = (c: Color | undefined): ColorMode =>
  c && typeof c === "object" ? ("gradient" in c ? "gradient" : "pair") : "solid";

/** Anything that is not a valid-looking Color is treated as "not set", so odd JSON cannot crash the form. */
export function normalizeColor(v: unknown): Color | undefined {
  if (typeof v === "string") return v as Color;
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.light === "string" && typeof o.dark === "string") return v as Color;
  if (o.gradient === "linear" && Array.isArray(o.colors) && o.colors.every((x) => typeof x === "string")) return v as Color;
  return undefined;
}

export function ColorField({ value, onChange, fallback = "primary" }: { value: unknown; onChange: (v: Color | undefined) => void; fallback?: ColorLiteral }) {
  const c = normalizeColor(value);
  const mode = colorMode(c);
  const setMode = (m: ColorMode) => {
    const base: ColorLiteral = typeof c === "string" ? (c as ColorLiteral) : c && typeof c === "object" && "light" in c ? c.light : fallback;
    if (m === "solid") onChange(base);
    else if (m === "pair") onChange({ light: base, dark: base });
    else onChange({ gradient: "linear", colors: [base, "accent"], angle: 180 });
  };
  return (
    <div className="color-field">
      <div className="seg seg-small">
        {(["solid", "pair", "gradient"] as ColorMode[]).map((m) => (
          <button key={m} type="button" className={mode === m ? "is-on" : ""} onClick={() => setMode(m)}>
            {m === "solid" ? "Solid" : m === "pair" ? "Light / Dark" : "Gradient"}
          </button>
        ))}
        {c !== undefined && <button type="button" className="seg-clear" title="Remove color" onClick={() => onChange(undefined)}><X size={12} /></button>}
      </div>
      {c === undefined && <div className="muted small">Default ({fallback})</div>}
      {mode === "solid" && c !== undefined && <LiteralPicker value={c as ColorLiteral} onChange={onChange} />}
      {mode === "pair" && c && typeof c === "object" && "light" in c && (
        <div className="color-pair">
          <label>Light<LiteralPicker value={c.light} onChange={(light) => onChange({ ...c, light })} /></label>
          <label>Dark<LiteralPicker value={c.dark} onChange={(dark) => onChange({ ...c, dark })} /></label>
        </div>
      )}
      {mode === "gradient" && c && typeof c === "object" && "gradient" in c && (
        <div className="gradient">
          <div className="gradient-bar" style={{ background: colorToCss(c, "light") }} />
          {c.colors.map((stop, i) => (
            <div key={i} className="gradient-stop">
              <LiteralPicker value={stop} onChange={(v) => onChange({ ...c, colors: c.colors.map((s, j) => (j === i ? v : s)) })} />
              {c.colors.length > 2 && (
                <button type="button" className="icon-btn" aria-label="Remove stop" onClick={() => onChange({ ...c, colors: c.colors.filter((_, j) => j !== i) })}><X size={13} /></button>
              )}
            </div>
          ))}
          <div className="row gap-8">
            <button type="button" className="btn btn-small" onClick={() => onChange({ ...c, colors: [...c.colors, "accent"] })}>+ Stop</button>
            <label className="inline-label">Angle
              <input className="input input-narrow" type="number" value={c.angle ?? 180} onChange={(e) => onChange({ ...c, angle: Number(e.target.value) })} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------------------------- Icon

export function IconPicker({ value, onChange }: { value: unknown; onChange: (v: string) => void }) {
  const [q, setQ] = useState("");
  const current = typeof value === "string" ? value : "";
  const Current = ICON_COMPONENTS[current];
  const list = ICONS.filter((i) => i.name.includes(q.trim().toLowerCase()));
  return (
    <Popover
      wide
      trigger={(_, toggle) => (
        <button type="button" className="color-btn" onClick={toggle}>
          <span className="icon-preview">{Current ? <Current size={16} /> : "?"}</span>
          <span>{current || "Choose an icon"}</span>
        </button>
      )}
    >
      {(close) => (
        <div className="picker">
          <div className="picker-search"><Search size={13} /><input autoFocus placeholder="Search icons…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="icon-grid">
            {list.map((i) => {
              const C = ICON_COMPONENTS[i.name];
              return (
                <button key={i.name} type="button" title={i.name} className={current === i.name ? "is-selected" : ""} onClick={() => { onChange(i.name); close(); }}>
                  {C ? <C size={20} /> : "?"}
                  <span>{i.name}</span>
                </button>
              );
            })}
            {list.length === 0 && <div className="picker-empty">No icon matches “{q}”</div>}
          </div>
        </div>
      )}
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------- Padding

type Sides = { top: number; leading: number; bottom: number; trailing: number };

export function resolvePadding(p: Padding | undefined): Sides {
  if (typeof p === "number") return { top: p, leading: p, bottom: p, trailing: p };
  if (p && typeof p === "object") {
    return {
      top: p.top ?? p.vertical ?? 0, bottom: p.bottom ?? p.vertical ?? 0,
      leading: p.leading ?? p.horizontal ?? 0, trailing: p.trailing ?? p.horizontal ?? 0,
    };
  }
  return { top: 0, leading: 0, bottom: 0, trailing: 0 };
}

export function PaddingEditor({ value, onChange }: { value: unknown; onChange: (v: Padding | string | undefined) => void }) {
  if (typeof value === "string") {
    return <input className="input input-bound" value={value} onChange={(e) => onChange(e.target.value || undefined)} />;
  }
  const p = value as Padding | undefined;
  const sides = resolvePadding(p);
  const set = (side: keyof Sides, v: number | string | undefined) => onChange({ ...sides, [side]: typeof v === "number" ? v : 0 });
  return (
    <div className="padding-editor">
      <label className="inline-label">All
        <NumInput value={typeof p === "number" ? p : undefined} placeholder={p && typeof p === "object" ? "mixed" : "0"} min={0} onChange={(v) => onChange(v === undefined ? undefined : (v as number))} className="input-narrow" />
      </label>
      <div className="sides">
        {(["top", "leading", "bottom", "trailing"] as const).map((s) => (
          <label key={s} className="inline-label">{s === "leading" ? "left" : s === "trailing" ? "right" : s}
            <NumInput value={sides[s]} min={0} onChange={(v) => set(s, v)} className="input-narrow" />
          </label>
        ))}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------------------- Frame

const EDGE_KEYS = ["width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight"] as const;

export function FrameEditor({ value, onChange }: { value: unknown; onChange: (v: Frame | undefined) => void }) {
  const f = (value && typeof value === "object" ? value : {}) as Frame;
  const set = (patch: Partial<Frame>) => {
    const next: Record<string, unknown> = { ...f, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    onChange(Object.keys(next).length ? (next as Frame) : undefined);
  };
  const row = (label: string, key: (typeof EDGE_KEYS)[number]) =>
    f[key] === "infinity" ? (
      <label className="inline-label frame-cell">{label}<span className="muted small">fills all space</span></label>
    ) : (
      <label className="inline-label frame-cell">{label}
        <NumInput value={f[key]} min={0} onChange={(v) => set({ [key]: v } as Partial<Frame>)} />
      </label>
    );
  const isInf = (k: "maxWidth" | "maxHeight") => f[k] === "infinity";
  return (
    <div className="frame-editor">
      <div className="row gap-6 wrap">
        <button type="button" className={`btn btn-small${isInf("maxWidth") ? " is-on" : ""}`} onClick={() => set({ maxWidth: isInf("maxWidth") ? undefined : "infinity" })}>Fill width</button>
        <button type="button" className={`btn btn-small${isInf("maxHeight") ? " is-on" : ""}`} onClick={() => set({ maxHeight: isInf("maxHeight") ? undefined : "infinity" })}>Fill height</button>
      </div>
      <div className="grid-2">
        {row("Width", "width")}
        {row("Height", "height")}
        {row("Min width", "minWidth")}
        {row("Min height", "minHeight")}
        {row("Max width", "maxWidth")}
        {row("Max height", "maxHeight")}
      </div>
      <label className="inline-label">Align content
        <Select value={f.alignment} options={ALIGNMENTS} onChange={(v) => set({ alignment: v as Frame["alignment"] })} emptyLabel="center" />
      </label>
      {Object.keys(f).length > 0 && <button type="button" className="link-btn" onClick={() => onChange(undefined)}>Clear frame</button>}
    </div>
  );
}
