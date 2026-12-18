// Editor card for a web API (http) data source: URL, headers, secrets, transform, "Test request" and sample data.
import { HTTP_LIMITS, type HttpSourceRef } from "@widgfred/schema";
import { Globe, Loader2, Play, Trash2, X } from "lucide-react";
import { useState } from "react";
import { api, ApiError, type SecretInfo, type SourceTestResult } from "../api.ts";
import {
  addHeaderRow, addSecretHeader, checkSample, formatBytes, HEADER_NAME, renameHeader, SAMPLE_MAX_BYTES, withHeaders,
} from "../lib/httpSource.ts";
import { IssueList } from "../ui/Common.tsx";
import { JsonTree } from "./JsonTree.tsx";

interface Props {
  ds: HttpSourceRef;
  onChange: (next: HttpSourceRef) => void;
  onRemove: () => void;
  /** Secrets the server offers (names and hosts only); undefined while loading. */
  secrets: SecretInfo[] | undefined;
  secretsError?: Error;
  /** Shown as a hint when the widget refreshes on push, which web APIs cannot trigger. */
  pushMode: boolean;
  fallbackMinutes: number;
  onSwitchToInterval: () => void;
}

type TestState =
  | { state: "idle" }
  | { state: "running" }
  | { state: "done"; result: SourceTestResult }
  | { state: "failed"; message: string };

const ID_OK = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function Counter({ n, max }: { n: number; max: number }) {
  return <span className={n > max ? "help-error" : undefined}>{n} / {max} characters</span>;
}

export function HttpSourceCard({ ds, onChange, onRemove, secrets, secretsError, pushMode, fallbackMinutes, onSwitchToInterval }: Props) {
  const [test, setTest] = useState<TestState>({ state: "idle" });
  const [tab, setTab] = useState<"result" | "raw">("result");
  const { http } = ds;
  const headers = http.headers ?? {};
  const headerRows = Object.entries(headers);
  const setHttp = (patch: Partial<typeof http>) => onChange({ ...ds, http: { ...http, ...patch } });
  const setHeaders = (next: Record<string, string>) => onChange({ ...ds, http: withHeaders(http, next) });
  const hasSample = ds.sample !== undefined;
  const atHeaderLimit = headerRows.length >= HTTP_LIMITS.headers;

  const runTest = async () => {
    setTest({ state: "running" });
    try {
      const result = await api.testSource({ ...(ID_OK.test(ds.id) ? { id: ds.id } : {}), http });
      setTab("result");
      setTest({ state: "done", result });
    } catch (e) {
      const issues = e instanceof ApiError ? e.issues?.map((i) => i.message).join(" ") : undefined;
      setTest({ state: "failed", message: issues || (e as Error).message });
    }
  };

  const result = test.state === "done" ? test.result : undefined;
  const sampleCheck = result?.ok ? checkSample(result.body) : undefined;
  const clearSample = () => {
    const { sample: _gone, ...rest } = ds;
    onChange(rest);
  };

  return (
    <div className="card-mini">
      <div className="card-mini-head">
        <Globe size={14} />
        <strong>Web API</strong>
        {hasSample && <span className="chip chip-ok" title="Previews with sample data use the saved response">sample saved</span>}
        <button className="icon-btn icon-danger" aria-label="Remove data source" title="Remove" onClick={onRemove}><Trash2 size={14} /></button>
      </div>
      <div className="help">Fetches data from a web address that returns JSON. The request is made by our server, not by the phone.</div>

      {pushMode && (
        <div className="banner banner-warn" role="status" data-hint="push-mode">
          <div>
            Web APIs don't signal changes; this widget updates every {fallbackMinutes} minutes.{" "}
            <button className="link-btn" onClick={onSwitchToInterval}>Switch to interval</button>
          </div>
        </div>
      )}

      <div className="field">
        <div className="field-head"><label>Name used in bindings</label></div>
        <input className="input mono" value={ds.id} onChange={(e) => onChange({ ...ds, id: e.target.value })} spellCheck={false} />
        {!ID_OK.test(ds.id) && <div className="help help-error">Letters, digits and _ only; must not start with a digit.</div>}
      </div>

      <div className="field">
        <div className="field-head"><label>URL</label></div>
        <input
          className="input mono" value={http.url} placeholder="https://api.example.com/data" spellCheck={false}
          onChange={(e) => setHttp({ url: e.target.value })}
        />
        <div className="help">
          Starts with <code>https://</code>. Use <code>{"{{ user.name }}"}</code> to insert a value; it is URL-encoded for you.{" "}
          <Counter n={http.url.length} max={HTTP_LIMITS.urlLength} />
        </div>
      </div>

      <div className="field">
        <div className="field-head"><label>Headers</label></div>
        {headerRows.map(([k, v]) => (
          <div key={k} className="param-row param-row-wrap">
            <input
              className="input mono" value={k} placeholder="Header name" spellCheck={false} aria-label="Header name"
              onChange={(e) => setHeaders(renameHeader(headers, k, e.target.value))}
            />
            <input
              className="input mono" value={v} placeholder="value or {{ secrets.NAME }}" spellCheck={false} aria-label="Header value"
              onChange={(e) => setHeaders({ ...headers, [k]: e.target.value })}
            />
            <button className="icon-btn" aria-label="Remove header" onClick={() => {
              const { [k]: _gone, ...rest } = headers;
              setHeaders(rest);
            }}><X size={14} /></button>
            {!HEADER_NAME.test(k) && <div className="help help-error">Header names use letters, digits and - only.</div>}
            {v.length > HTTP_LIMITS.headerValueLength && <div className="help help-error">Values can have at most {HTTP_LIMITS.headerValueLength} characters.</div>}
          </div>
        ))}
        <button className="link-btn" disabled={atHeaderLimit} onClick={() => setHeaders(addHeaderRow(headers))}>
          + Add header{atHeaderLimit ? ` (at most ${HTTP_LIMITS.headers})` : ""}
        </button>
        <div className="help">
          <strong>Secrets</strong>{" "}
          {secretsError ? <span className="help-error">could not be loaded: {secretsError.message}</span>
            : !secrets ? "are loading…"
            : secrets.length === 0 ? <>are keys kept on the server so they never show here. None are set up yet; ask an engineer to add one.</>
            : <>are keys kept on the server, never shown here. Use them in a header as <code>{"{{ secrets.NAME }}"}</code>:</>}
        </div>
        {secrets && secrets.length > 0 && (
          <ul className="secret-list">
            {secrets.map((s) => (
              <li key={s.name}>
                <code>{s.name}</code>
                <span className="help">only sent to {s.hosts.join(", ")}</span>
                <button className="link-btn" disabled={atHeaderLimit} onClick={() => setHeaders(addSecretHeader(headers, s.name))}>Add as Authorization header</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="field">
        <div className="field-head"><label>Reshape the response (optional)</label></div>
        <textarea
          className="input textarea mono" rows={3} spellCheck={false} value={http.transform ?? ""}
          placeholder={'{ "temp": current.temperature_2m }'}
          onChange={(e) => setHttp({ transform: e.target.value === "" ? undefined : e.target.value })}
        />
        <div className="help">
          Picks and renames the parts of the response you need, so bindings stay short. Example: <code>{'{ "temp": current.temperature_2m }'}</code>.{" "}
          <Counter n={(http.transform ?? "").length} max={HTTP_LIMITS.transformLength} />
        </div>
      </div>

      <div className="field">
        <button className="btn btn-small" disabled={test.state === "running"} onClick={() => void runTest()}>
          {test.state === "running" ? <><Loader2 size={14} className="spin" /> Testing…</> : <><Play size={14} /> Test request</>}
        </button>
        <div className="help">Sends the request now and shows what comes back. Nothing is saved unless you choose to.</div>
      </div>

      {test.state === "failed" && <div className="help help-error" role="alert">{test.message}</div>}
      {result && (
        <div className="test-result">
          {result.ok ? (
            <div className="test-meta">
              <strong>Status {result.status}</strong> · {result.durationMs} ms · {formatBytes(result.bytes)}
            </div>
          ) : (
            <div className="help help-error">The request did not work.</div>
          )}
          <IssueList issues={result.issues} />
          {result.ok && (
            <>
              <div className="seg seg-small" role="tablist">
                <button role="tab" aria-selected={tab === "result"} className={tab === "result" ? "is-on" : ""} onClick={() => setTab("result")}>Result</button>
                <button role="tab" aria-selected={tab === "raw"} className={tab === "raw" ? "is-on" : ""} onClick={() => setTab("raw")}>Raw response</button>
              </div>
              {tab === "result" ? (
                result.output === undefined
                  ? <div className="help">The transform returned nothing.</div>
                  : <JsonTree value={result.output} rootPath={ds.id} />
              ) : (
                <>
                  {http.transform && <div className="help">This is the data before your transform, so these names are not usable in bindings.</div>}
                  <JsonTree value={result.body} rootPath={ds.id} copyable={!http.transform} />
                </>
              )}
              <div className="sample-actions">
                <button
                  className="btn btn-small" disabled={!sampleCheck?.ok}
                  title={sampleCheck && !sampleCheck.ok ? sampleCheck.reason : undefined}
                  onClick={() => onChange({ ...ds, sample: result.body })}
                >Use as sample data</button>
                {sampleCheck && <span className={sampleCheck.ok ? "help" : "help help-error"}>
                  {sampleCheck.ok ? `${formatBytes(sampleCheck.bytes)} (limit ${formatBytes(SAMPLE_MAX_BYTES)})` : sampleCheck.reason}
                </span>}
              </div>
            </>
          )}
        </div>
      )}
      {hasSample && (
        <div className="sample-actions">
          <span className="help">Previews with sample data use the saved response ({formatBytes(checkSample(ds.sample).bytes)}).</span>
          <button className="link-btn" onClick={clearSample}>Remove sample</button>
        </div>
      )}
    </div>
  );
}
