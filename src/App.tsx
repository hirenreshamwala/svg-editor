import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Upload } from 'lucide-react';
import { CanvasStage } from './components/CanvasStage.tsx';
import { ExportModal } from './components/ExportModal.tsx';
import { InspectorPanel } from './components/InspectorPanel.tsx';
import { LayersPanel } from './components/LayersPanel.tsx';
import { ShareModal } from './components/ShareModal.tsx';
import { SvgCodeEditor } from './components/SvgCodeEditor.tsx';
import { TopBar } from './components/TopBar.tsx';
import { getInitialRoomId, useCollaboration } from './hooks/useCollaboration.ts';
import type {
  ElementPatch,
  LayerGroup,
  PathElement,
  ToolType,
  Vec2,
  VectorDocument,
  VectorElement,
} from './types/vector.ts';
import {
  computePathBounds,
  importSvgMarkup,
  isElementEffectivelyLocked,
  isElementEffectivelyVisible,
  resizeElementToBox,
  translateElement,
} from './utils/svgEngine.ts';
import { createId, createStarterDocument, DOCUMENT_TEMPLATES } from './utils/templates.ts';

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem('forma-theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore storage errors
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [roomId, setRoomId] = useState<string>(getInitialRoomId);
  const [doc, setDoc] = useState<VectorDocument>(() => createStarterDocument(getInitialRoomId()));

  // Editor state
  const [tool, setTool] = useState<ToolType>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeNodeIndex, setActiveNodeIndex] = useState<number | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<Vec2>({ x: 80, y: 40 });
  const [fitRequestId, setFitRequestId] = useState<number>(0);
  const triggerFitToViewport = useCallback(() => setFitRequestId((n) => n + 1), []);
  const [clearDraftId, setClearDraftId] = useState<number>(0);
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);

  // Modals & Responsive sidebars
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [codeEditorOpen, setCodeEditorOpen] = useState(false);
  const [leftPanelOpen, setLeftPanelOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 1024
  );
  const [rightPanelOpen, setRightPanelOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 1024
  );
  const [toast, setToast] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);
  const stageWrapperRef = useRef<HTMLDivElement | null>(null);

  // Undo / Redo history stacks
  const [past, setPast] = useState<VectorDocument[]>([]);
  const [future, setFuture] = useState<VectorDocument[]>([]);

  const docRef = useRef(doc);
  docRef.current = doc;

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Apply Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('forma-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Real-time WebSocket collaboration hook
  const collab = useCollaboration({
    roomId,
    onInitDoc: useCallback((remoteDoc: VectorDocument) => {
      setDoc(remoteDoc);
      setPast([]);
      setFuture([]);
      triggerFitToViewport();
    }, [triggerFitToViewport]),
    onRemoteElementCreated: useCallback((el: VectorElement) => {
      setDoc((prev) => {
        if (prev.elements.some((item) => item.id === el.id)) return prev;
        return { ...prev, elements: [...prev.elements, el], version: prev.version + 1 };
      });
    }, []),
    onRemoteElementUpdated: useCallback((id: string, patch: Partial<VectorElement>) => {
      setDoc((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === id ? ({ ...el, ...patch, id: el.id } as VectorElement) : el
        ),
        version: prev.version + 1,
      }));
    }, []),
    onRemoteBatchUpdated: useCallback((patches: ElementPatch[]) => {
      const patchMap = new Map(patches.map((p) => [p.id, p.patch]));
      setDoc((prev) => ({
        ...prev,
        elements: prev.elements.map((el) => {
          const patch = patchMap.get(el.id);
          return patch ? ({ ...el, ...patch, id: el.id } as VectorElement) : el;
        }),
        version: prev.version + 1,
      }));
    }, []),
    onRemoteElementDeleted: useCallback((ids: string[]) => {
      const idSet = new Set(ids);
      setDoc((prev) => ({
        ...prev,
        elements: prev.elements.filter((el) => !idSet.has(el.id)),
        version: prev.version + 1,
      }));
      setSelectedIds((prev) => prev.filter((id) => !idSet.has(id)));
    }, []),
    onRemoteElementsReordered: useCallback((orderedIds: string[]) => {
      setDoc((prev) => {
        const byId = new Map(prev.elements.map((el) => [el.id, el]));
        const next: VectorElement[] = [];
        for (const id of orderedIds) {
          const item = byId.get(id);
          if (item) {
            next.push(item);
            byId.delete(id);
          }
        }
        for (const rest of byId.values()) next.push(rest);
        return { ...prev, elements: next, version: prev.version + 1 };
      });
    }, []),
    onRemoteDocUpdated: useCallback(
      (patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>>) => {
        setDoc((prev) => ({ ...prev, ...patch, version: prev.version + 1 }));
      },
      []
    ),
    onRemoteDocReplaced: useCallback((remoteDoc: VectorDocument) => {
      const dimsChanged =
        remoteDoc.width !== docRef.current.width || remoteDoc.height !== docRef.current.height;
      setDoc(remoteDoc);
      setSelectedIds([]);
      setActiveNodeIndex(null);
      if (dimsChanged) triggerFitToViewport();
    }, [triggerFitToViewport]),
  });

  // Sync local selection to room peers
  useEffect(() => {
    collab.sendSelection(selectedIds);
  }, [selectedIds, collab.sendSelection]);

  // History helper
  const pushHistorySnapshot = useCallback(() => {
    setPast((prev) => [...prev.slice(-39), structuredClone(docRef.current)]);
    setFuture([]);
  }, []);

  const handleUndo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const previousDoc = prev[prev.length - 1];
      setFuture((f) => [structuredClone(docRef.current), ...f.slice(0, 39)]);
      setDoc(previousDoc);
      collab.sendDocReplace(previousDoc);
      return prev.slice(0, -1);
    });
  }, [collab]);

  const handleRedo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const nextDoc = prev[0];
      setPast((p) => [...p.slice(-39), structuredClone(docRef.current)]);
      setDoc(nextDoc);
      collab.sendDocReplace(nextDoc);
      return prev.slice(1);
    });
  }, [collab]);

  // Throttled broadcast buffer for continuous pointer drags
  const lastDragEmitRef = useRef<number>(0);

  const handleCreateElement = useCallback(
    (el: VectorElement) => {
      pushHistorySnapshot();
      setDoc((prev) => ({
        ...prev,
        elements: [...prev.elements, el],
        version: prev.version + 1,
      }));
      collab.sendCreate(el);
    },
    [pushHistorySnapshot, collab]
  );

  const handleUpdateElement = useCallback(
    (id: string, patch: Partial<VectorElement>, commitHistory = true) => {
      if (commitHistory) pushHistorySnapshot();
      setDoc((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === id ? ({ ...el, ...patch, id: el.id } as VectorElement) : el
        ),
        version: prev.version + 1,
      }));
      const now = performance.now();
      if (commitHistory || now - lastDragEmitRef.current >= 28) {
        lastDragEmitRef.current = now;
        collab.sendUpdate(id, patch);
      }
    },
    [pushHistorySnapshot, collab]
  );

  const handleBatchUpdateElements = useCallback(
    (patches: ElementPatch[], commitHistory = true) => {
      if (commitHistory) pushHistorySnapshot();
      const patchMap = new Map(patches.map((p) => [p.id, p.patch]));
      setDoc((prev) => ({
        ...prev,
        elements: prev.elements.map((el) => {
          const patch = patchMap.get(el.id);
          return patch ? ({ ...el, ...patch, id: el.id } as VectorElement) : el;
        }),
        version: prev.version + 1,
      }));
      const now = performance.now();
      if (commitHistory || now - lastDragEmitRef.current >= 28) {
        lastDragEmitRef.current = now;
        collab.sendBatchUpdate(patches);
      }
    },
    [pushHistorySnapshot, collab]
  );

  const handleReplaceElement = useCallback(
    (replacement: VectorElement) => {
      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...docRef.current,
        elements: docRef.current.elements.map((el) => (el.id === replacement.id ? replacement : el)),
        version: docRef.current.version + 1,
      };
      setDoc(nextDoc);
      collab.sendDocReplace(nextDoc);
    },
    [pushHistorySnapshot, collab]
  );

  const handleDeleteIds = useCallback(
    (ids: string[]) => {
      const groups = docRef.current.groups;
      const deletable = ids.filter((id) => {
        const found = docRef.current.elements.find((e) => e.id === id);
        return found && !isElementEffectivelyLocked(found, groups);
      });
      if (deletable.length === 0) return;
      pushHistorySnapshot();
      const idSet = new Set(deletable);
      setDoc((prev) => ({
        ...prev,
        elements: prev.elements.filter((el) => !idSet.has(el.id)),
        version: prev.version + 1,
      }));
      setSelectedIds((prev) => prev.filter((id) => !idSet.has(id)));
      setActiveNodeIndex(null);
      collab.sendDelete(deletable);
    },
    [pushHistorySnapshot, collab]
  );

  const handleDuplicateIds = useCallback(
    (ids: string[]) => {
      const toCopy = docRef.current.elements.filter((el) => ids.includes(el.id));
      if (toCopy.length === 0) return;
      pushHistorySnapshot();
      const copies: VectorElement[] = toCopy.map((orig) => {
        const cloned = structuredClone(orig);
        cloned.id = createId(orig.type);
        cloned.name = `${orig.name} Copy`;
        cloned.locked = false;
        const shifted = translateElement(cloned, 20, 20);
        return { ...cloned, ...shifted } as VectorElement;
      });
      setDoc((prev) => ({
        ...prev,
        elements: [...prev.elements, ...copies],
        version: prev.version + 1,
      }));
      setSelectedIds(copies.map((c) => c.id));
      for (const c of copies) {
        collab.sendCreate(c);
      }
    },
    [pushHistorySnapshot, collab]
  );

  const handleReorderElements = useCallback(
    (orderedIds: string[]) => {
      pushHistorySnapshot();
      const byId = new Map(docRef.current.elements.map((el) => [el.id, el]));
      const next: VectorElement[] = [];
      for (const id of orderedIds) {
        const found = byId.get(id);
        if (found) {
          next.push(found);
          byId.delete(id);
        }
      }
      for (const leftover of byId.values()) next.push(leftover);
      setDoc((prev) => ({ ...prev, elements: next, version: prev.version + 1 }));
      collab.sendReorder(next.map((e) => e.id));
    },
    [pushHistorySnapshot, collab]
  );

  const handleReorderStep = useCallback(
    (direction: 'front' | 'back') => {
      if (selectedIds.length === 0) return;
      const selSet = new Set(selectedIds);
      const unselected = docRef.current.elements.filter((e) => !selSet.has(e.id));
      const selected = docRef.current.elements.filter((e) => selSet.has(e.id));
      const nextOrder =
        direction === 'front'
          ? [...unselected, ...selected].map((e) => e.id)
          : [...selected, ...unselected].map((e) => e.id);
      handleReorderElements(nextOrder);
    },
    [selectedIds, handleReorderElements]
  );

  const handleUpdateDoc = useCallback(
    (patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>>) => {
      setDoc((prev) => ({ ...prev, ...patch, version: prev.version + 1 }));
      collab.sendDocUpdate(patch);
    },
    [collab]
  );

  const handleAlignElements = useCallback(
    (mode: 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom') => {
      const groups = docRef.current.groups;
      const targets = docRef.current.elements.filter(
        (el) => selectedIds.includes(el.id) && !isElementEffectivelyLocked(el, groups)
      );
      if (targets.length === 0) return;

      // Single element aligns against the artboard; multiple elements align against their shared bounding box
      const refBox =
        targets.length === 1
          ? { x: 0, y: 0, width: docRef.current.width, height: docRef.current.height }
          : {
              x: Math.min(...targets.map((t) => t.x)),
              y: Math.min(...targets.map((t) => t.y)),
              width:
                Math.max(...targets.map((t) => t.x + t.width)) -
                Math.min(...targets.map((t) => t.x)),
              height:
                Math.max(...targets.map((t) => t.y + t.height)) -
                Math.min(...targets.map((t) => t.y)),
            };

      const patches: ElementPatch[] = targets.map((el) => {
        let dx = 0;
        let dy = 0;
        if (mode === 'left') dx = refBox.x - el.x;
        else if (mode === 'centerH') dx = refBox.x + refBox.width / 2 - (el.x + el.width / 2);
        else if (mode === 'right') dx = refBox.x + refBox.width - (el.x + el.width);
        else if (mode === 'top') dy = refBox.y - el.y;
        else if (mode === 'centerV') dy = refBox.y + refBox.height / 2 - (el.y + el.height / 2);
        else if (mode === 'bottom') dy = refBox.y + refBox.height - (el.y + el.height);
        return { id: el.id, patch: translateElement(el, dx, dy) };
      });

      handleBatchUpdateElements(patches, true);
    },
    [selectedIds, handleBatchUpdateElements]
  );

  // Layer Group operations (undo/redo safe & real-time synced)
  const handleCreateGroup = useCallback(
    (elementIds?: string[], customName?: string): string => {
      const cur = docRef.current;
      const existingGroups = cur.groups || [];
      const usedNames = new Set(existingGroups.map((g) => g.name.toLowerCase()));
      let idx = existingGroups.length + 1;
      let groupName = customName?.trim() || `Group ${idx}`;
      while (!customName && usedNames.has(groupName.toLowerCase())) {
        idx += 1;
        groupName = `Group ${idx}`;
      }

      const newGroup: LayerGroup = {
        id: createId('grp'),
        name: groupName,
        visible: true,
        locked: false,
        collapsed: false,
      };

      const targetIds = new Set(
        (elementIds || []).filter((id) => {
          const el = cur.elements.find((item) => item.id === id);
          return el && !isElementEffectivelyLocked(el, existingGroups);
        })
      );

      let nextElements = cur.elements;
      if (targetIds.size > 0) {
        // Place grouped elements contiguously at the topmost selected element's z-index
        let topIdx = -1;
        cur.elements.forEach((el, i) => {
          if (targetIds.has(el.id)) topIdx = i;
        });
        const moved = cur.elements
          .filter((el) => targetIds.has(el.id))
          .map((el) => ({ ...el, groupId: newGroup.id }) as VectorElement);
        const before = cur.elements.slice(0, topIdx + 1).filter((el) => !targetIds.has(el.id));
        const after = cur.elements.slice(topIdx + 1).filter((el) => !targetIds.has(el.id));
        nextElements = [...before, ...moved, ...after];
      }

      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...cur,
        groups: [...existingGroups, newGroup],
        elements: nextElements,
        version: cur.version + 1,
      };
      setDoc(nextDoc);
      if (targetIds.size > 0) {
        setSelectedIds(Array.from(targetIds));
      }
      collab.sendDocReplace(nextDoc);
      showToast(
        targetIds.size > 0
          ? `Grouped ${targetIds.size} ${targetIds.size === 1 ? 'layer' : 'layers'} into "${newGroup.name}"`
          : `Created "${newGroup.name}"`
      );
      return newGroup.id;
    },
    [pushHistorySnapshot, collab, showToast]
  );

  const handleUpdateGroup = useCallback(
    (groupId: string, patch: Partial<LayerGroup>) => {
      const cur = docRef.current;
      const existingGroups = cur.groups || [];
      if (!existingGroups.some((g) => g.id === groupId)) return;

      const isCollapseOnly =
        Object.keys(patch).length === 1 && Object.prototype.hasOwnProperty.call(patch, 'collapsed');

      const nextGroups = existingGroups.map((g) => (g.id === groupId ? { ...g, ...patch } : g));
      if (isCollapseOnly) {
        setDoc((prev) => ({ ...prev, groups: nextGroups }));
        return;
      }

      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...cur,
        groups: nextGroups,
        version: cur.version + 1,
      };
      setDoc(nextDoc);

      // Clear selection of layers inside a group when the group becomes hidden or locked
      if (patch.visible === false || patch.locked === true) {
        const memberIds = new Set(cur.elements.filter((e) => e.groupId === groupId).map((e) => e.id));
        setSelectedIds((prev) => prev.filter((id) => !memberIds.has(id)));
      }
      collab.sendDocReplace(nextDoc);
    },
    [pushHistorySnapshot, collab]
  );

  const handleMoveElementsToGroup = useCallback(
    (elementIds: string[], targetGroupId: string | null) => {
      const cur = docRef.current;
      const existingGroups = cur.groups || [];
      if (targetGroupId !== null && !existingGroups.some((g) => g.id === targetGroupId)) return;

      const targetGroup = targetGroupId ? existingGroups.find((g) => g.id === targetGroupId) : null;
      if (targetGroup?.locked) {
        showToast(`"${targetGroup.name}" is locked`);
        return;
      }

      const idSet = new Set(
        elementIds.filter((id) => {
          const el = cur.elements.find((item) => item.id === id);
          return el && !isElementEffectivelyLocked(el, existingGroups);
        })
      );
      if (idSet.size === 0) return;

      const updatedMoved = cur.elements
        .filter((el) => idSet.has(el.id))
        .map((el) => ({ ...el, groupId: targetGroupId }) as VectorElement);
      const remaining = cur.elements.filter((el) => !idSet.has(el.id));

      let nextElements: VectorElement[];
      if (targetGroupId) {
        // Insert right above the topmost existing member of targetGroup (or at top if empty)
        let lastGroupIdx = -1;
        remaining.forEach((el, i) => {
          if (el.groupId === targetGroupId) lastGroupIdx = i;
        });
        if (lastGroupIdx !== -1) {
          nextElements = [
            ...remaining.slice(0, lastGroupIdx + 1),
            ...updatedMoved,
            ...remaining.slice(lastGroupIdx + 1),
          ];
        } else {
          nextElements = [...remaining, ...updatedMoved];
        }
      } else {
        // Keep relative order when moving out to root
        nextElements = cur.elements.map((el) =>
          idSet.has(el.id) ? ({ ...el, groupId: null } as VectorElement) : el
        );
      }

      pushHistorySnapshot();
      const nextGroups = targetGroupId
        ? existingGroups.map((g) => (g.id === targetGroupId ? { ...g, collapsed: false } : g))
        : existingGroups;
      const nextDoc: VectorDocument = {
        ...cur,
        groups: nextGroups,
        elements: nextElements,
        version: cur.version + 1,
      };
      setDoc(nextDoc);
      collab.sendDocReplace(nextDoc);
      if (targetGroup) {
        showToast(`Moved ${idSet.size} ${idSet.size === 1 ? 'layer' : 'layers'} to "${targetGroup.name}"`);
      } else {
        showToast(`Removed ${idSet.size} ${idSet.size === 1 ? 'layer' : 'layers'} from group`);
      }
    },
    [pushHistorySnapshot, collab, showToast]
  );

  const handleDuplicateGroup = useCallback(
    (groupId: string) => {
      const cur = docRef.current;
      const existingGroups = cur.groups || [];
      const origGroup = existingGroups.find((g) => g.id === groupId);
      if (!origGroup) return;

      const clonedGroup: LayerGroup = {
        id: createId('grp'),
        name: `${origGroup.name} Copy`,
        visible: origGroup.visible,
        locked: false,
        collapsed: false,
      };

      const members = cur.elements.filter((el) => el.groupId === groupId);
      const clonedMembers: VectorElement[] = members.map((orig) => {
        const cloned = structuredClone(orig);
        cloned.id = createId(orig.type);
        cloned.groupId = clonedGroup.id;
        cloned.locked = false;
        const shifted = translateElement(cloned, 24, 24);
        return { ...cloned, ...shifted } as VectorElement;
      });

      let lastIdx = -1;
      cur.elements.forEach((el, i) => {
        if (el.groupId === groupId) lastIdx = i;
      });

      const nextElements =
        lastIdx !== -1
          ? [...cur.elements.slice(0, lastIdx + 1), ...clonedMembers, ...cur.elements.slice(lastIdx + 1)]
          : [...cur.elements, ...clonedMembers];

      const groupIdx = existingGroups.findIndex((g) => g.id === groupId);
      const nextGroups = [
        ...existingGroups.slice(0, groupIdx + 1),
        clonedGroup,
        ...existingGroups.slice(groupIdx + 1),
      ];

      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...cur,
        groups: nextGroups,
        elements: nextElements,
        version: cur.version + 1,
      };
      setDoc(nextDoc);
      setSelectedIds(clonedMembers.map((m) => m.id));
      collab.sendDocReplace(nextDoc);
      showToast(`Duplicated "${origGroup.name}"`);
    },
    [pushHistorySnapshot, collab, showToast]
  );

  const handleDeleteGroup = useCallback(
    (groupId: string, mode: 'with-layers' | 'ungroup' = 'with-layers') => {
      const cur = docRef.current;
      const existingGroups = cur.groups || [];
      const target = existingGroups.find((g) => g.id === groupId);
      if (!target) return;

      const memberIds = new Set(cur.elements.filter((el) => el.groupId === groupId).map((el) => el.id));
      const nextGroups = existingGroups.filter((g) => g.id !== groupId);
      const nextElements =
        mode === 'with-layers'
          ? cur.elements.filter((el) => el.groupId !== groupId)
          : cur.elements.map((el) =>
              el.groupId === groupId ? ({ ...el, groupId: null } as VectorElement) : el
            );

      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...cur,
        groups: nextGroups,
        elements: nextElements,
        version: cur.version + 1,
      };
      setDoc(nextDoc);
      if (mode === 'with-layers') {
        setSelectedIds((prev) => prev.filter((id) => !memberIds.has(id)));
        setActiveNodeIndex(null);
      }
      collab.sendDocReplace(nextDoc);
      showToast(
        mode === 'with-layers'
          ? `Deleted "${target.name}"`
          : `Ungrouped "${target.name}" (${memberIds.size} ${memberIds.size === 1 ? 'layer' : 'layers'} kept)`
      );
    },
    [pushHistorySnapshot, collab, showToast]
  );

  const handleApplyTemplate = useCallback(
    (templateId: string) => {
      const tpl = DOCUMENT_TEMPLATES.find((t) => t.id === templateId);
      if (!tpl) return;
      pushHistorySnapshot();
      const nextDoc = tpl.build(roomId);
      setDoc(nextDoc);
      setSelectedIds([]);
      setActiveNodeIndex(null);
      collab.sendDocReplace(nextDoc);
      triggerFitToViewport();
      showToast(`Loaded "${tpl.name}" template`);
    },
    [roomId, pushHistorySnapshot, collab, triggerFitToViewport, showToast]
  );

  const handleClearAll = useCallback(() => {
    const cur = docRef.current;
    const hasAnything = cur.elements.length > 0 || (cur.groups?.length ?? 0) > 0;
    if (hasAnything) {
      pushHistorySnapshot();
    }
    const nextDoc: VectorDocument = {
      ...cur,
      elements: [],
      groups: [],
      version: cur.version + 1,
    };
    setDoc(nextDoc);
    setSelectedIds([]);
    setActiveNodeIndex(null);
    setClearDraftId((n) => n + 1);
    setTool('select');
    setClearConfirmOpen(false);
    collab.sendDocReplace(nextDoc);
    triggerFitToViewport();
    showToast('Cleared viewport, layers, and groups');
  }, [pushHistorySnapshot, collab, triggerFitToViewport, showToast]);

  const importSvgFiles = useCallback(
    async (files: File[], dropPoint?: Vec2) => {
      const svgFiles = files.filter(
        (f) => f.type === 'image/svg+xml' || f.name.toLowerCase().endsWith('.svg')
      );

      if (svgFiles.length === 0) {
        showToast('Please drop an .svg vector file');
        return;
      }

      const contents = await Promise.all(svgFiles.map((f) => f.text()));
      const allImported: VectorElement[] = [];
      const allImportedGroups: LayerGroup[] = [];
      let adoptedWidth: number | undefined;
      let adoptedHeight: number | undefined;
      let adoptedBackground: string | undefined;
      let adoptedName: string | undefined;
      const isBlankArtboard = docRef.current.elements.length === 0;

      for (let i = 0; i < contents.length; i++) {
        const parsed = importSvgMarkup(contents[i]);
        if (parsed.elements.length === 0) continue;
        if (parsed.groups && parsed.groups.length > 0) {
          allImportedGroups.push(...parsed.groups);
        }

        const minX = Math.min(...parsed.elements.map((e) => e.x));
        const minY = Math.min(...parsed.elements.map((e) => e.y));
        const maxX = Math.max(...parsed.elements.map((e) => e.x + e.width));
        const maxY = Math.max(...parsed.elements.map((e) => e.y + e.height));
        const groupW = Math.max(1, maxX - minX);
        const groupH = Math.max(1, maxY - minY);

        // When importing a single SVG onto a blank artboard (via Upload OR drag-and-drop),
        // adopt its native canvas dimensions and keep all coordinates intact, then fit the viewport.
        if (isBlankArtboard && svgFiles.length === 1) {
          adoptedWidth = parsed.width ?? Math.max(100, Math.ceil(groupW));
          adoptedHeight = parsed.height ?? Math.max(100, Math.ceil(groupH));
          if (parsed.background) adoptedBackground = parsed.background;
          if (docRef.current.name === 'Untitled Vector') {
            adoptedName =
              parsed.title?.slice(0, 64) ||
              svgFiles[0].name.replace(/\.svg$/i, '').replace(/[-_]+/g, ' ').trim() ||
              undefined;
          }
          if (!parsed.width && !parsed.height && (minX !== 0 || minY !== 0)) {
            for (const el of parsed.elements) {
              allImported.push({ ...el, ...translateElement(el, -minX, -minY) } as VectorElement);
            }
          } else {
            allImported.push(...parsed.elements);
          }
          continue;
        }

        // On an existing non-blank artboard, proportionally scale down only if larger than the artboard
        const artW = docRef.current.width;
        const artH = docRef.current.height;
        const maxFitW = artW * 0.88;
        const maxFitH = artH * 0.88;
        const scale =
          groupW > maxFitW || groupH > maxFitH ? Math.min(maxFitW / groupW, maxFitH / groupH) : 1;

        const scaledW = groupW * scale;
        const scaledH = groupH * scale;
        const offsetStep = i * 28;
        const targetCx = (dropPoint?.x ?? artW / 2) + offsetStep;
        const targetCy = (dropPoint?.y ?? artH / 2) + offsetStep;
        const targetLeft = targetCx - scaledW / 2;
        const targetTop = targetCy - scaledH / 2;

        for (const el of parsed.elements) {
          if (scale < 0.999) {
            const nextBox = {
              x: targetLeft + (el.x - minX) * scale,
              y: targetTop + (el.y - minY) * scale,
              width: Math.max(1, el.width * scale),
              height: Math.max(1, el.height * scale),
            };
            allImported.push({ ...el, ...resizeElementToBox(el, nextBox) } as VectorElement);
          } else {
            const dx = targetLeft - minX;
            const dy = targetTop - minY;
            allImported.push({ ...el, ...translateElement(el, dx, dy) } as VectorElement);
          }
        }
      }

      if (allImported.length === 0) {
        showToast('No supported SVG shapes or paths found in file');
        return;
      }

      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...docRef.current,
        name: adoptedName ?? docRef.current.name,
        width: adoptedWidth ?? docRef.current.width,
        height: adoptedHeight ?? docRef.current.height,
        background: adoptedBackground ?? docRef.current.background,
        groups: [...(docRef.current.groups || []), ...allImportedGroups],
        elements: [...docRef.current.elements, ...allImported],
        version: docRef.current.version + 1,
      };
      setDoc(nextDoc);
      setSelectedIds(isBlankArtboard ? [] : allImported.map((e) => e.id));
      setTool('select');
      collab.sendDocReplace(nextDoc);
      if (isBlankArtboard || adoptedWidth !== undefined || adoptedHeight !== undefined) {
        triggerFitToViewport();
      }
      showToast(
        svgFiles.length > 1
          ? `Imported ${allImported.length} layers from ${svgFiles.length} SVG files`
          : `Imported ${allImported.length} vector ${allImported.length === 1 ? 'layer' : 'layers'}`
      );
    },
    [pushHistorySnapshot, collab, triggerFitToViewport, showToast]
  );

  const handleImportSvgFile = useCallback(
    (file: File) => {
      void importSvgFiles([file]);
    },
    [importSvgFiles]
  );

  const isExternalFileDrag = (e: React.DragEvent): boolean => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    return types.includes('Files');
  };

  useEffect(() => {
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
    };
    window.addEventListener('blur', resetDrag);
    return () => window.removeEventListener('blur', resetDrag);
  }, []);

  const handleWorkspaceDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleWorkspaceDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleWorkspaceDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleWorkspaceDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);

    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;

    // If dropped over the canvas area, convert cursor coordinates to artboard space
    let dropPoint: Vec2 | undefined;
    const stageRect = stageWrapperRef.current?.getBoundingClientRect();
    if (
      stageRect &&
      e.clientX >= stageRect.left &&
      e.clientX <= stageRect.right &&
      e.clientY >= stageRect.top &&
      e.clientY <= stageRect.bottom
    ) {
      const artX = (e.clientX - stageRect.left - pan.x) / zoom;
      const artY = (e.clientY - stageRect.top - pan.y) / zoom;
      if (
        artX >= -80 &&
        artX <= docRef.current.width + 80 &&
        artY >= -80 &&
        artY <= docRef.current.height + 80
      ) {
        dropPoint = {
          x: Math.max(0, Math.min(docRef.current.width, artX)),
          y: Math.max(0, Math.min(docRef.current.height, artY)),
        };
      }
    }

    void importSvgFiles(files, dropPoint);
  };

  const handleApplyDocumentCode = useCallback(
    (parsed: {
      width?: number;
      height?: number;
      background?: string;
      elements: VectorElement[];
      groups?: LayerGroup[];
    }) => {
      const prev = docRef.current;
      const nextWidth = parsed.width ?? prev.width;
      const nextHeight = parsed.height ?? prev.height;
      const dimensionsChanged = nextWidth !== prev.width || nextHeight !== prev.height;
      const wasEmpty = prev.elements.length === 0 && parsed.elements.length > 0;

      pushHistorySnapshot();
      const nextDoc: VectorDocument = {
        ...prev,
        width: nextWidth,
        height: nextHeight,
        background: parsed.background ?? prev.background,
        groups: parsed.groups ?? [],
        elements: parsed.elements,
        version: prev.version + 1,
      };
      setDoc(nextDoc);
      setSelectedIds([]);
      setActiveNodeIndex(null);
      collab.sendDocReplace(nextDoc);
      if (dimensionsChanged || wasEmpty) {
        triggerFitToViewport();
      }
    },
    [pushHistorySnapshot, collab, triggerFitToViewport]
  );

  const handleApplySelectionCode = useCallback(
    (replacementElements: VectorElement[]) => {
      const selSet = new Set(selectedIds);
      if (selSet.size === 0) return;
      pushHistorySnapshot();
      const cur = docRef.current.elements;
      const firstIdx = cur.findIndex((el) => selSet.has(el.id));
      const remaining = cur.filter((el) => !selSet.has(el.id));
      const insertAt = firstIdx === -1 ? remaining.length : Math.min(firstIdx, remaining.length);
      const nextElements = [
        ...remaining.slice(0, insertAt),
        ...replacementElements,
        ...remaining.slice(insertAt),
      ];
      const nextDoc: VectorDocument = {
        ...docRef.current,
        elements: nextElements,
        version: docRef.current.version + 1,
      };
      setDoc(nextDoc);
      setSelectedIds(replacementElements.map((e) => e.id));
      setActiveNodeIndex(null);
      collab.sendDocReplace(nextDoc);
    },
    [selectedIds, pushHistorySnapshot, collab]
  );

  const handleSwitchRoom = useCallback(
    (nextRoomId: string) => {
      setRoomId(nextRoomId);
      const url = new URL(window.location.href);
      url.searchParams.set('room', nextRoomId);
      window.history.replaceState({}, '', url.toString());
      setSelectedIds([]);
      setActiveNodeIndex(null);
      showToast(`Joined room "${nextRoomId}"`);
    },
    [showToast]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (isEditingInput) return;

      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key === '0') {
        e.preventDefault();
        triggerFitToViewport();
        return;
      }

      if (mod && e.key === '`') {
        e.preventDefault();
        setCodeEditorOpen((o) => !o);
        return;
      }

      if (mod && e.key === '\\') {
        e.preventDefault();
        const shouldShow = !(leftPanelOpen || rightPanelOpen);
        setLeftPanelOpen(shouldShow);
        setRightPanelOpen(shouldShow);
        return;
      }

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateIds(selectedIds);
        return;
      }
      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          if (selectedIds.length > 0) handleMoveElementsToGroup(selectedIds, null);
        } else if (selectedIds.length > 0) {
          handleCreateGroup(selectedIds);
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const groups = docRef.current.groups;
        setSelectedIds(
          docRef.current.elements
            .filter((el) => isElementEffectivelyVisible(el, groups) && !isElementEffectivelyLocked(el, groups))
            .map((el) => el.id)
        );
        return;
      }

      // Delete active Bezier anchor node or selected layers
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (tool === 'node' && selectedIds.length === 1 && activeNodeIndex !== null) {
          const el = docRef.current.elements.find((item) => item.id === selectedIds[0]);
          if (
            el &&
            !isElementEffectivelyLocked(el, docRef.current.groups) &&
            el.type === 'path' &&
            el.points.length > 2
          ) {
            e.preventDefault();
            const pts = el.points.filter((_, i) => i !== activeNodeIndex);
            const bounds = computePathBounds(pts);
            handleUpdateElement(el.id, { points: pts, ...bounds } as Partial<PathElement>, true);
            setActiveNodeIndex(Math.max(0, activeNodeIndex - 1));
            return;
          }
        }
        if (selectedIds.length > 0) {
          e.preventDefault();
          handleDeleteIds(selectedIds);
        }
        return;
      }

      // Arrow key nudging
      if (
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        selectedIds.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const groups = docRef.current.groups;
        const patches: ElementPatch[] = docRef.current.elements
          .filter((el) => selectedIds.includes(el.id) && !isElementEffectivelyLocked(el, groups))
          .map((el) => ({ id: el.id, patch: translateElement(el, dx, dy) }));
        if (patches.length > 0) {
          handleBatchUpdateElements(patches, true);
        }
        return;
      }

      if (e.key === 'Escape') {
        if (clearConfirmOpen) {
          setClearConfirmOpen(false);
        } else if (tool !== 'select') {
          setTool('select');
          setActiveNodeIndex(null);
        } else {
          setSelectedIds([]);
        }
        return;
      }

      if (e.key === ']') {
        handleReorderStep('front');
        return;
      }
      if (e.key === '[') {
        handleReorderStep('back');
        return;
      }

      // Single-key tool switches
      if (!mod && !e.altKey) {
        const keyMap: Record<string, ToolType> = {
          v: 'select',
          a: 'node',
          p: 'pen',
          c: 'curve',
          n: 'pencil',
          r: 'rect',
          o: 'ellipse',
          y: 'polygon',
          l: 'line',
          t: 'text',
          h: 'hand',
        };
        const mapped = keyMap[e.key.toLowerCase()];
        if (mapped) {
          setTool(mapped);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    tool,
    clearConfirmOpen,
    leftPanelOpen,
    rightPanelOpen,
    selectedIds,
    activeNodeIndex,
    handleUndo,
    handleRedo,
    handleDuplicateIds,
    handleDeleteIds,
    handleUpdateElement,
    handleBatchUpdateElements,
    handleReorderStep,
    handleCreateGroup,
    handleMoveElementsToGroup,
    triggerFitToViewport,
  ]);

  const selectedElements = useMemo(
    () => doc.elements.filter((el) => selectedIds.includes(el.id)),
    [doc.elements, selectedIds]
  );

  return (
    <div
      className="relative h-screen w-screen flex flex-col overflow-hidden bg-[#F1F3F6] dark:bg-[#121417] text-neutral-900 dark:text-neutral-100"
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
    >
      <TopBar
        docName={doc.name}
        onRenameDoc={(name) => handleUpdateDoc({ name })}
        tool={tool}
        onSelectTool={setTool}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canClear={doc.elements.length > 0 || (doc.groups?.length ?? 0) > 0}
        onRequestClear={() => setClearConfirmOpen(true)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        collaborators={collab.collaborators}
        localProfile={collab.profile}
        connectionStatus={collab.status}
        onOpenShare={() => setShareOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onImportSvgFile={handleImportSvgFile}
        codeEditorOpen={codeEditorOpen}
        onToggleCodeEditor={() => setCodeEditorOpen((o) => !o)}
      />

      <main className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* Center Full-Bleed Interactive SVG Workspace + Code Editor Dock (viewport stays stationary when panels slide) */}
        <div className="flex-1 min-w-0 w-full h-full flex flex-col overflow-hidden">
          <div ref={stageWrapperRef} className="flex-1 min-h-0 flex overflow-hidden">
            <CanvasStage
              doc={doc}
              tool={tool}
              selectedIds={selectedIds}
              activeNodeIndex={activeNodeIndex}
              showGrid={showGrid}
              snapEnabled={snapEnabled}
              peers={collab.peerCollaborators}
              zoom={zoom}
              pan={pan}
              fitRequestId={fitRequestId}
              clearDraftId={clearDraftId}
              leftPanelOpen={leftPanelOpen}
              rightPanelOpen={rightPanelOpen}
              onZoomChange={setZoom}
              onPanChange={setPan}
              onSelectIds={setSelectedIds}
              onSelectNodeIndex={setActiveNodeIndex}
              onSetTool={setTool}
              onCreateElement={handleCreateElement}
              onUpdateElement={handleUpdateElement}
              onBatchUpdateElements={handleBatchUpdateElements}
              onPushHistorySnapshot={pushHistorySnapshot}
              onCursorMove={collab.sendCursor}
            />
          </div>

          {codeEditorOpen && (
            <div
              className={`transition-[margin] duration-300 ease-out ${
                leftPanelOpen ? 'lg:ml-[260px]' : 'lg:ml-0'
              } ${rightPanelOpen ? 'lg:mr-[268px]' : 'lg:mr-0'}`}
            >
              <SvgCodeEditor
                doc={doc}
                selectedIds={selectedIds}
                onApplyDocumentCode={handleApplyDocumentCode}
                onApplySelectionCode={handleApplySelectionCode}
                onClose={() => setCodeEditorOpen(false)}
              />
            </div>
          )}
        </div>

        {/* Left Layers & Elements Sliding Dock Panel (overlay so viewport never moves) */}
        <div
          className={`absolute inset-y-0 left-0 z-30 w-[260px] transition-transform duration-300 ease-out ${
            leftPanelOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div
            className={`h-full w-full overflow-hidden ${
              leftPanelOpen ? 'shadow-xl lg:shadow-md' : 'pointer-events-none'
            }`}
            aria-hidden={!leftPanelOpen}
          >
            <LayersPanel
              doc={doc}
              selectedIds={selectedIds}
              peers={collab.peerCollaborators}
              onSelectIds={(ids) => {
                setSelectedIds(ids);
                setActiveNodeIndex(null);
              }}
              onUpdateElement={handleUpdateElement}
              onDeleteIds={handleDeleteIds}
              onDuplicateIds={handleDuplicateIds}
              onReorderElements={handleReorderElements}
              onCreateGroup={handleCreateGroup}
              onUpdateGroup={handleUpdateGroup}
              onMoveElementsToGroup={handleMoveElementsToGroup}
              onDuplicateGroup={handleDuplicateGroup}
              onDeleteGroup={handleDeleteGroup}
              onInsertElement={(el) => {
                handleCreateElement(el);
                setSelectedIds([el.id]);
                setTool('select');
                if (window.innerWidth < 1024) setLeftPanelOpen(false);
              }}
              onApplyTemplate={(tplId) => {
                handleApplyTemplate(tplId);
                if (window.innerWidth < 1024) setLeftPanelOpen(false);
              }}
              onImportSvgFile={handleImportSvgFile}
              onRequestClear={() => setClearConfirmOpen(true)}
            />
          </div>

          {/* 90-Degree Rotated Edge Dock Tab attached to Left Panel Border */}
          <button
            type="button"
            onClick={() => setLeftPanelOpen((o) => !o)}
            aria-expanded={leftPanelOpen}
            aria-label={leftPanelOpen ? 'Hide layers panel' : 'Show layers panel'}
            title={
              leftPanelOpen
                ? 'Hide Layers (Ctrl+\\ toggles both)'
                : 'Show Layers (Ctrl+\\ toggles both)'
            }
            className="absolute top-1/2 -translate-y-1/2 left-full -ml-px z-30 flex flex-col items-center justify-center gap-1.5 w-[22px] py-3 rounded-r-md bg-white dark:bg-[#1A1D22] border border-l-0 border-neutral-200 dark:border-[#2A2F38] shadow-sm text-neutral-500 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-[#23272F] hover:text-blue-600 dark:hover:text-blue-400 transition-colors select-none cursor-pointer"
          >
            <ChevronLeft
              className={`w-3 h-3 shrink-0 transition-transform duration-300 ${
                leftPanelOpen ? 'rotate-0' : 'rotate-180'
              }`}
            />
            <span className="text-[10px] font-semibold uppercase tracking-wider leading-none [writing-mode:vertical-rl] rotate-180">
              Layers
            </span>
          </button>
        </div>

        {/* Right Properties Inspector Sliding Dock Panel (overlay so viewport never moves) */}
        <div
          className={`absolute inset-y-0 right-0 z-30 w-[268px] transition-transform duration-300 ease-out ${
            rightPanelOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div
            className={`h-full w-full overflow-hidden ${
              rightPanelOpen ? 'shadow-xl lg:shadow-md' : 'pointer-events-none'
            }`}
            aria-hidden={!rightPanelOpen}
          >
            <InspectorPanel
              doc={doc}
              selectedElements={selectedElements}
              tool={tool}
              showGrid={showGrid}
              snapEnabled={snapEnabled}
              onToggleGrid={() => setShowGrid((g) => !g)}
              onToggleSnap={() => setSnapEnabled((s) => !s)}
              onUpdateDoc={handleUpdateDoc}
              onUpdateElement={handleUpdateElement}
              onBatchUpdateElements={handleBatchUpdateElements}
              onReplaceElement={handleReplaceElement}
              onAlignElements={handleAlignElements}
              onReorderStep={handleReorderStep}
              onSetTool={setTool}
            />
          </div>

          {/* 90-Degree Rotated Edge Dock Tab attached to Right Panel Border */}
          <button
            type="button"
            onClick={() => setRightPanelOpen((o) => !o)}
            aria-expanded={rightPanelOpen}
            aria-label={rightPanelOpen ? 'Hide inspector panel' : 'Show inspector panel'}
            title={
              rightPanelOpen
                ? 'Hide Inspector (Ctrl+\\ toggles both)'
                : 'Show Inspector (Ctrl+\\ toggles both)'
            }
            className="absolute top-1/2 -translate-y-1/2 right-full -mr-px z-30 flex flex-col items-center justify-center gap-1.5 w-[22px] py-3 rounded-l-md bg-white dark:bg-[#1A1D22] border border-r-0 border-neutral-200 dark:border-[#2A2F38] shadow-sm text-neutral-500 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-[#23272F] hover:text-blue-600 dark:hover:text-blue-400 transition-colors select-none cursor-pointer"
          >
            <ChevronRight
              className={`w-3 h-3 shrink-0 transition-transform duration-300 ${
                rightPanelOpen ? 'rotate-0' : 'rotate-180'
              }`}
            />
            <span className="text-[10px] font-semibold uppercase tracking-wider leading-none [writing-mode:vertical-rl]">
              Inspector
            </span>
          </button>
        </div>
      </main>

      {/* Modals */}
      {exportOpen && (
        <ExportModal doc={doc} selectedIds={selectedIds} onClose={() => setExportOpen(false)} />
      )}
      {shareOpen && (
        <ShareModal
          roomId={roomId}
          connectionStatus={collab.status}
          collaborators={collab.collaborators}
          localProfile={collab.profile}
          onUpdateProfile={collab.updateProfile}
          onSwitchRoom={handleSwitchRoom}
          onClose={() => setShareOpen(false)}
        />
      )}

      {/* Clear Viewport, Layers & Groups Confirmation Dialog */}
      {clearConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-950/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-canvas-dialog-title"
          onClick={() => setClearConfirmOpen(false)}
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
                    id="clear-canvas-dialog-title"
                    className="font-display font-semibold text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    Clear viewport, layers &amp; groups?
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                    This will remove {doc.elements.length}{' '}
                    {doc.elements.length === 1 ? 'layer' : 'layers'}
                    {(doc.groups?.length ?? 0) > 0
                      ? ` and ${doc.groups!.length} ${doc.groups!.length === 1 ? 'group' : 'groups'}`
                      : ''}{' '}
                    and reset the viewport. You can undo this anytime with Ctrl/Cmd+Z.
                  </p>
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-neutral-50 dark:bg-[#14171C] border-t border-neutral-200 dark:border-[#2A2F38] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setClearConfirmOpen(false)}
                className="px-3 py-1.5 rounded-md text-xs font-medium text-neutral-700 dark:text-neutral-300 bg-white dark:bg-[#1F232A] border border-neutral-200 dark:border-[#2A2F38] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="px-3 py-1.5 rounded-md text-xs font-medium text-white bg-red-600 hover:bg-red-700 transition-colors"
              >
                Clear Everything
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drag-and-Drop SVG Import Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-6 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-xl border-2 border-dashed border-blue-600 dark:border-blue-400 bg-white/95 dark:bg-[#1A1D22]/95 px-8 py-10 text-center shadow-2xl">
            <div className="mx-auto w-11 h-11 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
              <Upload className="w-5 h-5" />
            </div>
            <p className="font-display font-semibold text-base text-neutral-900 dark:text-neutral-100">
              Drop SVG file to import
            </p>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Release on the canvas to place layers at your cursor
            </p>
          </div>
        </div>
      )}

      {/* Subtle Transient Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
