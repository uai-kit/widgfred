import { CircleAlert, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import type { ValidationIssue } from "@widgfred/schema";
import { ApiError } from "../api.ts";

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="spinner"><Loader2 size={16} className="spin" />{label && <span>{label}</span>}</span>
  );
}

/** The reason a footer button is unavailable. Plain text on purpose: the field's own alert already announces the problem. */
export function FootNote({ id, children }: { id: string; children: ReactNode }) {
  return <span id={id} className="foot-note">{children}</span>;
}

export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  const e = error instanceof Error ? error : new Error(String(error));
  const unreachable = e instanceof ApiError && e.code === "unreachable";
  return (
    <div className="banner banner-error" role="alert">
      <CircleAlert size={16} />
      <div>
        <strong>{unreachable ? "The API is not reachable" : "Something went wrong"}</strong>
        <div>{e.message}</div>
        {unreachable && <div className="muted">Start it with <code>npm run dev:api</code> from the repository root.</div>}
      </div>
      {onRetry && <button className="btn btn-small" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function IssueList({ issues, onSelect, empty }: { issues: ValidationIssue[]; onSelect?: (issue: ValidationIssue) => void; empty?: ReactNode }) {
  if (issues.length === 0) return <>{empty ?? null}</>;
  return (
    <ul className="issues">
      {issues.map((i, n) => (
        <li key={n} className={`issue issue-${i.level}`}>
          <button type="button" onClick={() => onSelect?.(i)} disabled={!onSelect} title={i.path}>
            <span className="issue-level">{i.level === "error" ? "Error" : "Warning"}</span>
            <span className="issue-msg">{i.message}</span>
            <span className="issue-path">{i.family ? `${i.family.replace("system", "")} · ` : ""}{i.path.replace(/^\/families\/\w+\//, "")}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
