// What the last preview found wrong with one data source, shown at the top of its configure step. Calm on purpose: the
// user may be here exactly to fix it, so it is a status note with a way forward, not an alarm.
import type { ValidationIssue } from "@widgfred/schema";
import { AlertTriangle } from "lucide-react";

export function SourceIssues({ issues, hint }: { issues: readonly ValidationIssue[] | undefined; hint: string }) {
  if (!issues || issues.length === 0) return null;
  const hasError = issues.some((i) => i.level === "error");
  return (
    <div className={`banner source-issues ${hasError ? "banner-error" : "banner-warn"}`} role="status">
      <AlertTriangle size={16} aria-hidden="true" />
      <div>
        <strong>The last preview found {issues.length === 1 ? "a problem" : `${issues.length} problems`} with this source</strong>
        <ul>
          {issues.map((i, n) => <li key={n}><span className="sr-only">{i.level === "error" ? "Error: " : "Warning: "}</span>{i.message}</li>)}
        </ul>
        <div className="help">{hint}</div>
      </div>
    </div>
  );
}
