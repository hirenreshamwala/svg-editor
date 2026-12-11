import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Maximize2,
  Minimize2,
  RotateCcw,
  Wand2,
  X,
} from 'lucide-react';
import type { LayerGroup, VectorDocument, VectorElement } from '../types/vector.ts';
import {
  formatSvgCode,
  parseSvgCode,
  serializeDocumentToSvg,
  serializeElementsSnippet,
} from '../utils/svgEngine.ts';

interface SvgCodeEditorProps {
  doc: VectorDocument;
  selectedIds: string[];
  onApplyDocumentCode: (next: {
    width?: number;
    height?: number;
    background?: string;
    elements: VectorElement[];
    groups?: LayerGroup[];
  }) => void;
  onApplySelectionCode: (replacementElements: VectorElement[]) => void;
  onClose: () => void;
}

type CodeScope = 'document' | 'selection';

/** Lightweight, safe XML/SVG syntax highlighter returning React nodes (zero raw HTML injection) */
function renderHighlightedSvg(code: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(<!--[\s\S]*?-->)|(<\/?[a-zA-Z][\w:-]*)|(\/?>)|([a-zA-Z_:][\w:.-]*)(=)("[^"]*"|'[^']*')/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(
        <span key={key++} className="text-neutral-800 dark:text-neutral-200">
          {code.slice(lastIndex, match.index)}
        </span>
      );
    }

    if (match[1]) {
      // XML comment
      tokens.push(
        <span key={key++} className="text-neutral-400 dark:text-neutral-500 italic">
          {match[1]}
        </span>
      );
    } else if (match[2]) {
      // Opening or closing tag name
      tokens.push(
        <span key={key++} className="text-blue-600 dark:text-blue-400 font-medium">
          {match[2]}
        </span>
      );
    } else if (match[3]) {
      // Tag closing bracket
      tokens.push(
        <span key={key++} className="text-blue-600 dark:text-blue-400">
          {match[3]}
        </span>
      );
    } else if (match[4]) {
      // Attribute name = "value"
      tokens.push(
        <React.Fragment key={key++}>
          <span className="text-teal-700 dark:text-teal-300">{match[4]}</span>
          <span className="text-neutral-400 dark:text-neutral-500">{match[5]}</span>
          <span className="text-amber-700 dark:text-amber-300">{match[6]}</span>
        </React.Fragment>
      );
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < code.length) {
    tokens.push(
      <span key={key++} className="text-neutral-800 dark:text-neutral-200">
        {code.slice(lastIndex)}
      </span>
    );
  }

  // Trailing newline ensures mirror height matches textarea scrollHeight
  tokens.push(<span key="eof">{'\n'}</span>);
  return tokens;
}

export const SvgCodeEditor: React.FC<SvgCodeEditorProps> = ({
  doc,
  selectedIds,
  onApplyDocumentCode,
  onApplySelectionCode,
  onClose,
}) => {
  const [scope, setScope] = useState<CodeScope>('document');
  const [autoApply, setAutoApply] = useState(true);
  const [height, setHeight] = useState(250);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const skipNextCanonicalSyncRef = useRef<boolean>(false);
  const debounceRef = useRef<number | null>(null);

  const selectedElements = useMemo(
    () => doc.elements.filter((el) => selectedIds.includes(el.id)),
    [doc.elements, selectedIds]
  );

  // Fall back to full document scope if selection clears
  const effectiveScope: CodeScope =
    scope === 'selection' && selectedElements.length > 0 ? 'selection' : 'document';

  const canonicalCode = useMemo(() => {
    if (effectiveScope === 'selection') {
      return serializeElementsSnippet(selectedElements, 2);
    }
    return serializeDocumentToSvg(doc, {
      includeBackground: doc.background !== 'transparent',
      minify: false,
      precision: 2,
    });
  }, [doc, selectedElements, effectiveScope]);

  const [code, setCode] = useState<string>(canonicalCode);

  // Sync external canvas/collaborator updates into the editor without disturbing cursor during own auto-apply
  useEffect(() => {
    if (skipNextCanonicalSyncRef.current) {
      skipNextCanonicalSyncRef.current = false;
      return;
    }
    setCode(canonicalCode);
    setIsDirty(false);
    setError(null);
  }, [canonicalCode]);

  // Reset editor text immediately when switching scope
  useEffect(() => {
    skipNextCanonicalSyncRef.current = false;
    setCode(canonicalCode);
    setIsDirty(false);
    setError(null);
  }, [effectiveScope]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyCode = useCallback(
    (source: string) => {
      const parsed = parseSvgCode(source, effectiveScope === 'selection');
      if (!parsed.ok) {
        setError(parsed.error);
        return false;
      }
      setError(null);
      skipNextCanonicalSyncRef.current = true;
      setIsDirty(false);

      if (effectiveScope === 'selection') {
        onApplySelectionCode(parsed.elements);
      } else {
        onApplyDocumentCode({
          width: parsed.width,
          height: parsed.height,
          background: parsed.background ?? 'transparent',
          elements: parsed.elements,
          groups: parsed.groups,
        });
      }
      return true;
    },
    [effectiveScope, onApplyDocumentCode, onApplySelectionCode]
  );

  const handleCodeChange = (nextVal: string) => {
    setCode(nextVal);
    setIsDirty(true);

    // Live XML validation feedback
    const check = parseSvgCode(nextVal, effectiveScope === 'selection');
    if (!check.ok) {
      setError(check.error);
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      return;
    }
    setError(null);

    if (autoApply) {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        applyCode(nextVal);
      }, 420);
    }
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  // Scroll synchronization across textarea, syntax mirror, and line-number gutter
  const handleScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  // Drag-to-resize top border of code drawer
  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const maxH = Math.round(window.innerHeight * 0.72);

    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      setExpanded(false);
      setHeight(Math.max(150, Math.min(maxH, startH + delta)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      applyCode(code);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = `${code.slice(0, start)}  ${code.slice(end)}`;
      handleCodeChange(next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 2;
      });
    }
  };

  const handleFormat = () => {
    const formatted = formatSvgCode(code);
    setCode(formatted);
    if (autoApply) {
      applyCode(formatted);
    } else {
      setIsDirty(true);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const lineCount = useMemo(() => Math.max(1, code.split('\n').length), [code]);
  const highlighted = useMemo(() => renderHighlightedSvg(code), [code]);

  return (
    <section
      aria-label="SVG Code Editor"
      style={{ height: expanded ? '62vh' : `${height}px` }}
      className="shrink-0 flex flex-col bg-white dark:bg-[#16191E] border-t border-neutral-200 dark:border-[#2A2F38] z-10"
    >
      {/* Top Drag Resize Handle */}
      <div
        onPointerDown={handleResizePointerDown}
        className="h-1.5 -mt-0.5 cursor-ns-resize hover:bg-blue-500/35 active:bg-blue-500/55 transition-colors shrink-0"
        title="Drag to resize code editor"
      />

      {/* Code Editor Header Toolbar */}
      <div className="h-9 shrink-0 px-3 flex items-center justify-between gap-3 border-b border-neutral-200 dark:border-[#2A2F38] bg-neutral-50/70 dark:bg-[#1A1D22]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200 whitespace-nowrap shrink-0">
            <Code2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>SVG Code</span>
          </div>

          {/* Scope Segmented Toggle */}
          <div className="flex items-center p-0.5 rounded-md bg-neutral-200/70 dark:bg-[#121417] text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setScope('document')}
              className={`px-2 py-0.5 rounded font-medium transition-colors whitespace-nowrap ${
                effectiveScope === 'document'
                  ? 'bg-white dark:bg-[#252A33] text-neutral-900 dark:text-white shadow-2xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              Full SVG
            </button>
            <button
              type="button"
              disabled={selectedElements.length === 0}
              onClick={() => setScope('selection')}
              className={`px-2 py-0.5 rounded font-medium transition-colors whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none ${
                effectiveScope === 'selection'
                  ? 'bg-white dark:bg-[#252A33] text-neutral-900 dark:text-white shadow-2xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              Selection{selectedElements.length > 0 ? ` (${selectedElements.length})` : ''}
            </button>
          </div>

          {/* Validation / Sync Readout (plain text, zero pill clutter) */}
          <div className="hidden md:flex items-center gap-1.5 text-[11px] min-w-0">
            {error ? (
              <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 truncate">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{error}</span>
              </span>
            ) : isDirty ? (
              <span className="text-amber-600 dark:text-amber-400 whitespace-nowrap">
                {autoApply ? 'Updating canvas...' : 'Unsaved edits'}
              </span>
            ) : (
              <span className="text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                Synced with canvas
              </span>
            )}
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <label className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-neutral-600 dark:text-neutral-300 cursor-pointer mr-1 whitespace-nowrap">
            <input
              type="checkbox"
              checked={autoApply}
              onChange={(e) => setAutoApply(e.target.checked)}
              className="rounded accent-blue-600"
            />
            <span>Auto-apply</span>
          </label>

          <button
            type="button"
            onClick={handleFormat}
            title="Format SVG markup"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
          >
            <Wand2 className="w-3 h-3" />
            <span className="hidden sm:inline">Format</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            title="Copy SVG code"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>

          {isDirty && (
            <button
              type="button"
              onClick={() => {
                setCode(canonicalCode);
                setIsDirty(false);
                setError(null);
              }}
              title="Reset to canvas state"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden sm:inline">Reset</span>
            </button>
          )}

          {(!autoApply || isDirty) && (
            <button
              type="button"
              disabled={Boolean(error)}
              onClick={() => applyCode(code)}
              title="Apply code to canvas (Ctrl+Enter)"
              className="px-2.5 py-1 text-[11px] font-semibold rounded bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              Apply
            </button>
          )}

          <div className="w-px h-4 bg-neutral-200 dark:bg-neutral-700 mx-0.5" />

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            title={expanded ? 'Restore height' : 'Expand code editor'}
            aria-label={expanded ? 'Restore height' : 'Expand code editor'}
            className="p-1 rounded text-neutral-500 dark:text-neutral-400 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close code editor"
            aria-label="Close code editor"
            className="p-1 rounded text-neutral-500 dark:text-neutral-400 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Mobile/Narrow Error Banner */}
      {error && (
        <div className="md:hidden px-3 py-1.5 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900/60 text-[11px] text-red-700 dark:text-red-300 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{error}</span>
        </div>
      )}

      {/* Editor Surface: Gutter + Highlighted Mirror + Transparent Textarea */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden bg-white dark:bg-[#13161B]">
        {/* Line Numbers Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-11 shrink-0 overflow-hidden py-3 pr-2.5 text-right font-mono-tabular text-[12px] leading-[20px] text-neutral-400 dark:text-neutral-600 bg-neutral-50/70 dark:bg-[#171A20] border-r border-neutral-200/80 dark:border-[#232730] select-none"
        >
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>

        {/* Layered Syntax Mirror + Editable Textarea */}
        <div className="relative flex-1 min-w-0 h-full overflow-hidden">
          <pre
            ref={preRef}
            aria-hidden="true"
            className="absolute inset-0 m-0 p-3 font-mono-tabular text-[12.5px] leading-[20px] whitespace-pre overflow-hidden pointer-events-none"
          >
            {highlighted}
          </pre>
          <textarea
            ref={textareaRef}
            value={code}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label="Editable SVG code"
            onChange={(e) => handleCodeChange(e.target.value)}
            onScroll={handleScroll}
            onKeyDown={handleKeyDown}
            className="absolute inset-0 w-full h-full m-0 p-3 font-mono-tabular text-[12.5px] leading-[20px] whitespace-pre overflow-auto bg-transparent text-transparent caret-neutral-900 dark:caret-neutral-100 outline-none resize-none selection:bg-blue-500/25"
          />
        </div>
      </div>
    </section>
  );
};
