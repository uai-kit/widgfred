// The two columns of the web API modal. Left: name, URL, headers & secrets, reshape. Right: "Response" with Test request.
// Everything edits the LOCAL draft held by SourceModal; test results are remembered together with the request they answer.
import { HTTP_LIMITS, type ValidationIssue } from "@widgfred/schema";
import { AlertTriangle, ChevronRight, Loader2, Play, SearchCode } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { api, ApiError, type SecretInfo, type SourceTestResult } from "../api.ts";
import { checkSample, formatBytes, SAMPLE_MAX_BYTES } from "../lib/httpSource.ts";
import {
  addSecretRow, draftToHttp, isStale, requestSignature, withUrl, type DraftCheck, type HttpDraft,
} from "../lib/sourceDraft.ts";
import { IssueList } from "../ui/Common.tsx";
import { Tabs } from "../ui/Tabs.tsx";
import { focusFirstInvalid } from "./focusInvalid.ts";
import { JsonTree } from "./JsonTree.tsx";
import { KeyValueRows } from "./KeyValueRows.tsx";
import { SourceIssues } from "./SourceIssues.tsx";

type TestState =
  | { state: "idle" }
  | { state: "running"; sig: string }
  | { state: "done"; sig: string; result: SourceTestResult }
  | { state: "failed"; sig: string; message: string };

interface Props {
  draft: HttpDraft;
  check: DraftCheck;
  /** Names of the other sources in the widget. */
  taken: ReadonlySet<string>;
  /** Set when editing an existing source: renaming warns about bindings. */
  originalName?: string;
  onChange: (next: HttpDraft) => void;
  secrets: SecretInfo[] | undefined;
  secretsError?: Error;
  /** Lets the modal put the first focus on the URL field when adding. */
  urlRef?: RefObject<HTMLInputElement | null>;
  /** What the last preview found wrong with this source (shown first). */
  issues?: readonly ValidationIssue[];
  /** Goes up each time the user presses a blocked Save: the first field with a problem gets focus. */
  attempt?: number;
  /** "Show as list" on a list in the result. Only given when the source is saved and unchanged. */
  onShowList?: (path: string) => void;
  /** Why "Show as list" isn't available (shown under the result when `onShowList` is missing). */
  listHint?: string;
}

/** A disclosure that can't be closed while `forceOpen` (it holds a problem the user has to see). */
function Disclosure({ title, badge, defaultOpen, forceOpen = false, children }: {
  title: string; badge?: ReactNode; defaultOpen: boolean; forceOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="disclosure" open={open || forceOpen}
      onToggle={(e) => {
        // The browser already closed it; React won't re-open an attribute it believes is still set.
        if (forceOpen && !e.currentTarget.open) e.currentTarget.open = true;
        else setOpen(e.currentTarget.open);
      }}
    >
      <summary><ChevronRight size={14} className="disclosure-chevron" /> <span>{title}</span> {badge}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}

const Counter = ({ n, max }: { n: number; max: number }) => (
  <span className={n > max ? "help-error" : undefined}>{n} / {max} characters</span>
);

export function WebApiEditor({ draft, check, taken, originalName, onChange, secrets, secretsError, urlRef, issues, attempt = 0, onShowList, listHint }: Props) {
  const [urlTouched, setUrlTouched] = useState(false);
  // A blocked Save (from the modal) or a blocked Test request (from the panel) leads to the first problem.
  const [testAttempts, setTestAttempts] = useState(0);
  const attempts = attempt + testAttempts;
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (attempts > 0) focusFirstInvalid(form.current);
  }, [attempts]);
  const atHeaderLimit = draft.headers.length >= HTTP_LIMITS.headers;
  const renamed = originalName !== undefined && draft.name.trim() !== originalName && check.name === null;
  const showUrlError = check.url && (draft.url.trim() !== "" || urlTouched || attempts > 0);

  return (
    <>
      <div className="modal-col modal-col-form" ref={form}>
        <SourceIssues issues={issues} hint="Press Test request to check again." />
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
                The short name you use in your widget to show this data, like <code>{`{{ ${draft.name.trim() || "name"}.field }}`}</code>.
                {!draft.nameTouched && " Suggested from the address."}
                {renamed && <> Layers that already use <code>{originalName}</code> won’t be renamed for you.</>}
              </div>}
        </div>

        <div className="field">
          <div className="field-head"><label htmlFor="src-url">Web address (URL)</label></div>
          <input
            id="src-url" ref={urlRef} className={`input mono${showUrlError ? " is-invalid" : ""}`} value={draft.url} spellCheck={false} inputMode="url"
            placeholder="e.g. https://api.example.com/data"
            aria-invalid={showUrlError ? true : undefined} aria-describedby="src-url-help"
            onChange={(e) => onChange(withUrl(draft, e.target.value, taken))} onBlur={() => setUrlTouched(true)}
          />
          {showUrlError
            ? <div id="src-url-help" className="help help-error" role="alert">{check.url}</div>
            : <div id="src-url-help" className="help">
                Where the data comes from. It must return JSON, a common data format. Use <code>{"{{ user.name }}"}</code> to insert a value.
                {draft.url.length > HTTP_LIMITS.urlLength * 0.75 && <> <Counter n={draft.url.length} max={HTTP_LIMITS.urlLength} /></>}
              </div>}
        </div>

        <Disclosure
          title="Headers & secrets" defaultOpen={draft.headers.length > 0} forceOpen={Object.keys(check.rows).length > 0}
          badge={draft.headers.length > 0 ? <span className="chip">{draft.headers.length}</span> : <span className="muted small">optional</span>}
        >
          <p className="help">
            Headers are extra details sent with the request, usually to prove who you are, such as an API key.
          </p>
          <KeyValueRows
            rows={draft.headers} onChange={(headers) => onChange({ ...draft, headers })} errors={check.rows}
            itemLabel="Header" namePlaceholder="Header name" valuePlaceholder="value or {{ secrets.NAME }}"
            addLabel="Add header" max={HTTP_LIMITS.headers} maxHint={`(at most ${HTTP_LIMITS.headers})`}
          />
          <div className="secrets">
            <strong>Secrets</strong>
            <p className="help">
              {secretsError ? <span className="help-error">Couldn’t load them: {secretsError.message}</span>
                : !secrets ? "Loading…"
                : secrets.length === 0 ? "Secrets are keys kept safely on the server, never shown here. None are set up yet; ask an engineer to add one."
                : <>Secrets are keys kept safely on the server, never shown here. Use one in a header as <code>{"{{ secrets.NAME }}"}</code>.</>}
            </p>
            {secrets && secrets.length > 0 && (
              <ul className="secret-list">
                {secrets.map((s) => (
                  <li key={s.name}>
                    <div><code>{s.name}</code> <span className="help">only sent to {s.hosts.join(", ")}</span></div>
                    <button
                      type="button" className="btn btn-small" disabled={atHeaderLimit}
                      onClick={() => onChange({ ...draft, headers: addSecretRow(draft.headers, s.name) })}
                    >Add as Authorization header</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Disclosure>

        <Disclosure title="Reshape the response (optional)" defaultOpen={draft.transform !== ""} forceOpen={!!check.transform}>
          <p className="help">
            Picks and renames the parts of the response you need, so your bindings stay short.
            Example: <code>{'{ "temp": current.temperature_2m }'}</code> lets you write <code>{`{{ ${draft.name.trim() || "name"}.temp }}`}</code>.
          </p>
          <textarea
            className={`input textarea mono${check.transform ? " is-invalid" : ""}`} rows={4} spellCheck={false} value={draft.transform}
            aria-label="Reshape expression" placeholder={'{ "temp": current.temperature_2m }'}
            aria-invalid={check.transform ? true : undefined} aria-describedby="src-transform-help"
            onChange={(e) => onChange({ ...draft, transform: e.target.value })}
          />
          {check.transform
            ? <div id="src-transform-help" className="help help-error" role="alert">{check.transform}</div>
            : <div id="src-transform-help" className="help"><Counter n={draft.transform.length} max={HTTP_LIMITS.transformLength} /></div>}
        </Disclosure>
      </div>

      <ResponsePanel draft={draft} check={check} onChange={onChange} onBlocked={() => setTestAttempts((n) => n + 1)} onShowList={onShowList} listHint={listHint} />
    </>
  );
}

// ------------------------------------------------------------------------------------- response

const ID_OK = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function ResponsePanel({ draft, check, onChange, onBlocked, onShowList, listHint }: {
  draft: HttpDraft; check: DraftCheck; onChange: (d: HttpDraft) => void; onBlocked: () => void;
  onShowList?: (path: string) => void; listHint?: string;
}) {
  const headingId = useId();
  const [test, setTest] = useState<TestState>({ state: "idle" });
  const [tab, setTab] = useState<"result" | "raw">("result");
  const seq = useRef(0);
  const abort = useRef<AbortController>(undefined);
  useEffect(() => () => abort.current?.abort(), []);

  const sig = requestSignature(draft);
  const testBlocker = check.url ?? check.transform ?? check.rowBlocker ?? null;
  const running = test.state === "running";
  const stale = test.state !== "idle" && test.state !== "running" && isStale(test.sig, sig);

  const run = async () => {
    const mine = ++seq.current;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setTest({ state: "running", sig });
    try {
      const result = await api.testSource({ ...(ID_OK.test(draft.name.trim()) && !check.name ? { id: draft.name.trim() } : {}), http: draftToHttp(draft) }, ctrl.signal);
      if (seq.current !== mine) return;
      setTab("result");
      setTest({ state: "done", sig, result });
    } catch (e) {
      if (seq.current !== mine || (e instanceof DOMException && e.name === "AbortError")) return;
      const issues = e instanceof ApiError ? e.issues?.map((i: ValidationIssue) => i.message).join(" ") : undefined;
      setTest({ state: "failed", sig, message: issues || (e as Error).message });
    }
  };

  const result = test.state === "done" ? test.result : undefined;
  const sampleCheck = result?.ok ? checkSample(result.body) : undefined;
  const canUseSample = !!result?.ok && !stale && !!sampleCheck?.ok;
  const savedSampleBytes = draft.sample !== undefined ? checkSample(draft.sample).bytes : 0;

  return (
    <div className="modal-col modal-col-response" role="region" aria-labelledby={headingId}>
      <div className="response-head">
        <h3 id={headingId}>Response</h3>
        <button
          type="button" className="btn btn-test" aria-disabled={running || !!testBlocker ? true : undefined}
          aria-describedby={testBlocker ? "test-blocker" : "test-help"}
          onClick={() => (running ? undefined : testBlocker ? onBlocked() : void run())}
        >
          {running ? <><Loader2 size={15} className="spin" /> Testing…</> : <><Play size={15} /> Test request</>}
        </button>
      </div>
      {testBlocker
        ? <div id="test-blocker" className="help">To test, fix this first: {testBlocker}</div>
        : <div id="test-help" className="help">Sends the request now and shows what comes back. Nothing is saved until you add the source.</div>}

      {test.state === "idle" && (
        <div className="response-empty">
          <SearchCode size={26} />
          <strong>No response yet</strong>
          <span>Press <b>Test request</b> to see the fields you can use in your widget. You can click any of them to copy it.</span>
        </div>
      )}
      {running && <div className="response-empty"><Loader2 size={22} className="spin" /><span>Asking the web address…</span></div>}
      {test.state === "failed" && <div className={`banner banner-error${stale ? " is-stale" : ""}`} role="alert"><div>{test.message}</div></div>}

      {stale && (
        <div className="banner banner-warn" role="status" data-hint="stale">
          <AlertTriangle size={15} /><div>Inputs changed — test again.</div>
        </div>
      )}

      {result && (
        <div className={`response${stale ? " is-stale" : ""}`} aria-busy={running}>
          {result.ok ? (
            <div className="test-meta">
              <span className={`chip ${result.status < 300 ? "chip-ok" : "chip-warning"}`}>Status {result.status}</span>
              <span>{result.durationMs} ms</span><span>{formatBytes(result.bytes)}</span>
            </div>
          ) : <div className="help help-error">The request didn’t work.</div>}
          <IssueList issues={result.issues} />
          {result.ok && (
            <Tabs
              label="Response view" value={tab} onChange={setTab}
              tabs={[{ id: "result", label: "Result" }, { id: "raw", label: "Raw response" }]}
            >
              {tab === "result" ? (
                result.output === undefined
                  ? <div className="help">Your reshape returned nothing.</div>
                  : (
                    <>
                      {/* A stale result describes an older request, so it can't be turned into a list either. */}
                      <JsonTree value={result.output} rootPath={draft.name.trim() || "data"} copyable={!stale} onShowList={stale ? undefined : onShowList} />
                      {!stale && !onShowList && listHint && <div className="help" data-hint="show-list">{listHint}</div>}
                    </>
                  )
              ) : (
                <>
                  {draft.transform.trim() !== "" && <div className="help">This is the data before your reshape, so these names can’t be used in bindings.</div>}
                  <JsonTree value={result.body} rootPath={draft.name.trim() || "data"} copyable={!stale && draft.transform.trim() === ""} />
                </>
              )}
            </Tabs>
          )}
        </div>
      )}

      {(result?.ok || draft.sample !== undefined) && (
        <div className="sample-box">
          {result?.ok && (
            <div className="sample-actions">
              <button
                type="button" className="btn btn-small" disabled={!canUseSample}
                onClick={() => result.ok && onChange({ ...draft, sample: result.body })}
              >Use as sample data</button>
              <span className={sampleCheck && !sampleCheck.ok ? "help help-error" : "help"}>
                {stale ? "Test again to use this response."
                  : sampleCheck?.ok ? `${formatBytes(sampleCheck.bytes)} (limit ${formatBytes(SAMPLE_MAX_BYTES)})`
                  : sampleCheck?.reason}
              </span>
            </div>
          )}
          <div className="help">Sample data lets previews work without calling the web address.</div>
          {draft.sample !== undefined && (
            <div className="sample-actions">
              <span className="chip chip-ok">sample saved</span>
              <span className="help">{formatBytes(savedSampleBytes)} · used when the preview shows “Sample data”.</span>
              <button type="button" className="link-btn" onClick={() => onChange({ ...draft, sample: undefined })}>Remove sample</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
