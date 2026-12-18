// Right column "JSON" tab. Monaco validates against widget-definition.schema.json; valid JSON round-trips
// into the tree, invalid JSON shows an error and leaves the tree untouched.
import Editor from "@monaco-editor/react";
import type { WidgetDefinition } from "@widgfred/schema";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { checkDefinitionShape } from "../lib/definition.ts";
import { monaco } from "./monacoSetup.ts";

interface Props {
  value: WidgetDefinition;
  onApply: (def: WidgetDefinition) => void;
}

interface Problem { message: string; line: number }

export default function JsonView({ value, onApply }: Props) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const applied = useRef(JSON.stringify(value));

  // The tree changed from elsewhere: refresh the text, unless it is the echo of our own edit.
  useEffect(() => {
    const now = JSON.stringify(value);
    if (now !== applied.current) {
      applied.current = now;
      setText(JSON.stringify(value, null, 2));
      setParseError(null);
    }
  }, [value]);

  const onChange = (next: string | undefined) => {
    const raw = next ?? "";
    setText(raw);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      setParseError(`Invalid JSON: ${(e as Error).message}`);
      return;
    }
    const problem = checkDefinitionShape(parsed, value.id);
    if (problem) {
      setParseError(problem);
      return;
    }
    setParseError(null);
    applied.current = JSON.stringify(parsed);
    onApply(parsed as WidgetDefinition);
  };

  const subscribed = useRef<{ dispose(): void } | null>(null);
  useEffect(() => () => subscribed.current?.dispose(), []);

  const schemaProblems = problems.length;
  const ok = !parseError && schemaProblems === 0;

  return (
    <div className="json-view">
      <div className="json-editor">
        <Editor
          height="100%"
          language="json"
          path="inmemory://widgfred/definition.json"
          value={text}
          theme="vs"
          onChange={onChange}
          loading={<div className="muted pad">Loading editor…</div>}
          onMount={(editor) => {
            const model = editor.getModel();
            if (!model) return;
            const read = () =>
              setProblems(
                monaco.editor
                  .getModelMarkers({ resource: model.uri })
                  .filter((m) => m.severity >= monaco.MarkerSeverity.Warning)
                  .map((m) => ({ message: m.message, line: m.startLineNumber })),
              );
            read();
            subscribed.current = monaco.editor.onDidChangeMarkers((uris) => {
              if (uris.some((u) => u.toString() === model.uri.toString())) read();
            });
          }}
          options={{
            minimap: { enabled: false },
            fontSize: 12,
            tabSize: 2,
            scrollBeyondLastLine: false,
            automaticLayout: true,
            wordWrap: "on",
            renderLineHighlight: "none",
            padding: { top: 8 },
            fixedOverflowWidgets: true,
          }}
        />
      </div>
      <div className={`json-status ${ok ? "ok" : "bad"}`}>
        {parseError ? (
          <>
            <CircleAlert size={14} />
            <div>
              <strong>{parseError}</strong>
              <div>The tree keeps the last valid version until this is fixed.</div>
            </div>
          </>
        ) : schemaProblems > 0 ? (
          <>
            <CircleAlert size={14} />
            <div>
              <strong>{schemaProblems} schema problem{schemaProblems === 1 ? "" : "s"}</strong>
              <ul>
                {problems.slice(0, 3).map((p, i) => <li key={i}>line {p.line}: {p.message}</li>)}
              </ul>
            </div>
          </>
        ) : (
          <>
            <CircleCheck size={14} /> Valid. Edits here update the tree and the preview.
          </>
        )}
      </div>
    </div>
  );
}
