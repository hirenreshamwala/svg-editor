import React, { useRef } from 'react';
import {
  Circle,
  Code2,
  Download,
  Hand,
  Hexagon,
  Minus,
  Moon,
  MousePointer2,
  PenTool,
  Pencil,
  Redo2,
  Spline,
  SplinePointer,
  Square,
  Sun,
  Trash2,
  Type,
  Undo2,
  Upload,
  Users,
} from 'lucide-react';
import type { Collaborator, ToolType } from '../types/vector.ts';
import type { ConnectionStatus, LocalProfile } from '../hooks/useCollaboration.ts';

interface TopBarProps {
  docName: string;
  onRenameDoc: (name: string) => void;
  tool: ToolType;
  onSelectTool: (tool: ToolType) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canClear: boolean;
  onRequestClear: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  collaborators: Collaborator[];
  localProfile: LocalProfile;
  connectionStatus: ConnectionStatus;
  onOpenShare: () => void;
  onOpenExport: () => void;
  onImportSvgFile: (file: File) => void;
  codeEditorOpen: boolean;
  onToggleCodeEditor: () => void;
}

const TOOL_ITEMS: Array<{ id: ToolType; label: string; shortcut: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: MousePointer2 },
  { id: 'node', label: 'Edit Path Nodes', shortcut: 'A', icon: SplinePointer },
  { id: 'pen', label: 'Pen Tool', shortcut: 'P', icon: PenTool },
  { id: 'curve', label: 'Curve Tool', shortcut: 'C', icon: Spline },
  { id: 'pencil', label: 'Pencil Freehand', shortcut: 'N', icon: Pencil },
  { id: 'rect', label: 'Rectangle', shortcut: 'R', icon: Square },
  { id: 'ellipse', label: 'Ellipse', shortcut: 'O', icon: Circle },
  { id: 'polygon', label: 'Polygon', shortcut: 'Y', icon: Hexagon },
  { id: 'line', label: 'Line', shortcut: 'L', icon: Minus },
  { id: 'text', label: 'Text', shortcut: 'T', icon: Type },
  { id: 'hand', label: 'Hand / Pan', shortcut: 'H', icon: Hand },
];

export const TopBar: React.FC<TopBarProps> = ({
  docName,
  onRenameDoc,
  tool,
  onSelectTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canClear,
  onRequestClear,
  theme,
  onToggleTheme,
  collaborators,
  localProfile,
  connectionStatus,
  onOpenShare,
  onOpenExport,
  onImportSvgFile,
  codeEditorOpen,
  onToggleCodeEditor,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-4 px-3 bg-white dark:bg-[#1A1D22] border-b border-neutral-200 dark:border-[#2A2F38] z-20">
      {/* Left Zone: Brand + Document Title */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
          <svg
            width="24"
            height="24"
            viewBox="0 0 5000 5000"
            fill="none"
            aria-hidden="true"
            className="w-6 h-6 text-neutral-900 dark:text-white shrink-0"
          >
            <path
              d="M 473.38 4147.76 C 1171.73 3300.06, 1716.5 2633, 1712.22 2630.15 C 1709.39 2628.73, 1409.27 2386.94, 1046.59 2093.93 L 385.19 1561.99 L 622.72 1557.73 L 860.26 1554.87 L 1496.03 2068.32 C 1847.34 2351.36, 2133.23 2587.46, 2133.23 2591.73 C 2133.23 2597.44, 1807.52 3002.79, 1407.85 3493.5 L 683.89 4385.29 L 480.5 4385.29 L 275.68 4385.29 L 473.38 4147.76 Z"
              fill="currentColor"
            />
            <path
              d="M 3443.18 3695.44 L 2581.26 3005.63 L 2507.3 3096.64 C 2466.05 3146.43, 2326.67 3319.96, 2197.23 3479.25 C 1928.42 3813.48, 1962.55 3793.58, 1705.11 3785.06 L 1561.46 3780.79 L 1897.13 3366.89 C 2082.02 3139.31, 2301.07 2869.08, 2383.55 2766.67 L 2534.32 2580.34 L 3628.08 3455.06 C 4229.72 3937.23, 4734.64 4342.59, 4750.27 4358.24 C 4777.31 4385.26, 4774.46 4385.26, 4541.21 4385.26 L 4305.09 4385.26 L 3443.18 3695.44 Z"
              fill="currentColor"
            />
            <path
              d="M 4000.72 3234.61 L 3861.32 3226.06 L 3207.07 2699.81 C 2848.64 2411.08, 2555.65 2166.44, 2557.07 2157.92 C 2558.49 2149.38, 2838.69 1799.49, 3178.61 1379.91 L 3797.32 616.12 L 3993.6 616.12 L 4188.46 616.12 L 4030.59 812.4 C 3942.4 919.07, 3672.17 1251.9, 3428.94 1552.02 C 3185.73 1852.11, 2986.61 2103.86, 2986.61 2113.81 C 2986.61 2122.36, 3295.24 2381.21, 3673.58 2688.44 L 4360.56 3247.41 L 4249.6 3244.56 C 4188.46 3243.14, 4076.1 3238.88, 4000.72 3234.61 Z"
              fill="currentColor"
            />
            <path
              d="M 1170.3 1374.24 C 655.43 961.75, 237.27 623.24, 238.69 621.82 C 240.11 618.98, 352.48 621.82, 486.17 626.09 L 732.22 634.62 L 1395.04 1166.56 C 1759.15 1459.57, 2063.54 1697.09, 2072.05 1694.25 C 2079.17 1691.4, 2279.72 1449.6, 2515.82 1156.61 L 2945.36 623.24 L 3140.22 618.98 L 3336.5 614.71 L 2899.84 1159.46 C 2231.36 1991.52, 2123.27 2123.79, 2113.32 2123.79 C 2107.61 2123.79, 1683.77 1786.69, 1170.3 1374.24 Z"
              fill="currentColor"
            />
          </svg>
          <span className="font-display font-bold text-[15px] tracking-tight text-neutral-900 dark:text-neutral-100">
            Forma
          </span>
        </div>

        <span className="text-neutral-300 dark:text-neutral-700 select-none">/</span>

        <input
          type="text"
          value={docName}
          onChange={(e) => onRenameDoc(e.target.value)}
          aria-label="Document name"
          className="text-[13px] font-medium text-neutral-800 dark:text-neutral-200 bg-transparent hover:bg-neutral-100 dark:hover:bg-neutral-800/70 focus:bg-neutral-100 dark:focus:bg-neutral-800 px-2 py-1 rounded-md outline-none focus:ring-1 focus:ring-blue-500/60 w-36 sm:w-44 truncate transition-colors"
        />

        <input
          ref={fileInputRef}
          type="file"
          accept=".svg,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onImportSvgFile(file);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          title="Import SVG File"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Import</span>
        </button>
      </div>

      {/* Center Zone: Vector Tool Rail + Undo/Redo */}
      <nav
        aria-label="Drawing tools"
        className="flex items-center gap-0.5 overflow-x-auto no-scrollbar py-1"
      >
        {TOOL_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = tool === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTool(item.id)}
              title={`${item.label} (${item.shortcut})`}
              aria-label={`${item.label} (${item.shortcut})`}
              aria-pressed={active}
              className={`relative p-2 rounded-md transition-colors shrink-0 ${
                active
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}

        <div className="w-px h-5 bg-neutral-200 dark:bg-neutral-700/80 mx-1.5 shrink-0" />

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          className="p-2 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-35 disabled:pointer-events-none transition-colors shrink-0"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
          className="p-2 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-35 disabled:pointer-events-none transition-colors shrink-0"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-neutral-200 dark:bg-neutral-700/80 mx-1.5 shrink-0" />

        <button
          type="button"
          onClick={onRequestClear}
          disabled={!canClear}
          title="Clear viewport, layers, and groups"
          aria-label="Clear viewport, layers, and groups"
          className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-400 disabled:opacity-35 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Clear</span>
        </button>
      </nav>

      {/* Right Zone: Collaborators, Share, Theme Toggle, Primary Export CTA */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Active Collaborators Avatars */}
        <button
          type="button"
          onClick={onOpenShare}
          className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          title={
            connectionStatus === 'connected'
              ? `${collaborators.length} active in room`
              : 'Reconnecting collaboration session'
          }
        >
          <div className="flex -space-x-1.5">
            {collaborators.slice(0, 4).map((u) => {
              const initials = u.name
                .split(/\s+/)
                .map((w) => w[0])
                .join('')
                .slice(0, 2)
                .toUpperCase();
              return (
                <span
                  key={u.id}
                  style={{ backgroundColor: u.color }}
                  className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-semibold text-white ring-2 ring-white dark:ring-[#1A1D22]"
                  title={u.id === localProfile.id ? `${u.name} (You)` : u.name}
                >
                  {initials}
                </span>
              );
            })}
            {collaborators.length > 4 && (
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-medium bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 ring-2 ring-white dark:ring-[#1A1D22]">
                +{collaborators.length - 4}
              </span>
            )}
          </div>
          <span className="text-xs text-neutral-600 dark:text-neutral-300 font-medium whitespace-nowrap hidden md:inline">
            Share
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenShare}
          className="sm:hidden p-2 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          aria-label="Collaborate and share"
          title="Collaborate & Share"
        >
          <Users className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleCodeEditor}
          aria-pressed={codeEditorOpen}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            codeEditorOpen
              ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/35'
              : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
          }`}
          title="Toggle SVG Code Editor (Ctrl+`)"
        >
          <Code2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Code</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="p-2 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0"
          title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
};
