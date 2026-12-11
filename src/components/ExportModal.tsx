import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, X } from 'lucide-react';
import type { VectorDocument } from '../types/vector.ts';
import { serializeDocumentToReactTsx, serializeDocumentToSvg } from '../utils/svgEngine.ts';

interface ExportModalProps {
  doc: VectorDocument;
  selectedIds: string[];
  onClose: () => void;
}

type ExportFormat = 'svg' | 'png' | 'jpg' | 'webp' | 'tsx';

export const ExportModal: React.FC<ExportModalProps> = ({ doc, selectedIds, onClose }) => {
  const [format, setFormat] = useState<ExportFormat>('svg');
  const [includeBackground, setIncludeBackground] = useState(doc.background !== 'transparent');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [minify, setMinify] = useState(false);
  const [precision, setPrecision] = useState(2);
  const [scale, setScale] = useState(2);
  const [quality, setQuality] = useState(0.92);
  const [copied, setCopied] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const svgMarkup = useMemo(
    () =>
      serializeDocumentToSvg(doc, {
        includeBackground: format === 'jpg' ? true : includeBackground,
        minify,
        precision,
        selectedOnly: selectedOnly && selectedIds.length > 0,
        selectedIds,
      }),
    [doc, format, includeBackground, minify, precision, selectedOnly, selectedIds]
  );

  const codeOutput = useMemo(() => {
    if (format === 'tsx') {
      return serializeDocumentToReactTsx(doc, {
        includeBackground,
        minify: false,
        precision,
        selectedOnly: selectedOnly && selectedIds.length > 0,
        selectedIds,
      });
    }
    return svgMarkup;
  }, [doc, format, includeBackground, precision, selectedOnly, selectedIds, svgMarkup]);

  const previewSvg = useMemo(
    () =>
      serializeDocumentToSvg(doc, {
        includeBackground: format === 'jpg' ? true : includeBackground,
        minify: false,
        precision: 2,
        selectedOnly: selectedOnly && selectedIds.length > 0,
        selectedIds,
      }),
    [doc, format, includeBackground, selectedOnly, selectedIds]
  );

  const byteSize = useMemo(() => new Blob([codeOutput]).size, [codeOutput]);

  const slug =
    doc.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'vector-design';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeOutput);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard fallback
    }
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownload = async () => {
    if (format === 'svg') {
      triggerDownload(new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }), `${slug}.svg`);
      return;
    }
    if (format === 'tsx') {
      triggerDownload(new Blob([codeOutput], { type: 'text/plain;charset=utf-8' }), `${slug}.tsx`);
      return;
    }

    // Rasterize SVG via offscreen Canvas
    setIsExporting(true);
    try {
      const svgForRaster = serializeDocumentToSvg(doc, {
        includeBackground: format === 'jpg' ? true : includeBackground,
        minify: false,
        precision: 2,
        selectedOnly: selectedOnly && selectedIds.length > 0,
        selectedIds,
      });

      // Extract exported dimensions from viewBox
      const vbMatch = svgForRaster.match(/viewBox="([^"]+)"/);
      let outW = doc.width;
      let outH = doc.height;
      if (vbMatch) {
        const parts = vbMatch[1].split(/\s+/).map(Number);
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
          outW = parts[2];
          outH = parts[3];
        }
      }

      const svgBlob = new Blob([svgForRaster], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);

      await new Promise<void>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(outW * scale);
          canvas.height = Math.round(outH * scale);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            reject(new Error('Canvas context unavailable'));
            return;
          }
          if (format === 'jpg') {
            ctx.fillStyle = doc.background === 'transparent' ? '#FFFFFF' : doc.background;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);

          const mime =
            format === 'png' ? 'image/png' : format === 'jpg' ? 'image/jpeg' : 'image/webp';
          canvas.toBlob(
            (blob) => {
              if (blob) {
                triggerDownload(blob, `${slug}@${scale}x.${format}`);
              }
              resolve();
            },
            mime,
            format === 'png' ? undefined : quality
          );
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('Failed to render SVG'));
        };
        img.src = url;
      });
    } finally {
      setIsExporting(false);
    }
  };

  const isCodeFormat = format === 'svg' || format === 'tsx';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#1A1D22] border border-neutral-200 dark:border-[#2A2F38] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-[#2A2F38]">
          <div>
            <h2
              id="export-modal-title"
              className="font-display font-semibold text-base text-neutral-900 dark:text-neutral-100"
            >
              Export Vector
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono-tabular">
              {doc.name} · {doc.width} × {doc.height} px
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-md text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-neutral-200 dark:divide-[#2A2F38]">
          {/* Preview Column */}
          <div className="md:col-span-7 p-5 flex flex-col gap-3">
            <div className="relative h-64 rounded-lg border border-neutral-200 dark:border-[#2A2F38] checkerboard-bg flex items-center justify-center p-4 overflow-hidden">
              <div
                className="max-w-full max-h-full [&>svg]:max-w-full [&>svg]:max-h-56 [&>svg]:w-auto [&>svg]:h-auto shadow-sm"
                dangerouslySetInnerHTML={{ __html: previewSvg }}
              />
            </div>

            <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
              <span className="font-mono-tabular">
                {isCodeFormat
                  ? `${(byteSize / 1024).toFixed(2)} KB · ${format.toUpperCase()}`
                  : `${Math.round(doc.width * scale)} × ${Math.round(doc.height * scale)} px · ${format.toUpperCase()}`}
              </span>
              {isCodeFormat && (
                <button
                  type="button"
                  onClick={() => setShowCode((s) => !s)}
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{showCode ? 'Hide Code' : 'Inspect Code'}</span>
                </button>
              )}
            </div>

            {showCode && isCodeFormat && (
              <pre className="max-h-40 overflow-auto p-3 rounded-lg bg-neutral-100 dark:bg-[#121417] border border-neutral-200 dark:border-[#2A2F38] text-[11px] font-mono-tabular text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap break-all">
                {codeOutput}
              </pre>
            )}
          </div>

          {/* Options Column */}
          <div className="md:col-span-5 p-5 flex flex-col justify-between gap-5">
            <div className="space-y-4 text-xs">
              {/* Format Tabs */}
              <div>
                <label className="block font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Format
                </label>
                <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#121417]">
                  {(['svg', 'png', 'jpg', 'webp', 'tsx'] as ExportFormat[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFormat(f)}
                      className={`py-1.5 rounded-md font-medium uppercase text-[11px] transition-colors ${
                        format === f
                          ? 'bg-white dark:bg-[#23272F] text-neutral-900 dark:text-white shadow-xs'
                          : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {/* Raster Scale */}
              {!isCodeFormat && (
                <div>
                  <label className="block font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                    Resolution Scale
                  </label>
                  <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#121417]">
                    {[1, 2, 3, 4].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScale(s)}
                        className={`py-1.5 rounded-md font-mono-tabular font-medium transition-colors ${
                          scale === s
                            ? 'bg-white dark:bg-[#23272F] text-neutral-900 dark:text-white shadow-xs'
                            : 'text-neutral-500 dark:text-neutral-400'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Quality Slider for JPG/WebP */}
              {(format === 'jpg' || format === 'webp') && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium text-neutral-700 dark:text-neutral-300">Quality</span>
                    <span className="font-mono-tabular text-neutral-500">{Math.round(quality * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={1}
                    step={0.02}
                    value={quality}
                    onChange={(e) => setQuality(parseFloat(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              )}

              {/* SVG Precision */}
              {isCodeFormat && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium text-neutral-700 dark:text-neutral-300">
                      Decimal Precision
                    </span>
                    <span className="font-mono-tabular text-neutral-500">{precision}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#121417]">
                    {[1, 2, 3].map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPrecision(p)}
                        className={`py-1 rounded-md font-mono-tabular font-medium transition-colors ${
                          precision === p
                            ? 'bg-white dark:bg-[#23272F] text-neutral-900 dark:text-white shadow-xs'
                            : 'text-neutral-500 dark:text-neutral-400'
                        }`}
                      >
                        {p} dec
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Checkboxes */}
              <div className="space-y-2 pt-1">
                {format !== 'jpg' && (
                  <label className="flex items-center gap-2.5 cursor-pointer text-neutral-700 dark:text-neutral-300">
                    <input
                      type="checkbox"
                      checked={includeBackground}
                      onChange={(e) => setIncludeBackground(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Include artboard background</span>
                  </label>
                )}

                {selectedIds.length > 0 && (
                  <label className="flex items-center gap-2.5 cursor-pointer text-neutral-700 dark:text-neutral-300">
                    <input
                      type="checkbox"
                      checked={selectedOnly}
                      onChange={(e) => setSelectedOnly(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Export selected layers only ({selectedIds.length})</span>
                  </label>
                )}

                {format === 'svg' && (
                  <label className="flex items-center gap-2.5 cursor-pointer text-neutral-700 dark:text-neutral-300">
                    <input
                      type="checkbox"
                      checked={minify}
                      onChange={(e) => setMinify(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Minify SVG output</span>
                  </label>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-3 border-t border-neutral-200 dark:border-[#2A2F38]">
              <button
                type="button"
                disabled={isExporting}
                onClick={handleDownload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                <span>{isExporting ? 'Rendering...' : `Download ${format.toUpperCase()}`}</span>
              </button>

              {isCodeFormat && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-medium transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Copied to Clipboard</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy {format === 'tsx' ? 'React TSX' : 'SVG Markup'}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
