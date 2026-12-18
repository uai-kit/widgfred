// Configure a ready-made (registered) data source: name, parameters, and a look at the fields it provides.
import type { ValidationIssue } from "@widgfred/schema";
import { Database } from "lucide-react";
import type { SourceInfo } from "../api.ts";
import type { DraftCheck, RegisteredDraft } from "../lib/sourceDraft.ts";
import { JsonTree } from "./JsonTree.tsx";
import { KeyValueRows } from "./KeyValueRows.tsx";
import { SourceIssues } from "./SourceIssues.tsx";

interface Props {
  draft: RegisteredDraft;
  check: DraftCheck;
  /** The source's catalog entry; undefined while loading or when the source no longer exists. */
  info: SourceInfo | undefined;
  loading: boolean;
  originalName?: string;
  onChange: (next: RegisteredDraft) => void;
  /** What the last preview found wrong with this source (shown first). */
  issues?: readonly ValidationIssue[];
}

export function RegisteredEditor({ draft, check, info, loading, originalName, onChange, issues }: Props) {
  const name = draft.name.trim() || "name";
  const renamed = originalName !== undefined && draft.name.trim() !== originalName && check.name === null;
  return (
    <div className="registered-edit">
      <SourceIssues issues={issues} hint="Change a parameter and save; the preview runs again." />
      <div className="source-intro">
        <Database size={18} />
        <div>
          <strong>{info?.title ?? draft.ref}</strong>
          <div className="help">{info?.description ?? (loading ? "Loading…" : "This source isn’t available on the server any more. You can keep or remove it.")}</div>
        </div>
      </div>

      <div className="field">
        <div className="field-head"><label htmlFor="src-name">Name used in bindings</label></div>
        <input
          id="src-name" className={`input mono${check.name ? " is-invalid" : ""}`} value={draft.name} spellCheck={false}
          aria-invalid={check.name ? true : undefined} aria-describedby="src-name-help"
          onChange={(e) => onChange({ ...draft, name: e.target.value, nameTouched: true })}
        />
        {check.name
          ? <div id="src-name-help" className="help help-error" role="alert">{check.name}</div>
          : <div id="src-name-help" className="help">
              The short name you use in your widget to show this data, like <code>{`{{ ${name}.field }}`}</code>.
              {renamed && <> Layers that already use <code>{originalName}</code> won’t be renamed for you.</>}
            </div>}
      </div>

      <div className="field">
        <div className="field-head"><label>Parameters</label><span className="muted small">optional</span></div>
        <p className="help">Parameters tell the source what to fetch, for example which hotel. Leave them empty if the description above doesn’t mention any. A value can be a <code>{"{{ binding }}"}</code>.</p>
        <KeyValueRows
          rows={draft.params} onChange={(params) => onChange({ ...draft, params })} errors={check.rows}
          nameLabel="Parameter name" valueLabel="Parameter value" namePlaceholder="name" valuePlaceholder="value or {{ binding }}"
          addLabel="Add parameter"
        />
      </div>

      {info && info.sample !== undefined && info.sample !== null && (
        <div className="field">
          <div className="field-head"><label>What you get back</label><span className="muted small">example</span></div>
          <p className="help">These are the fields you can use in your widget, like <code>{`{{ ${name}.<field> }}`}</code>.</p>
          <div className="source-sample"><JsonTree value={info.sample} rootPath={name} openDepth={2} copyable={false} /></div>
        </div>
      )}
    </div>
  );
}
