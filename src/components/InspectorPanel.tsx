import React, { useEffect, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDownToLine,
  ArrowUpToLine,
  FlipHorizontal2,
  FlipVertical2,
  Grid3X3,
  Magnet,
  Spline,
  SplinePointer,
} from 'lucide-react';
import type {
  BlendMode,
  DashPattern,
  ElementPatch,
  PathElement,
  StrokeLinecap,
  StrokeLinejoin,
  ToolType,
  VectorDocument,
  VectorElement,
} from '../types/vector.ts';
import {
  computePathBounds,
  convertElementToPath,
  getPathD,
  isElementEffectivelyLocked,
  parseSimpleSvgPathD,
  resizeElementToBox,
  roundNum,
  translateElement,
} from '../utils/svgEngine.ts';

interface InspectorPanelProps {
  doc: VectorDocument;
  selectedElements: VectorElement[];
  tool: ToolType;
  showGrid: boolean;
  snapEnabled: boolean;
  onToggleGrid: () => void;
  onToggleSnap: () => void;
  onUpdateDoc: (patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>>) => void;
  onUpdateElement: (id: string, patch: Partial<VectorElement>, commitHistory?: boolean) => void;
  onBatchUpdateElements: (patches: ElementPatch[], commitHistory?: boolean) => void;
  onReplaceElement: (el: VectorElement) => void;
  onAlignElements: (mode: 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom') => void;
  onReorderStep: (direction: 'front' | 'back') => void;
  onSetTool: (tool: ToolType) => void;
}

const SWATCH_PALETTE = [
  '#0F172A',
  '#334155',
  '#64748B',
  '#FFFFFF',
  '#2563EB',
  '#0EA5E9',
  '#6366F1',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#8B5CF6',
];

const ARTBOARD_PRESETS = [
  { label: '800 × 600 (Canvas)', w: 800, h: 600 },
  { label: '1080 × 1080 (Square)', w: 1080, h: 1080 },
  { label: '1200 × 630 (Social)', w: 1200, h: 630 },
  { label: '1440 × 900 (Desktop)', w: 1440, h: 900 },
  { label: '512 × 512 (Icon)', w: 512, h: 512 },
];

const FONT_FAMILIES = [
  'Plus Jakarta Sans',
  'DM Sans',
  'Playfair Display',
  'JetBrains Mono',
  'Georgia',
];

interface NumberFieldProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}

const NumberField: React.FC<NumberFieldProps> = ({ label, value, min, max, step = 1, suffix, onChange }) => {
  const formatVal = (v: number) => (Number.isFinite(v) ? String(roundNum(v, 1)) : '0');
  const [draft, setDraft] = useState<string>(() => formatVal(value));
  const [focused, setFocused] = useState(false);
  const cancelBlurRef = React.useRef(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatVal(value));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw.trim());
    if (Number.isNaN(parsed)) {
      setDraft(formatVal(value));
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    const rounded = roundNum(next, 1);
    setDraft(String(rounded));
    if (rounded !== roundNum(value, 1)) {
      onChange(rounded);
    }
  };

  return (
    <label className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-neutral-100/80 dark:bg-[#121417] border border-transparent focus-within:border-blue-500/70 focus-within:bg-white dark:focus-within:bg-[#171A20] transition-colors">
      <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 select-none shrink-0">
        {label}
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        onFocus={(e) => {
          cancelBlurRef.current = false;
          setFocused(true);
          e.currentTarget.select();
        }}
        onChange={(e) => {
          const val = e.target.value;
          if (/^-?\d*\.?\d*$/.test(val)) {
            setDraft(val);
          }
        }}
        onBlur={() => {
          setFocused(false);
          if (cancelBlurRef.current) {
            cancelBlurRef.current = false;
            setDraft(formatVal(value));
            return;
          }
          commit(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelBlurRef.current = true;
            setDraft(formatVal(value));
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = parseFloat(draft);
            const current = Number.isNaN(base) ? value : base;
            const delta = (e.shiftKey ? 10 : 1) * step * (e.key === 'ArrowUp' ? 1 : -1);
            commit(String(current + delta));
          }
        }}
        className="w-full min-w-0 bg-transparent text-right text-xs font-mono-tabular text-neutral-900 dark:text-neutral-100 outline-none"
      />
      {suffix && <span className="text-[10px] text-neutral-400 shrink-0">{suffix}</span>}
    </label>
  );
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  doc,
  selectedElements,
  tool,
  showGrid,
  snapEnabled,
  onToggleGrid,
  onToggleSnap,
  onUpdateDoc,
  onUpdateElement,
  onBatchUpdateElements,
  onReplaceElement,
  onAlignElements,
  onReorderStep,
  onSetTool,
}) => {
  const single = selectedElements.length === 1 ? selectedElements[0] : null;
  const [pathDInput, setPathDInput] = useState('');
  const [showRawPath, setShowRawPath] = useState(false);

  useEffect(() => {
    if (single && single.type === 'path') {
      setPathDInput(getPathD(single, 2));
    } else {
      setShowRawPath(false);
    }
  }, [single]);

  const applyToSelected = (patch: Partial<VectorElement>) => {
    const unlocked = selectedElements.filter((el) => !isElementEffectivelyLocked(el, doc.groups));
    if (unlocked.length === 0) return;
    if (unlocked.length === 1) {
      onUpdateElement(unlocked[0].id, patch, true);
    } else {
      onBatchUpdateElements(
        unlocked.map((el) => ({ id: el.id, patch })),
        true
      );
    }
  };

  const handleFlip = (axis: 'h' | 'v') => {
    if (!single || isElementEffectivelyLocked(single, doc.groups)) return;
    if (single.type === 'path' && single.points.length > 0) {
      const cx = single.x + single.width / 2;
      const cy = single.y + single.height / 2;
      const mapX = (x: number) => (axis === 'h' ? roundNum(cx * 2 - x) : x);
      const mapY = (y: number) => (axis === 'v' ? roundNum(cy * 2 - y) : y);
      const points = single.points.map((pt) => ({
        ...pt,
        x: mapX(pt.x),
        y: mapY(pt.y),
        inHandle: pt.inHandle ? { x: mapX(pt.inHandle.x), y: mapY(pt.inHandle.y) } : null,
        outHandle: pt.outHandle ? { x: mapX(pt.outHandle.x), y: mapY(pt.outHandle.y) } : null,
      }));
      onUpdateElement(single.id, { points, ...computePathBounds(points) }, true);
    } else if (single.type === 'line') {
      if (axis === 'h') {
        onUpdateElement(single.id, { x1: single.x2, x2: single.x1 }, true);
      } else {
        onUpdateElement(single.id, { y1: single.y2, y2: single.y1 }, true);
      }
    } else {
      onUpdateElement(single.id, { rotation: (single.rotation + 180) % 360 }, true);
    }
  };

  // No selection -> Artboard Inspector
  if (selectedElements.length === 0) {
    const isPresetSize = ARTBOARD_PRESETS.some((p) => p.w === doc.width && p.h === doc.height);

    return (
      <aside className="w-[268px] shrink-0 h-full overflow-y-auto bg-white dark:bg-[#1A1D22] border-l border-neutral-200 dark:border-[#2A2F38] text-xs select-none">
        <div className="p-3.5 border-b border-neutral-200 dark:border-[#2A2F38]">
          <h2 className="font-display font-semibold text-neutral-900 dark:text-neutral-100 text-[13px]">
            Artboard
          </h2>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
            Canvas dimensions and backdrop
          </p>
        </div>

        {/* Artboard Presets & Dimensions */}
        <div className="p-3.5 space-y-3 border-b border-neutral-200 dark:border-[#2A2F38]">
          <div>
            <label className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400 mb-1.5">
              Size Preset
            </label>
            <select
              value={`${doc.width}x${doc.height}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                if (w && h) onUpdateDoc({ width: w, height: h });
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-md bg-neutral-100/80 dark:bg-[#121417] text-neutral-800 dark:text-neutral-200 border border-transparent focus:border-blue-500/70 outline-none"
            >
              {!isPresetSize && (
                <option value={`${doc.width}x${doc.height}`}>
                  Custom ({doc.width} × {doc.height})
                </option>
              )}
              {ARTBOARD_PRESETS.map((p) => (
                <option key={p.label} value={`${p.w}x${p.h}`}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="W"
              value={doc.width}
              min={64}
              max={4096}
              onChange={(width) => onUpdateDoc({ width })}
            />
            <NumberField
              label="H"
              value={doc.height}
              min={64}
              max={4096}
              onChange={(height) => onUpdateDoc({ height })}
            />
          </div>
        </div>

        {/* Artboard Background */}
        <div className="p-3.5 space-y-2.5 border-b border-neutral-200 dark:border-[#2A2F38]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-neutral-800 dark:text-neutral-200">Background</span>
            <button
              type="button"
              onClick={() =>
                onUpdateDoc({ background: doc.background === 'transparent' ? '#FFFFFF' : 'transparent' })
              }
              className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              {doc.background === 'transparent' ? 'Make Solid' : 'Make Transparent'}
            </button>
          </div>

          {doc.background !== 'transparent' ? (
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={doc.background}
                onChange={(e) => onUpdateDoc({ background: e.target.value })}
                aria-label="Artboard background color"
                className="w-7 h-7 rounded-md cursor-pointer border border-neutral-200 dark:border-neutral-700 bg-transparent p-0.5"
              />
              <input
                type="text"
                value={doc.background.toUpperCase()}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  if (/^#[0-9a-fA-F]{6}$/.test(val)) onUpdateDoc({ background: val });
                }}
                aria-label="Artboard background hex"
                className="flex-1 px-2 py-1.5 rounded-md bg-neutral-100/80 dark:bg-[#121417] font-mono-tabular text-xs text-neutral-800 dark:text-neutral-200 outline-none focus:ring-1 focus:ring-blue-500/70"
              />
            </div>
          ) : (
            <div className="px-2.5 py-2 rounded-md checkerboard-bg border border-neutral-200 dark:border-neutral-700 text-[11px] text-neutral-600 dark:text-neutral-300 font-medium">
              Transparent SVG backdrop
            </div>
          )}

          <div className="grid grid-cols-6 gap-1.5 pt-1">
            {['#FFFFFF', '#F8FAFC', '#F1F5F9', '#111827', '#0F172A', '#1E293B'].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onUpdateDoc({ background: c })}
                style={{ backgroundColor: c }}
                className={`h-5 rounded border transition-transform hover:scale-105 ${
                  doc.background.toLowerCase() === c.toLowerCase()
                    ? 'border-blue-500 ring-1 ring-blue-500'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
                title={c}
                aria-label={`Set background to ${c}`}
              />
            ))}
          </div>
        </div>

        {/* Workspace Aids */}
        <div className="p-3.5 space-y-2">
          <span className="block font-medium text-neutral-800 dark:text-neutral-200 mb-1">
            Canvas Guides
          </span>
          <button
            type="button"
            onClick={onToggleGrid}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md border transition-colors ${
              showGrid
                ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                : 'border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800/60'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <Grid3X3 className="w-3.5 h-3.5" />
              Artboard Grid
            </span>
            <span className="text-[11px]">{showGrid ? 'On' : 'Off'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSnap}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md border transition-colors ${
              snapEnabled
                ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                : 'border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800/60'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <Magnet className="w-3.5 h-3.5" />
              Smart Alignment Snap
            </span>
            <span className="text-[11px]">{snapEnabled ? 'On' : 'Off'}</span>
          </button>
        </div>
      </aside>
    );
  }

  const primary = selectedElements[0];

  return (
    <aside className="w-[268px] shrink-0 h-full overflow-y-auto bg-white dark:bg-[#1A1D22] border-l border-neutral-200 dark:border-[#2A2F38] text-xs select-none">
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-neutral-200 dark:border-[#2A2F38] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display font-semibold text-neutral-900 dark:text-neutral-100 text-[13px] truncate">
            {single ? single.name : `${selectedElements.length} Layers Selected`}
          </h2>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 capitalize">
            {single ? single.type : 'Multi-selection'}
          </p>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onReorderStep('front')}
            className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
            title="Bring to Front"
            aria-label="Bring to front"
          >
            <ArrowUpToLine className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onReorderStep('back')}
            className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
            title="Send to Back"
            aria-label="Send to back"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Alignment & Flip Strip */}
      <div className="px-2.5 py-2 border-b border-neutral-200 dark:border-[#2A2F38] flex items-center justify-between">
        <div className="flex items-center gap-0.5">
          {[
            { id: 'left', icon: AlignStartVertical, title: 'Align Left' },
            { id: 'centerH', icon: AlignCenterVertical, title: 'Align Horizontal Center' },
            { id: 'right', icon: AlignEndVertical, title: 'Align Right' },
            { id: 'top', icon: AlignStartHorizontal, title: 'Align Top' },
            { id: 'centerV', icon: AlignCenterHorizontal, title: 'Align Vertical Center' },
            { id: 'bottom', icon: AlignEndHorizontal, title: 'Align Bottom' },
          ].map((btn) => {
            const Icon = btn.icon;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() =>
                  onAlignElements(btn.id as 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom')
                }
                title={btn.title}
                aria-label={btn.title}
                className="p-1.5 rounded text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>
        {single && (
          <div className="flex items-center gap-0.5 pl-1 border-l border-neutral-200 dark:border-neutral-700">
            <button
              type="button"
              onClick={() => handleFlip('h')}
              title="Flip Horizontal"
              aria-label="Flip horizontal"
              className="p-1.5 rounded text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleFlip('v')}
              title="Flip Vertical"
              aria-label="Flip vertical"
              className="p-1.5 rounded text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              <FlipVertical2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Position, Dimensions, Rotation */}
      {single && (
        <div className="p-3.5 space-y-2 border-b border-neutral-200 dark:border-[#2A2F38]">
          <span className="block font-medium text-neutral-800 dark:text-neutral-200">Layout</span>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="X"
              value={single.x}
              onChange={(nx) => {
                const dx = nx - single.x;
                onUpdateElement(single.id, translateElement(single, dx, 0), true);
              }}
            />
            <NumberField
              label="Y"
              value={single.y}
              onChange={(ny) => {
                const dy = ny - single.y;
                onUpdateElement(single.id, translateElement(single, 0, dy), true);
              }}
            />
            <NumberField
              label="W"
              value={single.width}
              min={4}
              onChange={(nw) => {
                onUpdateElement(
                  single.id,
                  resizeElementToBox(single, { x: single.x, y: single.y, width: nw, height: single.height }),
                  true
                );
              }}
            />
            <NumberField
              label="H"
              value={single.height}
              min={4}
              onChange={(nh) => {
                onUpdateElement(
                  single.id,
                  resizeElementToBox(single, { x: single.x, y: single.y, width: single.width, height: nh }),
                  true
                );
              }}
            />
            <NumberField
              label="Rot"
              value={single.rotation}
              min={-360}
              max={360}
              suffix="°"
              onChange={(rotation) => onUpdateElement(single.id, { rotation }, true)}
            />
            {single.type === 'rect' && (
              <NumberField
                label="Rad"
                value={single.rx}
                min={0}
                max={Math.round(Math.min(single.width, single.height) / 2)}
                onChange={(rx) => onUpdateElement(single.id, { rx }, true)}
              />
            )}
          </div>

          {single.type === 'polygon' && (
            <div className="pt-2 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label="Sides"
                  value={single.sides}
                  min={3}
                  max={16}
                  onChange={(sides) => onUpdateElement(single.id, { sides: Math.round(sides) }, true)}
                />
                <button
                  type="button"
                  onClick={() => onUpdateElement(single.id, { isStar: !single.isStar }, true)}
                  className={`px-2 py-1 rounded-md border text-xs font-medium transition-colors ${
                    single.isStar
                      ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                      : 'border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {single.isStar ? 'Star Mode' : 'Polygon'}
                </button>
              </div>
              {single.isStar && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">Inner</span>
                  <input
                    type="range"
                    min={0.2}
                    max={0.85}
                    step={0.02}
                    value={single.innerRadiusRatio}
                    onChange={(e) =>
                      onUpdateElement(single.id, { innerRadiusRatio: parseFloat(e.target.value) }, false)
                    }
                    className="flex-1 accent-blue-600"
                  />
                  <span className="font-mono-tabular text-[11px] text-neutral-600 dark:text-neutral-300 w-8 text-right">
                    {Math.round(single.innerRadiusRatio * 100)}%
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Typography (Text Element) */}
      {single && single.type === 'text' && (
        <div className="p-3.5 space-y-2.5 border-b border-neutral-200 dark:border-[#2A2F38]">
          <span className="block font-medium text-neutral-800 dark:text-neutral-200">Typography</span>
          <input
            type="text"
            value={single.text}
            onChange={(e) => {
              const text = e.target.value;
              const estWidth = Math.max(80, Math.round(text.length * single.fontSize * 0.62));
              onUpdateElement(single.id, { text, width: estWidth }, false);
            }}
            aria-label="Text content"
            className="w-full px-2.5 py-1.5 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-neutral-900 dark:text-neutral-100 border border-transparent focus:border-blue-500/70 outline-none"
          />
          <select
            value={single.fontFamily}
            onChange={(e) => onUpdateElement(single.id, { fontFamily: e.target.value }, true)}
            className="w-full px-2.5 py-1.5 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-neutral-800 dark:text-neutral-200 outline-none"
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Size"
              value={single.fontSize}
              min={8}
              max={360}
              onChange={(fontSize) =>
                onUpdateElement(
                  single.id,
                  {
                    fontSize,
                    height: Math.round(fontSize * 1.35),
                    width: Math.max(80, Math.round(single.text.length * fontSize * 0.62)),
                  },
                  true
                )
              }
            />
            <select
              value={single.fontWeight}
              onChange={(e) =>
                onUpdateElement(
                  single.id,
                  { fontWeight: Number(e.target.value) as 400 | 500 | 600 | 700 },
                  true
                )
              }
              className="px-2 py-1 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-neutral-800 dark:text-neutral-200 outline-none"
            >
              <option value={400}>Regular</option>
              <option value={500}>Medium</option>
              <option value={600}>SemiBold</option>
              <option value={700}>Bold</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Track"
              value={single.letterSpacing}
              min={-6}
              max={24}
              step={0.5}
              onChange={(letterSpacing) => onUpdateElement(single.id, { letterSpacing }, true)}
            />
            <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-neutral-100 dark:bg-[#121417]">
              {(['left', 'center', 'right'] as const).map((align) => (
                <button
                  key={align}
                  type="button"
                  onClick={() => onUpdateElement(single.id, { textAlign: align }, true)}
                  className={`py-1 rounded text-[11px] font-medium capitalize transition-colors ${
                    single.textAlign === align
                      ? 'bg-white dark:bg-[#23272F] text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  {align[0].toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Fill Section */}
      <div className="p-3.5 space-y-2.5 border-b border-neutral-200 dark:border-[#2A2F38]">
        <div className="flex items-center justify-between">
          <span className="font-medium text-neutral-800 dark:text-neutral-200">Fill</span>
          <button
            type="button"
            onClick={() => applyToSelected({ fill: primary.fill === 'none' ? '#2563EB' : 'none' })}
            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            {primary.fill === 'none' ? 'Add Fill' : 'Remove'}
          </button>
        </div>

        {primary.fill !== 'none' && (
          <>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={primary.fill.startsWith('#') ? primary.fill : '#2563EB'}
                onChange={(e) => applyToSelected({ fill: e.target.value })}
                aria-label="Fill color"
                className="w-7 h-7 rounded-md cursor-pointer border border-neutral-200 dark:border-neutral-700 bg-transparent p-0.5"
              />
              <input
                type="text"
                value={primary.fill.toUpperCase()}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  if (/^#[0-9a-fA-F]{6}$/.test(val)) applyToSelected({ fill: val });
                }}
                aria-label="Fill hex"
                className="flex-1 px-2 py-1.5 rounded-md bg-neutral-100/80 dark:bg-[#121417] font-mono-tabular text-xs text-neutral-800 dark:text-neutral-200 outline-none focus:ring-1 focus:ring-blue-500/70"
              />
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {SWATCH_PALETTE.map((c) => (
                <button
                  key={`fill-${c}`}
                  type="button"
                  onClick={() => applyToSelected({ fill: c })}
                  style={{ backgroundColor: c }}
                  className={`h-5 rounded border transition-transform hover:scale-105 ${
                    primary.fill.toLowerCase() === c.toLowerCase()
                      ? 'border-blue-500 ring-1 ring-blue-500'
                      : 'border-neutral-300 dark:border-neutral-700'
                  }`}
                  title={c}
                  aria-label={`Set fill to ${c}`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* Stroke Section */}
      <div className="p-3.5 space-y-2.5 border-b border-neutral-200 dark:border-[#2A2F38]">
        <div className="flex items-center justify-between">
          <span className="font-medium text-neutral-800 dark:text-neutral-200">Stroke</span>
          <button
            type="button"
            onClick={() =>
              applyToSelected(
                primary.stroke === 'none'
                  ? { stroke: '#0F172A', strokeWidth: Math.max(2, primary.strokeWidth) }
                  : { stroke: 'none', strokeWidth: 0 }
              )
            }
            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            {primary.stroke === 'none' ? 'Add Stroke' : 'Remove'}
          </button>
        </div>

        {primary.stroke !== 'none' && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={primary.stroke.startsWith('#') ? primary.stroke : '#0F172A'}
                onChange={(e) => applyToSelected({ stroke: e.target.value })}
                aria-label="Stroke color"
                className="w-7 h-7 rounded-md cursor-pointer border border-neutral-200 dark:border-neutral-700 bg-transparent p-0.5"
              />
              <input
                type="text"
                value={primary.stroke.toUpperCase()}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  if (/^#[0-9a-fA-F]{6}$/.test(val)) applyToSelected({ stroke: val });
                }}
                aria-label="Stroke hex"
                className="flex-1 min-w-0 px-2 py-1.5 rounded-md bg-neutral-100/80 dark:bg-[#121417] font-mono-tabular text-xs text-neutral-800 dark:text-neutral-200 outline-none"
              />
              <div className="w-16 shrink-0">
                <NumberField
                  label="W"
                  value={primary.strokeWidth}
                  min={0.5}
                  max={64}
                  step={0.5}
                  onChange={(strokeWidth) => applyToSelected({ strokeWidth })}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <select
                value={primary.strokeDasharray}
                onChange={(e) => applyToSelected({ strokeDasharray: e.target.value as DashPattern })}
                aria-label="Dash style"
                className="px-1.5 py-1 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-[11px] text-neutral-700 dark:text-neutral-300 outline-none"
              >
                <option value="">Solid</option>
                <option value="6 4">Dashed</option>
                <option value="2 4">Dotted</option>
                <option value="10 4 2 4">Dash-Dot</option>
              </select>
              <select
                value={primary.strokeLinecap}
                onChange={(e) => applyToSelected({ strokeLinecap: e.target.value as StrokeLinecap })}
                aria-label="Line cap"
                className="px-1.5 py-1 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-[11px] text-neutral-700 dark:text-neutral-300 outline-none"
              >
                <option value="round">Cap: Round</option>
                <option value="butt">Cap: Flat</option>
                <option value="square">Cap: Square</option>
              </select>
              <select
                value={primary.strokeLinejoin}
                onChange={(e) => applyToSelected({ strokeLinejoin: e.target.value as StrokeLinejoin })}
                aria-label="Line join"
                className="px-1.5 py-1 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-[11px] text-neutral-700 dark:text-neutral-300 outline-none"
              >
                <option value="round">Join: Round</option>
                <option value="miter">Join: Miter</option>
                <option value="bevel">Join: Bevel</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Appearance: Opacity & Blend Mode */}
      <div className="p-3.5 space-y-2.5 border-b border-neutral-200 dark:border-[#2A2F38]">
        <span className="block font-medium text-neutral-800 dark:text-neutral-200">Appearance</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">Opacity</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={primary.opacity}
            onChange={(e) => applyToSelected({ opacity: parseFloat(e.target.value) })}
            className="flex-1 accent-blue-600"
          />
          <span className="font-mono-tabular text-[11px] text-neutral-700 dark:text-neutral-300 w-9 text-right">
            {Math.round(primary.opacity * 100)}%
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Blend</span>
          <select
            value={primary.blendMode}
            onChange={(e) => applyToSelected({ blendMode: e.target.value as BlendMode })}
            className="px-2 py-1 rounded-md bg-neutral-100/80 dark:bg-[#121417] text-xs text-neutral-800 dark:text-neutral-200 outline-none capitalize"
          >
            <option value="normal">Normal</option>
            <option value="multiply">Multiply</option>
            <option value="screen">Screen</option>
            <option value="overlay">Overlay</option>
          </select>
        </div>
      </div>

      {/* Path Operations (Convert Shape to Path or Edit Bezier Path) */}
      {single && single.type !== 'text' && (
        <div className="p-3.5 space-y-2">
          <span className="block font-medium text-neutral-800 dark:text-neutral-200">Vector Path</span>

          {single.type !== 'path' ? (
            <button
              type="button"
              onClick={() => {
                const converted = convertElementToPath(single);
                if (converted) {
                  onReplaceElement(converted);
                  onSetTool('node');
                }
              }}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-200 hover:border-blue-500/60 hover:bg-neutral-50 dark:hover:bg-neutral-800/60 font-medium transition-colors"
            >
              <Spline className="w-3.5 h-3.5" />
              <span>Convert to Editable Path</span>
            </button>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => onSetTool(tool === 'node' ? 'select' : 'node')}
                className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-md font-medium transition-colors ${
                  tool === 'node'
                    ? 'bg-blue-600 text-white'
                    : 'border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-200 hover:border-blue-500/60'
                }`}
              >
                <SplinePointer className="w-3.5 h-3.5" />
                <span>{tool === 'node' ? 'Finish Editing Nodes' : 'Edit Bezier Nodes (A)'}</span>
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateElement(single.id, { closed: !single.closed }, true)}
                  className="px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                >
                  {single.closed ? 'Open Path' : 'Close Path'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const reversed = [...single.points].reverse().map((pt) => ({
                      ...pt,
                      inHandle: pt.outHandle ?? null,
                      outHandle: pt.inHandle ?? null,
                    }));
                    onUpdateElement(single.id, { points: reversed }, true);
                  }}
                  className="px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-[#2A2F38] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                >
                  Reverse
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowRawPath((s) => !s)}
                className="text-[11px] text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 underline"
              >
                {showRawPath ? 'Hide SVG path data' : 'Edit SVG path data (d)'}
              </button>

              {showRawPath && (
                <div className="space-y-1.5 pt-1">
                  <textarea
                    rows={3}
                    value={pathDInput}
                    onChange={(e) => setPathDInput(e.target.value)}
                    className="w-full p-2 rounded-md bg-neutral-100 dark:bg-[#121417] font-mono-tabular text-[11px] text-neutral-800 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700 outline-none focus:border-blue-500 resize-y"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const parsed = parseSimpleSvgPathD(pathDInput);
                      if (parsed) {
                        const bounds = computePathBounds(parsed.points);
                        onUpdateElement(
                          single.id,
                          {
                            points: parsed.points,
                            closed: parsed.closed,
                            rawD: undefined,
                            ...bounds,
                          } as Partial<PathElement>,
                          true
                        );
                      } else if (pathDInput.trim()) {
                        onUpdateElement(
                          single.id,
                          { points: [], rawD: pathDInput.trim() } as Partial<PathElement>,
                          true
                        );
                      }
                    }}
                    className="w-full py-1.5 rounded-md bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-[11px] font-medium hover:opacity-90 transition-opacity"
                  >
                    Apply Path Syntax
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
