import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

interface Props<T extends string> {
  /** Accessible name of the tab list. */
  label: string;
  tabs: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  /** Content of the selected tab. */
  children: ReactNode;
}

/** Tabs with the WAI-ARIA pattern: role tablist/tab/tabpanel, roving tabindex, ←/→/Home/End move and select. */
export function Tabs<T extends string>({ label, tabs, value, onChange, children }: Props<T>) {
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const tabId = (id: string) => `${base}-tab-${id}`;

  const onKeyDown = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === value);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const t = tabs[next]!;
    onChange(t.id);
    list.current?.querySelector<HTMLElement>(`[id="${tabId(t.id)}"]`)?.focus();
  };

  return (
    <>
      <div className="seg seg-small tabs" role="tablist" aria-label={label} ref={list} onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.id} type="button" role="tab" id={tabId(t.id)} aria-selected={t.id === value} aria-controls={`${base}-panel`}
            tabIndex={t.id === value ? 0 : -1} className={t.id === value ? "is-on" : ""} onClick={() => onChange(t.id)}
          >{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={tabId(value)} className="tab-panel">{children}</div>
    </>
  );
}
