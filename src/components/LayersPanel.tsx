import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  Hexagon,
  Layers,
  LayoutTemplate,
  Lock,
  Minus,
  Plus,
  Search,
  Spline,
  Square,
  Trash2,
  Type,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type { Collaborator, LayerGroup, VectorDocument, VectorElement } from '../types/vector.ts';
import { DOCUMENT_TEMPLATES, VECTOR_STAMP_LIBRARY } from '../utils/templates.ts';
import {
  getPathD,
  getPolygonVertices,
  isElementEffectivelyLocked,
  isElementEffectivelyVisible,
} from '../utils/svgEngine.ts';

interface LayersPanelProps {
  doc: VectorDocument;
  selectedIds: string[];
  peers?: Collaborator[];
  onSelectIds: (ids: string[]) => void;
  onUpdateElement: (id: string, patch: Partial<VectorElement>, commitHistory?: boolean) => void;
  onDeleteIds: (ids: string[]) => void;
  onDuplicateIds: (ids: string[]) => void;
  onReorderElements: (orderedIds: string[]) => void;
  onCreateGroup: (elementIds?: string[], customName?: string) => string;
  onUpdateGroup: (groupId: string, patch: Partial<LayerGroup>) => void;
  onMoveElementsToGroup: (elementIds: string[], targetGroupId: string | null) => void;
  onDuplicateGroup: (groupId: string) => void;
  onDeleteGroup: (groupId: string, mode?: 'with-layers' | 'ungroup') => void;
  onInsertElement: (el: VectorElement) => void;
  onApplyTemplate: (templateId: string) => void;
  onImportSvgFile: (file: File) => void;
  onRequestClear?: () => void;
}

type TreeItem =
  | { kind: 'group'; group: LayerGroup; members: VectorElement[] }
  | { kind: 'element'; element: VectorElement };

function getElementIcon(type: VectorElement['type']) {
  switch (type) {
    case 'rect':
      return Square;
    case 'ellipse':
      return Circle;
    case 'polygon':
      return Hexagon;
    case 'line':
      return Minus;
    case 'path':
      return Spline;
    case 'text':
      return Type;
  }
}

export const LayersPanel: React.FC<LayersPanelProps> = ({
  doc,
  selectedIds,
  peers = [],
  onSelectIds,
  onUpdateElement,
  onDeleteIds,
  onDuplicateIds,
  onReorderElements,
  onCreateGroup,
  onUpdateGroup,
  onMoveElementsToGroup,
  onDuplicateGroup,
  onDeleteGroup,
  onInsertElement,
  onApplyTemplate,
  onImportSvgFile,
  onRequestClear,
}) => {
  const [activeTab, setActiveTab] = useState<'layers' | 'assets'>('layers');
  const [search, setSearch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingKind, setRenamingKind] = useState<'element' | 'group' | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [draggedIds, setDraggedIds] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<{ kind: 'element' | 'group' | 'root'; id: string } | null>(null);
  const [lastAnchorId, setLastAnchorId] = useState<string | null>(null);
  const [moveMenuForId, setMoveMenuForId] = useState<string | null>(null);
  const [bulkMoveMenuOpen, setBulkMoveMenuOpen] = useState(false);
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<{
    group: LayerGroup;
    memberCount: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const groups = doc.groups || [];
  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!moveMenuForId && !bulkMoveMenuOpen && !pendingDeleteGroup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoveMenuForId(null);
        setBulkMoveMenuOpen(false);
        setPendingDeleteGroup(null);
      }
    };
    const onClick = () => {
      setMoveMenuForId(null);
      setBulkMoveMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [moveMenuForId, bulkMoveMenuOpen, pendingDeleteGroup]);

  // Build hierarchical tree in top-most paint order (reverse of SVG paint order)
  const { treeItems, flatVisibleElements } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const reversed = [...doc.elements].reverse();

    // Collect member elements per valid group in top-to-bottom order
    const membersByGroup = new Map<string, VectorElement[]>();
    for (const g of groups) {
      membersByGroup.set(g.id, []);
    }
    for (const el of reversed) {
      if (el.groupId && membersByGroup.has(el.groupId)) {
        membersByGroup.get(el.groupId)!.push(el);
      }
    }

    const items: TreeItem[] = [];
    const renderedGroupIds = new Set<string>();

    // Show empty groups first (most recently created at top) so newly created groups are immediately visible
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      const members = membersByGroup.get(g.id) || [];
      if (members.length === 0) {
        if (!q || g.name.toLowerCase().includes(q)) {
          items.push({ kind: 'group', group: g, members: [] });
          renderedGroupIds.add(g.id);
        }
      }
    }

    // Interleave non-empty groups and ungrouped root elements in paint order
    for (const el of reversed) {
      const gid = el.groupId && groupMap.has(el.groupId) ? el.groupId : null;
      if (gid) {
        if (renderedGroupIds.has(gid)) continue;
        renderedGroupIds.add(gid);
        const grp = groupMap.get(gid)!;
        const allMembers = membersByGroup.get(gid) || [];
        if (!q) {
          items.push({ kind: 'group', group: grp, members: allMembers });
        } else {
          const groupMatches = grp.name.toLowerCase().includes(q);
          const matchingMembers = groupMatches
            ? allMembers
            : allMembers.filter((m) => m.name.toLowerCase().includes(q) || m.type.includes(q));
          if (groupMatches || matchingMembers.length > 0) {
            items.push({ kind: 'group', group: grp, members: matchingMembers });
          }
        }
      } else {
        if (!q || el.name.toLowerCase().includes(q) || el.type.includes(q)) {
          items.push({ kind: 'element', element: el });
        }
      }
    }

    // Build flat visible element list for Shift-click range selection
    const flat: VectorElement[] = [];
    for (const item of items) {
      if (item.kind === 'element') {
        flat.push(item.element);
      } else if (!item.group.collapsed || Boolean(q)) {
        flat.push(...item.members);
      }
    }

    return { treeItems: items, flatVisibleElements: flat };
  }, [doc.elements, groups, groupMap, search]);

  const anySelectedInGroup = useMemo(
    () =>
      selectedIds.some((id) => {
        const el = doc.elements.find((item) => item.id === id);
        return Boolean(el?.groupId && groupMap.has(el.groupId));
      }),
    [selectedIds, doc.elements, groupMap]
  );

  const draggedIncludesGrouped = useMemo(
    () =>
      draggedIds.some((id) => {
        const el = doc.elements.find((item) => item.id === id);
        return Boolean(el?.groupId && groupMap.has(el.groupId));
      }),
    [draggedIds, doc.elements, groupMap]
  );

  const handleStartDragElement = (elId: string) => {
    // If dragging one of multiple selected layers, drag the entire selection together
    const idsToDrag = selectedIds.includes(elId) && selectedIds.length > 1 ? selectedIds : [elId];
    setDraggedIds(idsToDrag);
  };

  const handleDropOnLayer = (targetEl: VectorElement) => {
    if (draggedIds.length === 0 || draggedIds.includes(targetEl.id)) {
      setDraggedIds([]);
      setDropTarget(null);
      return;
    }

    const targetGroupId = targetEl.groupId && groupMap.has(targetEl.groupId) ? targetEl.groupId : null;
    const draggedSet = new Set(draggedIds);

    // Check if group membership needs to change for any dragged layer
    const needsGroupMove = draggedIds.some((id) => {
      const el = doc.elements.find((item) => item.id === id);
      const curGid = el?.groupId && groupMap.has(el.groupId) ? el.groupId : null;
      return curGid !== targetGroupId;
    });

    if (needsGroupMove) {
      onMoveElementsToGroup(draggedIds, targetGroupId);
    } else {
      // Pure z-order reorder within same scope (display order -> reverse back to SVG paint order)
      const topDownIds = [...doc.elements].reverse().map((e) => e.id);
      const moving = topDownIds.filter((id) => draggedSet.has(id));
      const remaining = topDownIds.filter((id) => !draggedSet.has(id));
      const toIdx = remaining.indexOf(targetEl.id);
      if (toIdx !== -1) {
        remaining.splice(toIdx, 0, ...moving);
        onReorderElements([...remaining].reverse());
      }
    }

    setDraggedIds([]);
    setDropTarget(null);
  };

  const handleDropOnGroup = (groupId: string) => {
    if (draggedIds.length === 0) return;
    onMoveElementsToGroup(draggedIds, groupId);
    setDraggedIds([]);
    setDropTarget(null);
  };

  const handleDropOnRoot = () => {
    if (draggedIds.length === 0) return;
    onMoveElementsToGroup(draggedIds, null);
    setDraggedIds([]);
    setDropTarget(null);
  };

  const handleNewEmptyGroup = () => {
    const usedNames = new Set(groups.map((g) => g.name.toLowerCase()));
    let idx = groups.length + 1;
    let defaultName = `Group ${idx}`;
    while (usedNames.has(defaultName.toLowerCase())) {
      idx += 1;
      defaultName = `Group ${idx}`;
    }
    const newId = onCreateGroup([], defaultName);
    setRenamingId(newId);
    setRenamingKind('group');
    setRenameValue(defaultName);
  };

  const commitRename = () => {
    if (!renamingId || !renamingKind) return;
    const trimmed = renameValue.trim();
    if (trimmed) {
      if (renamingKind === 'group') {
        const grp = groupMap.get(renamingId);
        if (grp && trimmed !== grp.name) {
          onUpdateGroup(renamingId, { name: trimmed });
        }
      } else {
        const el = doc.elements.find((item) => item.id === renamingId);
        if (el && trimmed !== el.name) {
          onUpdateElement(renamingId, { name: trimmed }, true);
        }
      }
    }
    setRenamingId(null);
    setRenamingKind(null);
  };

  const renderElementRow = (el: VectorElement, parentGroup: LayerGroup | null) => {
    const Icon = getElementIcon(el.type);
    const isSelected = selectedIds.includes(el.id);
    const peerSelecting = peers.find((p) => p.selectedIds.includes(el.id));
    const isDropTarget =
      dropTarget?.kind === 'element' && dropTarget.id === el.id && !draggedIds.includes(el.id);
    const effVisible = isElementEffectivelyVisible(el, groups);
    const effLocked = isElementEffectivelyLocked(el, groups);
    const lockedByGroup = Boolean(parentGroup?.locked && !el.locked);
    const isMenuOpen = moveMenuForId === el.id;

    return (
      <div
        key={el.id}
        draggable={renamingId !== el.id && !effLocked}
        onDragStart={(e) => {
          e.stopPropagation();
          handleStartDragElement(el.id);
        }}
        onDragOver={(e) => {
          if (draggedIds.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          setDropTarget({ kind: 'element', id: el.id });
        }}
        onDragLeave={() => {
          if (dropTarget?.kind === 'element' && dropTarget.id === el.id) setDropTarget(null);
        }}
        onDrop={(e) => {
          if (draggedIds.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          handleDropOnLayer(el);
        }}
        onDragEnd={() => {
          setDraggedIds([]);
          setDropTarget(null);
        }}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            const next = isSelected
              ? selectedIds.filter((id) => id !== el.id)
              : [...selectedIds, el.id];
            onSelectIds(next);
            setLastAnchorId(el.id);
          } else if (e.shiftKey) {
            e.preventDefault();
            const anchor = lastAnchorId || selectedIds[selectedIds.length - 1];
            const anchorIdx = anchor ? flatVisibleElements.findIndex((item) => item.id === anchor) : -1;
            const targetIdx = flatVisibleElements.findIndex((item) => item.id === el.id);
            if (anchorIdx !== -1 && targetIdx !== -1) {
              const start = Math.min(anchorIdx, targetIdx);
              const end = Math.max(anchorIdx, targetIdx);
              const rangeIds = flatVisibleElements.slice(start, end + 1).map((item) => item.id);
              onSelectIds(rangeIds);
            } else {
              onSelectIds(
                isSelected ? selectedIds.filter((id) => id !== el.id) : [...selectedIds, el.id]
              );
              setLastAnchorId(el.id);
            }
          } else {
            onSelectIds([el.id]);
            setLastAnchorId(el.id);
          }
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          setRenamingId(el.id);
          setRenamingKind('element');
          setRenameValue(el.name);
        }}
        className={`group relative flex items-center gap-1.5 py-1.5 pr-1.5 rounded-md text-xs cursor-pointer transition-colors ${
          parentGroup ? 'pl-5' : 'pl-2'
        } ${
          isSelected
            ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium'
            : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800/70'
        } ${!effVisible ? 'opacity-45' : ''} ${
          isDropTarget ? 'ring-1 ring-blue-500 bg-blue-50/40 dark:bg-blue-500/10' : ''
        }`}
      >
        {/* Subtle vertical tree connector inside groups */}
        {parentGroup && (
          <span
            aria-hidden="true"
            className="absolute left-2.5 top-0 bottom-0 w-px bg-neutral-200 dark:bg-neutral-700/80"
          />
        )}

        {/* Multi-select checkbox */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const next = isSelected
              ? selectedIds.filter((id) => id !== el.id)
              : [...selectedIds, el.id];
            onSelectIds(next);
            setLastAnchorId(el.id);
          }}
          aria-label={isSelected ? `Deselect ${el.name}` : `Select ${el.name}`}
          aria-pressed={isSelected}
          className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 transition-opacity ${
            isSelected
              ? 'bg-blue-600 border-blue-600 text-white opacity-100'
              : selectedIds.length > 1
                ? 'border-neutral-300 dark:border-neutral-600 hover:border-blue-500 opacity-100'
                : 'border-neutral-300 dark:border-neutral-600 hover:border-blue-500 opacity-0 group-hover:opacity-100'
          }`}
        >
          {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
        </button>

        <Icon className="w-3.5 h-3.5 shrink-0 opacity-75" />

        {renamingId === el.id && renamingKind === 'element' ? (
          <input
            type="text"
            value={renameValue}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              else if (e.key === 'Escape') {
                setRenamingId(null);
                setRenamingKind(null);
              }
            }}
            className="flex-1 min-w-0 bg-white dark:bg-[#121417] text-neutral-900 dark:text-white px-1 py-0.5 rounded border border-blue-500 outline-none text-xs"
          />
        ) : (
          <span className="flex-1 min-w-0 truncate">{el.name}</span>
        )}

        {/* Collaborator selection marker */}
        {peerSelecting && (
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: peerSelecting.color }}
            title={`${peerSelecting.name} selected this layer`}
          />
        )}

        {/* Row quick controls */}
        <div
          className={`flex items-center gap-0.5 shrink-0 ${
            isSelected || !el.visible || el.locked || lockedByGroup || isMenuOpen
              ? 'opacity-100'
              : 'opacity-0 group-hover:opacity-100'
          } transition-opacity`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Move to group menu trigger */}
          {!effLocked && (groups.length > 0 || parentGroup) && (
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setBulkMoveMenuOpen(false);
                  setMoveMenuForId(isMenuOpen ? null : el.id);
                }}
                className={`p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400 ${
                  isMenuOpen ? 'inline-flex bg-neutral-200/80 dark:bg-neutral-700/80' : 'hidden group-hover:inline-flex'
                }`}
                title="Move to group"
                aria-label="Move layer to group"
              >
                <FolderInput className="w-3 h-3" />
              </button>
              {isMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-1 z-40 w-44 rounded-lg border border-neutral-200 dark:border-[#2A2F38] bg-white dark:bg-[#1F232A] shadow-lg py-1 text-xs"
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Move to Group
                  </div>
                  {groups.map((g) => {
                    const isCurrent = el.groupId === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        disabled={g.locked || isCurrent}
                        onClick={() => {
                          onMoveElementsToGroup([el.id], g.id);
                          setMoveMenuForId(null);
                        }}
                        className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-45 disabled:pointer-events-none text-neutral-700 dark:text-neutral-200"
                      >
                        <Folder className="w-3 h-3 shrink-0 opacity-75" />
                        <span className="truncate flex-1">{g.name}</span>
                        {g.locked && <Lock className="w-2.5 h-2.5 opacity-60 shrink-0" />}
                        {isCurrent && <Check className="w-3 h-3 text-blue-600 shrink-0" />}
                      </button>
                    );
                  })}
                  {parentGroup && (
                    <>
                      <div className="my-1 border-t border-neutral-200 dark:border-[#2A2F38]" />
                      <button
                        type="button"
                        onClick={() => {
                          onMoveElementsToGroup([el.id], null);
                          setMoveMenuForId(null);
                        }}
                        className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200"
                      >
                        <FolderMinus className="w-3 h-3 shrink-0 opacity-75" />
                        <span>Remove from group</span>
                      </button>
                    </>
                  )}
                  <div className="my-1 border-t border-neutral-200 dark:border-[#2A2F38]" />
                  <button
                    type="button"
                    onClick={() => {
                      onCreateGroup([el.id]);
                      setMoveMenuForId(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-blue-50 dark:hover:bg-blue-500/15 text-blue-600 dark:text-blue-400 font-medium"
                  >
                    <FolderPlus className="w-3 h-3 shrink-0" />
                    <span>New group from layer</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={lockedByGroup}
            onClick={() => onUpdateElement(el.id, { locked: !el.locked }, true)}
            className="p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400 disabled:opacity-50"
            title={
              lockedByGroup
                ? `Locked by "${parentGroup?.name}"`
                : el.locked
                  ? 'Unlock layer'
                  : 'Lock layer'
            }
            aria-label={el.locked ? 'Unlock layer' : 'Lock layer'}
          >
            {effLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3 opacity-60" />}
          </button>
          <button
            type="button"
            onClick={() => onUpdateElement(el.id, { visible: !el.visible }, true)}
            className="p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400"
            title={el.visible ? 'Hide layer' : 'Show layer'}
            aria-label={el.visible ? 'Hide layer' : 'Show layer'}
          >
            {el.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={() => onDuplicateIds([el.id])}
            className="p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400 hidden group-hover:inline-flex"
            title="Duplicate layer"
            aria-label="Duplicate layer"
          >
            <Copy className="w-3 h-3" />
          </button>
          <button
            type="button"
            disabled={effLocked}
            onClick={() => onDeleteIds([el.id])}
            className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-neutral-500 hover:text-red-600 dark:text-neutral-400 dark:hover:text-red-400 hidden group-hover:inline-flex disabled:opacity-40 disabled:pointer-events-none"
            title="Delete layer"
            aria-label="Delete layer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-[260px] shrink-0 h-full flex flex-col bg-white dark:bg-[#1A1D22] border-r border-neutral-200 dark:border-[#2A2F38] select-none">
      {/* Segmented Panel Tab Switch */}
      <div className="p-2.5 border-b border-neutral-200 dark:border-[#2A2F38]">
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#121417]">
          <button
            type="button"
            onClick={() => setActiveTab('layers')}
            className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'layers'
                ? 'bg-white dark:bg-[#23272F] text-neutral-900 dark:text-neutral-100 shadow-xs'
                : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Layers</span>
            <span className="font-mono-tabular text-[11px] opacity-65">{doc.elements.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('assets')}
            className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'assets'
                ? 'bg-white dark:bg-[#23272F] text-neutral-900 dark:text-neutral-100 shadow-xs'
                : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
            }`}
          >
            <LayoutTemplate className="w-3.5 h-3.5" />
            <span>Elements</span>
          </button>
        </div>
      </div>

      {activeTab === 'layers' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Layer Search & New Group Action Row */}
          <div className="px-2.5 pt-2.5 pb-1.5 flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter layers..."
                aria-label="Filter layers"
                className="w-full pl-8 pr-2 py-1.5 text-xs rounded-md bg-neutral-100/80 dark:bg-[#121417] text-neutral-800 dark:text-neutral-200 placeholder:text-neutral-400 border border-transparent focus:border-blue-500/60 focus:bg-white dark:focus:bg-[#171A20] outline-none transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={handleNewEmptyGroup}
              className="shrink-0 inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium border border-neutral-200 dark:border-[#2A2F38] bg-neutral-50 dark:bg-[#14171C] text-neutral-700 dark:text-neutral-200 hover:border-blue-500/60 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
              title="Create new empty group"
              aria-label="Create new group"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            {onRequestClear && (
              <button
                type="button"
                disabled={doc.elements.length === 0 && groups.length === 0}
                onClick={onRequestClear}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium border border-neutral-200 dark:border-[#2A2F38] bg-neutral-50 dark:bg-[#14171C] text-neutral-600 dark:text-neutral-300 hover:border-red-400/70 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-400 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                title="Clear viewport, all layers, and groups"
                aria-label="Clear viewport, all layers, and groups"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Selection Action Bar (shown when 1+ layers are selected for grouping / bulk actions) */}
          {selectedIds.length > 0 && (
            <div className="mx-2.5 mt-0.5 mb-1 px-2 py-1.5 rounded-md bg-blue-50 dark:bg-blue-500/15 border border-blue-200/80 dark:border-blue-500/30 flex items-center justify-between gap-1.5 text-[11px]">
              <span className="font-medium text-blue-700 dark:text-blue-300 font-mono-tabular truncate">
                {selectedIds.length} selected
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onCreateGroup(selectedIds)}
                  className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors"
                  title="Group selected layers (Ctrl/Cmd+G)"
                  aria-label="Group selected layers"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>

                {groups.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMoveMenuForId(null);
                        setBulkMoveMenuOpen((o) => !o);
                      }}
                      className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors"
                      title="Move selected layers to group"
                      aria-label="Move selected layers to group"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                    </button>
                    {bulkMoveMenuOpen && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-full mt-1 z-40 w-44 rounded-lg border border-neutral-200 dark:border-[#2A2F38] bg-white dark:bg-[#1F232A] shadow-lg py-1 text-xs"
                      >
                        <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                          Move Selection To
                        </div>
                        {groups.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            disabled={g.locked}
                            onClick={() => {
                              onMoveElementsToGroup(selectedIds, g.id);
                              setBulkMoveMenuOpen(false);
                            }}
                            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-45 disabled:pointer-events-none text-neutral-700 dark:text-neutral-200"
                          >
                            <Folder className="w-3 h-3 shrink-0 opacity-75" />
                            <span className="truncate flex-1">{g.name}</span>
                            {g.locked && <Lock className="w-2.5 h-2.5 opacity-60 shrink-0" />}
                          </button>
                        ))}
                        {anySelectedInGroup && (
                          <>
                            <div className="my-1 border-t border-neutral-200 dark:border-[#2A2F38]" />
                            <button
                              type="button"
                              onClick={() => {
                                onMoveElementsToGroup(selectedIds, null);
                                setBulkMoveMenuOpen(false);
                              }}
                              className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200"
                            >
                              <FolderMinus className="w-3 h-3 shrink-0 opacity-75" />
                              <span>Remove from group</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {anySelectedInGroup && (
                  <button
                    type="button"
                    onClick={() => onMoveElementsToGroup(selectedIds, null)}
                    className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors"
                    title="Ungroup selected (Ctrl/Cmd+Shift+G)"
                    aria-label="Remove selected layers from group"
                  >
                    <FolderMinus className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onDuplicateIds(selectedIds)}
                  className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors"
                  title="Duplicate selected layers"
                  aria-label="Duplicate selected layers"
                >
                  <Copy className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteIds(selectedIds)}
                  className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-900/40 dark:hover:text-red-400 transition-colors"
                  title="Delete selected layers"
                  aria-label="Delete selected layers"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectIds([])}
                  className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors"
                  title="Clear selection"
                  aria-label="Clear selection"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* Hierarchical Layer & Group List */}
          <div className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-0.5">
            {treeItems.length === 0 ? (
              <div className="px-3 py-10 text-center">
                <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  {doc.elements.length === 0 && groups.length === 0
                    ? 'No layers on canvas'
                    : 'No matching layers'}
                </p>
                <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                  {doc.elements.length === 0 && groups.length === 0
                    ? 'Draw on the canvas, create a group, or drop a preset from Elements.'
                    : 'Try a different filter term.'}
                </p>
                {doc.elements.length === 0 && groups.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('assets')}
                    className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Browse Elements</span>
                  </button>
                )}
              </div>
            ) : (
              treeItems.map((item) => {
                if (item.kind === 'element') {
                  return renderElementRow(item.element, null);
                }

                const { group, members } = item;
                const isCollapsed = Boolean(group.collapsed) && !search.trim();
                const isGroupDropTarget = dropTarget?.kind === 'group' && dropTarget.id === group.id;
                const selectableMembers = members.filter(
                  (m) => m.visible && !m.locked && group.visible && !group.locked
                );
                const allGroupSelected =
                  selectableMembers.length > 0 &&
                  selectableMembers.every((m) => selectedIds.includes(m.id));
                const someGroupSelected =
                  !allGroupSelected && members.some((m) => selectedIds.includes(m.id));

                return (
                  <div key={group.id} className="space-y-0.5">
                    {/* Group Header Row */}
                    <div
                      onDragOver={(e) => {
                        if (draggedIds.length === 0 || group.locked) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTarget({ kind: 'group', id: group.id });
                      }}
                      onDragLeave={() => {
                        if (dropTarget?.kind === 'group' && dropTarget.id === group.id) {
                          setDropTarget(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (draggedIds.length === 0 || group.locked) return;
                        e.preventDefault();
                        e.stopPropagation();
                        handleDropOnGroup(group.id);
                      }}
                      onClick={(e) => {
                        if (selectableMembers.length === 0) return;
                        const memberIds = selectableMembers.map((m) => m.id);
                        if (e.metaKey || e.ctrlKey) {
                          e.preventDefault();
                          if (allGroupSelected) {
                            const memberSet = new Set(memberIds);
                            onSelectIds(selectedIds.filter((id) => !memberSet.has(id)));
                          } else {
                            const merged = Array.from(new Set([...selectedIds, ...memberIds]));
                            onSelectIds(merged);
                          }
                        } else {
                          onSelectIds(memberIds);
                        }
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setRenamingId(group.id);
                        setRenamingKind('group');
                        setRenameValue(group.name);
                      }}
                      className={`group flex items-center gap-1 px-1.5 py-1.5 rounded-md text-xs cursor-pointer transition-colors ${
                        allGroupSelected
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium'
                          : someGroupSelected
                            ? 'bg-neutral-100/80 dark:bg-neutral-800/60 text-neutral-800 dark:text-neutral-200 font-medium'
                            : 'text-neutral-800 dark:text-neutral-200 font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800/70'
                      } ${!group.visible ? 'opacity-45' : ''} ${
                        isGroupDropTarget
                          ? 'ring-2 ring-blue-500 bg-blue-50/70 dark:bg-blue-500/20'
                          : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateGroup(group.id, { collapsed: !group.collapsed });
                        }}
                        className="p-0.5 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400 shrink-0"
                        aria-label={isCollapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>

                      {isCollapsed ? (
                        <Folder className="w-3.5 h-3.5 shrink-0 text-blue-600/80 dark:text-blue-400/80" />
                      ) : (
                        <FolderOpen className="w-3.5 h-3.5 shrink-0 text-blue-600/80 dark:text-blue-400/80" />
                      )}

                      {renamingId === group.id && renamingKind === 'group' ? (
                        <input
                          type="text"
                          value={renameValue}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename();
                            else if (e.key === 'Escape') {
                              setRenamingId(null);
                              setRenamingKind(null);
                            }
                          }}
                          className="flex-1 min-w-0 bg-white dark:bg-[#121417] text-neutral-900 dark:text-white px-1 py-0.5 rounded border border-blue-500 outline-none text-xs font-normal"
                        />
                      ) : (
                        <span className="flex-1 min-w-0 truncate">{group.name}</span>
                      )}

                      <span className="text-[10px] font-mono-tabular text-neutral-400 dark:text-neutral-500 shrink-0 mr-0.5">
                        {members.length}
                      </span>

                      {/* Group Quick Controls: Lock, Show/Hide, Duplicate, Delete */}
                      <div
                        className={`flex items-center gap-0.5 shrink-0 ${
                          !group.visible || group.locked || allGroupSelected
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100'
                        } transition-opacity`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onUpdateGroup(group.id, { locked: !group.locked })}
                          className="p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400"
                          title={group.locked ? 'Unlock group' : 'Lock group'}
                          aria-label={group.locked ? `Unlock ${group.name}` : `Lock ${group.name}`}
                        >
                          {group.locked ? (
                            <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Unlock className="w-3 h-3 opacity-60" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateGroup(group.id, { visible: !group.visible })}
                          className="p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400"
                          title={group.visible ? 'Hide group' : 'Show group'}
                          aria-label={group.visible ? `Hide ${group.name}` : `Show ${group.name}`}
                        >
                          {group.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateGroup(group.id)}
                          className="p-1 rounded hover:bg-neutral-200/80 dark:hover:bg-neutral-700/80 text-neutral-500 dark:text-neutral-400 hidden group-hover:inline-flex"
                          title="Duplicate group"
                          aria-label={`Duplicate ${group.name}`}
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDeleteGroup({
                              group,
                              memberCount: doc.elements.filter((el) => el.groupId === group.id).length,
                            })
                          }
                          className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/40 text-neutral-500 hover:text-red-600 dark:text-neutral-400 dark:hover:text-red-400 hidden group-hover:inline-flex"
                          title="Delete group"
                          aria-label={`Delete ${group.name}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Group Children */}
                    {!isCollapsed && (
                      <div className="space-y-0.5">
                        {members.length === 0 ? (
                          <div
                            onDragOver={(e) => {
                              if (draggedIds.length === 0 || group.locked) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setDropTarget({ kind: 'group', id: group.id });
                            }}
                            onDrop={(e) => {
                              if (draggedIds.length === 0 || group.locked) return;
                              e.preventDefault();
                              e.stopPropagation();
                              handleDropOnGroup(group.id);
                            }}
                            className={`relative pl-6 pr-2 py-1.5 text-[11px] italic rounded-md transition-colors ${
                              isGroupDropTarget
                                ? 'text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-500/10'
                                : 'text-neutral-400 dark:text-neutral-500'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="absolute left-2.5 top-0 bottom-0 w-px bg-neutral-200 dark:bg-neutral-700/80"
                            />
                            {group.locked ? 'Locked empty group' : 'Drop layers here'}
                          </div>
                        ) : (
                          members.map((member) => renderElementRow(member, group))
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Root drop zone shown while dragging grouped layers to easily pull them out */}
            {draggedIncludesGrouped && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropTarget({ kind: 'root', id: 'root' });
                }}
                onDragLeave={() => {
                  if (dropTarget?.kind === 'root') setDropTarget(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDropOnRoot();
                }}
                className={`mt-2 px-3 py-2 rounded-md border border-dashed text-center text-[11px] font-medium transition-colors ${
                  dropTarget?.kind === 'root'
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                    : 'border-neutral-300 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400'
                }`}
              >
                Drop here to move out of group
              </div>
            )}
          </div>

          <div className="px-3 py-2 border-t border-neutral-200 dark:border-[#2A2F38] text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center justify-between">
            <span>Drag into groups · ⌘G to group</span>
          </div>
        </div>
      ) : (
        /* Canva-inspired Elements & Templates Browser */
        <div className="flex-1 overflow-y-auto p-3 space-y-5">
          {/* Vector Shapes & Path Stamps */}
          <div>
            <h3 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 mb-2">
              Vector Shapes
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {VECTOR_STAMP_LIBRARY.map((stamp) => {
                const previewEl = stamp.create(60, 60);
                return (
                  <button
                    key={stamp.id}
                    type="button"
                    onClick={() => {
                      const el = stamp.create(Math.round(doc.width / 2), Math.round(doc.height / 2));
                      onInsertElement(el);
                    }}
                    className="flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-lg border border-neutral-200 dark:border-[#2A2F38] bg-neutral-50/70 dark:bg-[#14171C] hover:border-blue-500/60 hover:bg-blue-50/40 dark:hover:bg-blue-500/10 transition-colors"
                  >
                    <svg width="42" height="42" viewBox="0 0 120 120" className="overflow-visible">
                      {previewEl.type === 'path' && (
                        <path
                          d={getPathD(previewEl, 1)}
                          fill={previewEl.fill}
                          stroke={previewEl.stroke}
                          strokeWidth={previewEl.stroke !== 'none' ? Math.max(4, previewEl.strokeWidth) : 0}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {previewEl.type === 'polygon' && (
                        <polygon
                          points={getPolygonVertices(previewEl)
                            .map((p) => `${p.x},${p.y}`)
                            .join(' ')}
                          fill={previewEl.fill}
                        />
                      )}
                    </svg>
                    <span className="text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                      {stamp.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Starter Artboard Templates */}
          <div className="pt-3 border-t border-neutral-200 dark:border-[#2A2F38]">
            <h3 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 mb-2">
              Artboard Templates
            </h3>
            <div className="space-y-1.5">
              {DOCUMENT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onApplyTemplate(tpl.id)}
                  className="w-full text-left px-3 py-2 rounded-lg border border-neutral-200 dark:border-[#2A2F38] hover:border-blue-500/60 hover:bg-neutral-50 dark:hover:bg-[#21252C] transition-colors"
                >
                  <div className="text-xs font-medium text-neutral-800 dark:text-neutral-200">
                    {tpl.name}
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono-tabular mt-0.5">
                    {tpl.subtitle}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Import SVG File */}
          <div className="pt-3 border-t border-neutral-200 dark:border-[#2A2F38]">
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
              className="w-full flex flex-col items-center justify-center gap-1 px-3 py-3 text-xs font-medium rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                <span>Import SVG File</span>
              </span>
              <span className="text-[11px] font-normal text-neutral-500 dark:text-neutral-400">
                or drag &amp; drop anywhere
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Delete Group Confirmation Dialog (portaled to body so panel slide transforms never clip fixed overlay) */}
      {pendingDeleteGroup &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-950/50 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-group-dialog-title"
            onClick={() => setPendingDeleteGroup(null)}
          >
            <div
              className="w-full max-w-sm rounded-xl bg-white dark:bg-[#1A1D22] border border-neutral-200 dark:border-[#2A2F38] shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3
                      id="delete-group-dialog-title"
                      className="font-display font-semibold text-sm text-neutral-900 dark:text-neutral-100 truncate"
                    >
                      Delete &ldquo;{pendingDeleteGroup.group.name}&rdquo;?
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                      {pendingDeleteGroup.memberCount > 0
                        ? `This group contains ${pendingDeleteGroup.memberCount} ${
                            pendingDeleteGroup.memberCount === 1 ? 'layer' : 'layers'
                          }. Choose whether to delete the group along with all its layers, or ungroup and keep the layers on the canvas.`
                        : 'This empty group will be removed from the layers panel.'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-neutral-50 dark:bg-[#14171C] border-t border-neutral-200 dark:border-[#2A2F38] flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingDeleteGroup(null)}
                  className="px-3 py-1.5 rounded-md text-xs font-medium text-neutral-700 dark:text-neutral-300 bg-white dark:bg-[#1F232A] border border-neutral-200 dark:border-[#2A2F38] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                >
                  Cancel
                </button>
                {pendingDeleteGroup.memberCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteGroup(pendingDeleteGroup.group.id, 'ungroup');
                      setPendingDeleteGroup(null);
                    }}
                    className="px-3 py-1.5 rounded-md text-xs font-medium text-neutral-800 dark:text-neutral-200 bg-neutral-200/75 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                  >
                    Ungroup Only
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDeleteGroup(pendingDeleteGroup.group.id, 'with-layers');
                    setPendingDeleteGroup(null);
                  }}
                  className="px-3 py-1.5 rounded-md text-xs font-medium text-white bg-red-600 hover:bg-red-700 transition-colors"
                >
                  {pendingDeleteGroup.memberCount > 0 ? 'Delete Group & Layers' : 'Delete Group'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
};
