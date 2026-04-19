import {
  useCallback,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { EditorView, highlightActiveLine, lineNumbers, placeholder } from "@codemirror/view";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { xml } from "@codemirror/lang-xml";
import { html } from "@codemirror/lang-html";
import { sql } from "@codemirror/lang-sql";
import { css } from "@codemirror/lang-css";
import { markdown } from "@codemirror/lang-markdown";
import type {
  ToolControlDefinition,
  ToolDefinition,
  ToolResult,
} from "../../features/tools/types";
import { useDebouncedValue } from "../../lib/useDebouncedValue";

export type ToolWorkspaceHandle = {
  focusPrimaryInput: () => void;
};

type ToolWorkspaceProps = {
  tool: ToolDefinition;
  draft: string;
  controlDrafts: Record<string, string>;
  onDraftChange: (toolId: string, value: string) => void;
  onControlChange: (toolId: string, controlId: string, value: string) => void;
};

const IDLE_RESULT: ToolResult = {
  status: "idle",
  output: "",
};

export const ToolWorkspace = forwardRef<ToolWorkspaceHandle, ToolWorkspaceProps>(
function ToolWorkspace(
  {
    tool,
    draft,
    controlDrafts,
    onDraftChange,
    onControlChange,
  }: ToolWorkspaceProps,
  ref,
) {
  const [copyStatus, setCopyStatus] = useState("");
  const inputRef = useRef<ReactCodeMirrorRef | null>(null);
  const firstControlRef = useRef<HTMLElement | null>(null);
  const [controlValues, setControlValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (tool.controls ?? []).map((control) => [
        control.id,
        controlDrafts[control.id] ?? control.defaultValue,
      ]),
    ),
  );
  const resolvedInput = useMemo(
    () => tool.buildInput?.(draft, controlValues) ?? draft,
    [controlValues, draft, tool],
  );
  const debouncedDraft = useDebouncedValue(draft, tool.debounceMs ?? 0);

  const result = useMemo(() => {
    const activeInput =
      tool.debounceMs && tool.debounceMs > 0
        ? tool.buildInput?.(debouncedDraft, controlValues) ?? debouncedDraft
        : resolvedInput;

    if (!activeInput.trim()) {
      return IDLE_RESULT;
    }

    return tool.run(activeInput);
  }, [controlValues, debouncedDraft, resolvedInput, tool]);

  useEffect(() => {
    if (!copyStatus) {
      return;
    }

    const timer = window.setTimeout(() => setCopyStatus(""), 1600);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  useImperativeHandle(ref, () => ({
    focusPrimaryInput() {
      if (firstControlRef.current) {
        firstControlRef.current.focus();
        return;
      }

      inputRef.current?.view?.focus();
    },
  }));

  const editorExtensions = useMemo(
    () => buildEditorExtensions(tool, draft.length === 0 ? tool.example : ""),
    [draft.length, tool],
  );
  const handleEditorChange = useCallback(
    (value: string) => {
      onDraftChange(tool.id, value);
    },
    [onDraftChange, tool.id],
  );
  const handleControlChange = useCallback(
    (control: ToolControlDefinition, nextValue: string) => {
      if (control.type === "number" && nextValue !== "" && !/^-?\d*$/.test(nextValue)) {
        return;
      }

      setControlValues((current) => ({
        ...current,
        [control.id]: nextValue,
      }));
      onControlChange(tool.id, control.id, nextValue);
    },
    [onControlChange, tool.id],
  );
  const setFirstControlRef = useCallback(
    (element: HTMLElement | null) => {
      firstControlRef.current = element;
    },
    [],
  );

  return (
    <div className="tool-workspace__surface">
      <div className="tool-workspace__header">
        {copyStatus ? (
          <span className="tool-workspace__copy-status">{copyStatus}</span>
        ) : null}
      </div>

      <div className="tool-workspace__body">
        <section className="tool-workspace__panel">
          <div className="tool-workspace__textarea-wrap">
            <p className="tool-workspace__label">Input</p>
            {tool.controls?.length ? (
              <div className="tool-workspace__controls">
                {tool.controls.map((control, index) => (
                  <label key={control.id} className="tool-workspace__control">
                    <span className="tool-workspace__control-label">{control.label}</span>
                    {control.type === "select" ? (
                      <select
                        ref={index === 0 ? setFirstControlRef : undefined}
                        className="tool-workspace__select"
                        value={controlValues[control.id] ?? control.defaultValue}
                        onChange={(event) => {
                          handleControlChange(control, event.target.value);
                        }}
                      >
                        {control.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        ref={index === 0 ? setFirstControlRef : undefined}
                        className="tool-workspace__control-input"
                        type="number"
                        inputMode={control.inputMode}
                        min={control.min}
                        max={control.max}
                        step={control.step ?? 1}
                        value={controlValues[control.id] ?? control.defaultValue}
                        onChange={(event) => {
                          handleControlChange(control, event.target.value);
                        }}
                      />
                    )}
                  </label>
                ))}
              </div>
            ) : null}
            <div className="tool-workspace__editor-shell">
              <CodeMirror
                ref={inputRef}
                className="tool-workspace__editor"
                value={draft}
                height="20rem"
                basicSetup={{
                  foldGutter: false,
                  searchKeymap: false,
                  dropCursor: false,
                  allowMultipleSelections: false,
                  indentOnInput: true,
                }}
                extensions={editorExtensions}
                onChange={handleEditorChange}
              />
            </div>
          </div>
        </section>

        <section className="tool-workspace__panel">
          <div className="tool-workspace__textarea-wrap">
            <p className="tool-workspace__label">Output</p>
            <div className="tool-workspace__panel-state">
              <OutputView tool={tool} result={result} onCopyStatus={setCopyStatus} />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
});

function OutputView({
  tool,
  result,
  onCopyStatus,
}: {
  tool: ToolDefinition;
  result: ToolResult;
  onCopyStatus: (value: string) => void;
}) {
  if (result.status === "error") {
    return <div className="tool-workspace__output-block is-error">{result.errorMessage}</div>;
  }

  if (!result.output) {
    return <div className="tool-workspace__output-empty" />;
  }

  async function handleCopyOutput() {
    await copyToClipboard(
      result.output,
      onCopyStatus,
      "Copied output to clipboard.",
    );
  }

  if (tool.group === "Date & Time" || tool.outputMode === "structured") {
    return (
      <div className="tool-workspace__output-stack">
        <div className="tool-workspace__output-float-wrap">
          <button
            type="button"
            className="tool-workspace__meta-copy tool-workspace__output-copy"
            onClick={handleCopyOutput}
          >
            Copy Output
          </button>
          <div className="tool-workspace__output-primary">{result.output}</div>
        </div>
        <SummaryGrid tool={tool} meta={result.meta} onCopyStatus={onCopyStatus} />
      </div>
    );
  }

  if (tool.outputMode === "json") {
    return (
      <div className="tool-workspace__output-stack">
        <div className="tool-workspace__output-float-wrap">
          <button
            type="button"
            className="tool-workspace__meta-copy tool-workspace__output-copy"
            onClick={handleCopyOutput}
          >
            Copy Output
          </button>
          <pre className="tool-workspace__output-block">{result.output}</pre>
        </div>
        <SummaryGrid tool={tool} meta={result.meta} onCopyStatus={onCopyStatus} />
      </div>
    );
  }

  return (
    <div className="tool-workspace__output-stack">
      <div className="tool-workspace__output-float-wrap">
        <button
          type="button"
          className="tool-workspace__meta-copy tool-workspace__output-copy"
          onClick={handleCopyOutput}
        >
          Copy Output
        </button>
        <div className="tool-workspace__output-block">{result.output}</div>
      </div>
      <SummaryGrid tool={tool} meta={result.meta} onCopyStatus={onCopyStatus} />
    </div>
  );
}

function SummaryGrid({
  tool,
  meta,
  onCopyStatus,
}: {
  tool: ToolDefinition;
  meta?: ToolResult["meta"];
  onCopyStatus: (value: string) => void;
}) {
  if (!meta?.length) {
    return null;
  }

  return (
    <div className="tool-workspace__summary">
      <p className="tool-workspace__label">Summary</p>
      <div className="tool-workspace__meta-grid">
        {meta.map((item) => (
          <div key={`${tool.id}-${item.label}`} className="tool-workspace__meta-card">
            <div className="tool-workspace__meta-row">
              <span className="tool-workspace__meta-label">{item.label}</span>
              <button
                type="button"
                className="tool-workspace__meta-copy"
                onClick={() =>
                  copyToClipboard(
                    item.value,
                    onCopyStatus,
                    `Copied ${item.label} to clipboard.`,
                  )
                }
              >
                Copy
              </button>
            </div>
            <strong className="tool-workspace__meta-value">{item.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

async function copyToClipboard(
  value: string,
  onStatusChange: (message: string) => void,
  successMessage: string,
) {
  try {
    await navigator.clipboard.writeText(value);
    onStatusChange(successMessage);
  } catch {
    onStatusChange("Failed to copy to clipboard.");
  }
}

function buildEditorExtensions(tool: ToolDefinition, emptyPlaceholder: string) {
  const key = `${tool.id} ${tool.title}`.toLowerCase();
  const extensions = [
    EditorView.lineWrapping,
    lineNumbers(),
    highlightActiveLine(),
  ];

  if (emptyPlaceholder) {
    extensions.push(placeholder(emptyPlaceholder));
  }

  if (tool.outputMode === "json" || key.includes("json")) {
    extensions.push(json());
    return extensions;
  }

  if (key.includes("yaml")) {
    extensions.push(yaml());
    return extensions;
  }

  if (key.includes("xml")) {
    extensions.push(xml());
    return extensions;
  }

  if (key.includes("html") || key.includes("jsx")) {
    extensions.push(html());
    return extensions;
  }

  if (key.includes("sql")) {
    extensions.push(sql());
    return extensions;
  }

  if (key.includes("css")) {
    extensions.push(css());
    return extensions;
  }

  if (key.includes("markdown")) {
    extensions.push(markdown());
    return extensions;
  }

  return extensions;
}
