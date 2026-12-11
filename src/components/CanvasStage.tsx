import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type {
  Collaborator,
  ElementPatch,
  LineElement,
  PathElement,
  PathPoint,
  ToolType,
  Vec2,
  VectorDocument,
  VectorElement,
} from '../types/vector.ts';
import {
  buildSmoothCurvePoints,
  computePathBounds,
  getPathD,
  getPolygonVertices,
  isElementEffectivelyLocked,
  isElementEffectivelyVisible,
  pathPointsToD,
  resizeElementToBox,
  rotatePoint,
  roundNum,
  simplifyAndSmoothFreehand,
  translateElement,
} from '../utils/svgEngine.ts';
import type { CurveAnchorInput } from '../utils/svgEngine.ts';
import { createId } from '../utils/templates.ts';

interface CanvasStageProps {
  doc: VectorDocument;
  tool: ToolType;
  selectedIds: string[];
  activeNodeIndex: number | null;
  showGrid: boolean;
  snapEnabled: boolean;
  peers?: Collaborator[];
  zoom: number;
  pan: Vec2;
  fitRequestId?: number;
  clearDraftId?: number;
  leftPanelOpen?: boolean;
  rightPanelOpen?: boolean;
  onZoomChange: (zoom: number) => void;
  onPanChange: (pan: Vec2) => void;
  onSelectIds: (ids: string[]) => void;
  onSelectNodeIndex: (index: number | null) => void;
  onSetTool: (tool: ToolType) => void;
  onCreateElement: (el: VectorElement) => void;
  onUpdateElement: (id: string, patch: Partial<VectorElement>, commitHistory?: boolean) => void;
  onBatchUpdateElements: (patches: ElementPatch[], commitHistory?: boolean) => void;
  onPushHistorySnapshot: () => void;
  onCursorMove?: (pos: Vec2 | null) => void;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface SnapGuide {
  axis: 'x' | 'y';
  pos: number;
}

interface MarqueeBox {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

type InteractionState =
  | { kind: 'idle' }
  | { kind: 'pan'; startClientX: number; startClientY: number; origPan: Vec2 }
  | {
      kind: 'drag';
      startPt: Vec2;
      initialElements: Map<string, VectorElement>;
      moved: boolean;
      clickedSelectedId?: string;
    }
  | {
      kind: 'resize';
      handle: ResizeHandle;
      startPt: Vec2;
      element: VectorElement;
    }
  | {
      kind: 'resize-multi';
      handle: ResizeHandle;
      startPt: Vec2;
      origBounds: { x: number; y: number; width: number; height: number };
      origElements: VectorElement[];
    }
  | {
      kind: 'rotate';
      element: VectorElement;
      center: Vec2;
      startAngle: number;
      origRotation: number;
    }
  | {
      kind: 'draw-shape';
      shapeType: 'rect' | 'ellipse' | 'polygon' | 'line';
      startPt: Vec2;
      currentPt: Vec2;
    }
  | {
      kind: 'pencil';
      points: Vec2[];
    }
  | {
      kind: 'marquee';
      startPt: Vec2;
      currentPt: Vec2;
      additive: boolean;
      baseSelectedIds: string[];
    }
  | {
      kind: 'drag-node';
      elementId: string;
      pointIndex: number;
      part: 'anchor' | 'in' | 'out';
      origElement: PathElement;
    };

export const CanvasStage: React.FC<CanvasStageProps> = ({
  doc,
  tool,
  selectedIds,
  activeNodeIndex,
  showGrid,
  snapEnabled,
  peers = [],
  zoom,
  pan,
  fitRequestId = 0,
  clearDraftId = 0,
  leftPanelOpen = false,
  rightPanelOpen = false,
  onZoomChange,
  onPanChange,
  onSelectIds,
  onSelectNodeIndex,
  onSetTool,
  onCreateElement,
  onUpdateElement,
  onBatchUpdateElements,
  onPushHistorySnapshot,
  onCursorMove = () => {},
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const interactionRef = useRef<InteractionState>({ kind: 'idle' });
  const [spacePressed, setSpacePressed] = useState(false);

  // Drawing previews & transient visual overlays
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [shapePreview, setShapePreview] = useState<{
    type: 'rect' | 'ellipse' | 'polygon' | 'line';
    x: number;
    y: number;
    width: number;
    height: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [pencilPreview, setPencilPreview] = useState<Vec2[]>([]);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [liveRotationBadge, setLiveRotationBadge] = useState<{ x: number; y: number; deg: number } | null>(null);

  // Pen & Curve tools active draft paths
  const [penDraft, setPenDraft] = useState<PathPoint[]>([]);
  const [penCursor, setPenCursor] = useState<Vec2 | null>(null);
  const penDraggingHandleRef = useRef<boolean>(false);

  const [curveDraft, setCurveDraft] = useState<CurveAnchorInput[]>([]);
  const [curveCursor, setCurveCursor] = useState<Vec2 | null>(null);
  const skipAutoCommitRef = useRef<boolean>(false);

  // Inline text editing state
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const lastElementClickRef = useRef<{ id: string; time: number; x: number; y: number } | null>(null);

  const leftPanelOpenRef = useRef(leftPanelOpen);
  leftPanelOpenRef.current = leftPanelOpen;
  const rightPanelOpenRef = useRef(rightPanelOpen);
  rightPanelOpenRef.current = rightPanelOpen;

  // Fit artboard cleanly inside the visible area between docked side panels (supports arbitrarily large artboards)
  const fitToViewport = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
    const lInset = isDesktop && leftPanelOpenRef.current ? 260 : 0;
    const rInset = isDesktop && rightPanelOpenRef.current ? 268 : 0;
    const visibleW = Math.max(80, rect.width - lInset - rInset);

    const pad = Math.min(56, Math.max(20, Math.min(visibleW, rect.height) * 0.06));
    const availW = Math.max(60, visibleW - pad * 2);
    const availH = Math.max(60, rect.height - pad * 2);
    const targetW = Math.max(100, doc.width);
    const targetH = Math.max(100, doc.height);

    const scaleX = availW / targetW;
    const scaleY = availH / targetH;
    const rawZoom = Math.min(scaleX, scaleY);
    const nextZoom = Math.max(0.05, Math.min(1.5, Math.floor(rawZoom * 1000) / 1000));
    const nextPanX = Math.round(lInset + (visibleW - targetW * nextZoom) / 2);
    const nextPanY = Math.round((rect.height - targetH * nextZoom) / 2);
    onZoomChange(nextZoom);
    onPanChange({ x: nextPanX, y: nextPanY });
  }, [doc.width, doc.height, onZoomChange, onPanChange]);

  // Fit on initial mount and whenever an explicit fit request is triggered (import, template, code apply)
  const lastFitIdRef = useRef(-1);
  useEffect(() => {
    if (fitRequestId !== lastFitIdRef.current) {
      lastFitIdRef.current = fitRequestId;
      const raf = requestAnimationFrame(() => fitToViewport());
      return () => cancelAnimationFrame(raf);
    }
  }, [fitRequestId, fitToViewport]);

  // Discard any in-progress drawing drafts or transient overlays when workspace is explicitly cleared
  const lastClearDraftIdRef = useRef(clearDraftId);
  useEffect(() => {
    if (clearDraftId !== lastClearDraftIdRef.current) {
      lastClearDraftIdRef.current = clearDraftId;
      skipAutoCommitRef.current = true;
      interactionRef.current = { kind: 'idle' };
      penDraggingHandleRef.current = false;
      setPenDraft([]);
      setPenCursor(null);
      setCurveDraft([]);
      setCurveCursor(null);
      setPencilPreview([]);
      setShapePreview(null);
      setMarquee(null);
      setSnapGuides([]);
      setLiveRotationBadge(null);
      setEditingTextId(null);
    }
  }, [clearDraftId]);

  // Enter inline editing on a text element (saves undo snapshot first)
  const startInlineTextEdit = useCallback(
    (elId: string) => {
      onPushHistorySnapshot();
      onSelectIds([elId]);
      onSelectNodeIndex(null);
      onSetTool('select');
      setEditingTextId(elId);
    },
    [onPushHistorySnapshot, onSelectIds, onSelectNodeIndex, onSetTool]
  );

  // Focus inline text input after the click/double-click finishes settling
  useEffect(() => {
    if (!editingTextId) return;
    const raf = requestAnimationFrame(() => {
      if (textInputRef.current) {
        textInputRef.current.focus();
        textInputRef.current.select();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [editingTextId]);

  // Commit pen draft into a real PathElement
  const commitPenDraft = useCallback(
    (closed: boolean, exitToSelect = true) => {
      if (penDraft.length >= 2) {
        const bounds = computePathBounds(penDraft, closed);
        const pathEl: PathElement = {
          id: createId('path'),
          type: 'path',
          name: closed ? 'Closed Path' : 'Bezier Path',
          ...bounds,
          rotation: 0,
          fill: closed ? '#2563EB' : 'none',
          stroke: '#0F172A',
          strokeWidth: closed ? 2 : 3,
          strokeDasharray: '',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: 1,
          blendMode: 'normal',
          visible: true,
          locked: false,
          points: penDraft,
          closed,
        };
        onCreateElement(pathEl);
        onSelectIds([pathEl.id]);
      }
      setPenDraft([]);
      setPenCursor(null);
      penDraggingHandleRef.current = false;
      if (exitToSelect) {
        onSetTool('select');
      }
    },
    [penDraft, onCreateElement, onSelectIds, onSetTool]
  );

  // Discard pen draft without committing and return to Select tool
  const cancelPenDraft = useCallback(
    (exitToSelect = true) => {
      skipAutoCommitRef.current = true;
      setPenDraft([]);
      setPenCursor(null);
      penDraggingHandleRef.current = false;
      if (exitToSelect) {
        onSetTool('select');
      }
    },
    [onSetTool]
  );

  // Commit curve draft into a smooth cubic Bezier PathElement
  const commitCurveDraft = useCallback(
    (closed: boolean, exitToSelect = true) => {
      if (curveDraft.length >= 2) {
        const smoothPoints = buildSmoothCurvePoints(curveDraft, closed);
        const bounds = computePathBounds(smoothPoints, closed);
        const pathEl: PathElement = {
          id: createId('path'),
          type: 'path',
          name: closed ? 'Closed Curve' : 'Curve',
          ...bounds,
          rotation: 0,
          fill: closed ? '#2563EB' : 'none',
          stroke: '#0F172A',
          strokeWidth: closed ? 2 : 3,
          strokeDasharray: '',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: 1,
          blendMode: 'normal',
          visible: true,
          locked: false,
          points: smoothPoints,
          closed,
        };
        onCreateElement(pathEl);
        onSelectIds([pathEl.id]);
      }
      setCurveDraft([]);
      setCurveCursor(null);
      if (exitToSelect) {
        onSetTool('select');
      }
    },
    [curveDraft, onCreateElement, onSelectIds, onSetTool]
  );

  // Discard curve draft without committing and return to Select tool
  const cancelCurveDraft = useCallback(
    (exitToSelect = true) => {
      skipAutoCommitRef.current = true;
      setCurveDraft([]);
      setCurveCursor(null);
      if (exitToSelect) {
        onSetTool('select');
      }
    },
    [onSetTool]
  );

  // Keyboard listener for Spacebar pan & Pen/Curve Enter/Escape/Backspace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (isInput) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
      }

      if (tool === 'pen') {
        if (e.key === 'Enter' && penDraft.length >= 2) {
          e.preventDefault();
          e.stopPropagation();
          commitPenDraft(false, true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelPenDraft(true);
        } else if ((e.key === 'Backspace' || e.key === 'Delete') && penDraft.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          setPenDraft((prev) => prev.slice(0, -1));
        }
      } else if (tool === 'curve') {
        if (e.key === 'Enter' && curveDraft.length >= 2) {
          e.preventDefault();
          e.stopPropagation();
          commitCurveDraft(false, true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelCurveDraft(true);
        } else if ((e.key === 'Backspace' || e.key === 'Delete') && curveDraft.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          setCurveDraft((prev) => prev.slice(0, -1));
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [tool, penDraft, curveDraft, commitPenDraft, cancelPenDraft, commitCurveDraft, cancelCurveDraft]);

  // Clear or auto-commit pen/curve draft when switching tools via toolbar/shortcut (never on explicit cancel)
  useEffect(() => {
    if (skipAutoCommitRef.current) {
      skipAutoCommitRef.current = false;
      return;
    }
    if (tool !== 'pen' && penDraft.length > 0) {
      commitPenDraft(false, false);
    }
    if (tool !== 'curve' && curveDraft.length > 0) {
      commitCurveDraft(false, false);
    }
  }, [tool, penDraft.length, curveDraft.length, commitPenDraft, commitCurveDraft]);

  // Convert client pointer position to artboard coordinates
  const clientToArtboard = useCallback(
    (clientX: number, clientY: number): Vec2 => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom]
  );

  // Wheel zoom & pan
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const cursorY = e.clientY - rect.top;
        const factor = Math.exp(-e.deltaY * 0.0025);
        const nextZoom = Math.max(0.05, Math.min(6, Math.round(zoom * factor * 1000) / 1000));
        const ratio = nextZoom / zoom;
        onZoomChange(nextZoom);
        onPanChange({
          x: cursorX - (cursorX - pan.x) * ratio,
          y: cursorY - (cursorY - pan.y) * ratio,
        });
      } else {
        onPanChange({
          x: pan.x - e.deltaX,
          y: pan.y - e.deltaY,
        });
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [zoom, pan, onZoomChange, onPanChange]);

  const selectedElements = useMemo(
    () => doc.elements.filter((el) => selectedIds.includes(el.id)),
    [doc.elements, selectedIds]
  );

  const singleSelected = selectedElements.length === 1 ? selectedElements[0] : null;
  const activePathForNodes =
    tool === 'node' && singleSelected && singleSelected.type === 'path' && singleSelected.points.length > 0
      ? singleSelected
      : null;

  // Compute smart snap offset while dragging
  const computeSnap = useCallback(
    (box: { x: number; y: number; width: number; height: number }, excludeIds: Set<string>) => {
      if (!snapEnabled) return { dx: 0, dy: 0, guides: [] as SnapGuide[] };

      const threshold = 6 / zoom;
      const xTargets: number[] = [0, doc.width / 2, doc.width];
      const yTargets: number[] = [0, doc.height / 2, doc.height];

      for (const el of doc.elements) {
        if (!isElementEffectivelyVisible(el, doc.groups) || excludeIds.has(el.id)) continue;
        xTargets.push(el.x, el.x + el.width / 2, el.x + el.width);
        yTargets.push(el.y, el.y + el.height / 2, el.y + el.height);
      }

      const candX = [box.x, box.x + box.width / 2, box.x + box.width];
      const candY = [box.y, box.y + box.height / 2, box.y + box.height];

      let bestDx = 0;
      let bestDistX = threshold;
      let snappedX: number | null = null;

      for (const cx of candX) {
        for (const tx of xTargets) {
          const dist = Math.abs(tx - cx);
          if (dist < bestDistX) {
            bestDistX = dist;
            bestDx = tx - cx;
            snappedX = tx;
          }
        }
      }

      let bestDy = 0;
      let bestDistY = threshold;
      let snappedY: number | null = null;

      for (const cy of candY) {
        for (const ty of yTargets) {
          const dist = Math.abs(ty - cy);
          if (dist < bestDistY) {
            bestDistY = dist;
            bestDy = ty - cy;
            snappedY = ty;
          }
        }
      }

      const guides: SnapGuide[] = [];
      if (snappedX !== null) guides.push({ axis: 'x', pos: snappedX });
      if (snappedY !== null) guides.push({ axis: 'y', pos: snappedY });

      return { dx: bestDx, dy: bestDy, guides };
    },
    [doc.elements, doc.width, doc.height, snapEnabled, zoom]
  );

  // Pointer down on stage background
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Never capture or draw when clicking floating canvas HUD controls (Cancel/Finish/Done/Zoom)
    if ((e.target as HTMLElement | null)?.closest('[data-canvas-hud="true"]')) {
      return;
    }

    if (editingTextId) {
      setEditingTextId(null);
    }

    // Middle click or Hand tool or Spacebar -> pan
    if (e.button === 1 || tool === 'hand' || spacePressed) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPan: { ...pan },
      };
      return;
    }

    if (e.button !== 0) return;

    const pt = clientToArtboard(e.clientX, e.clientY);

    // Pen Tool: click to place node, drag to pull Bezier handle, double-click to finish
    if (tool === 'pen') {
      e.preventDefault();
      // Double-click finishes open path cleanly without stacking duplicate points
      if (e.detail >= 2 && penDraft.length >= 2) {
        commitPenDraft(false, true);
        return;
      }
      // Check if closing onto first point
      if (penDraft.length >= 3) {
        const first = penDraft[0];
        const dist = Math.hypot(pt.x - first.x, pt.y - first.y);
        if (dist <= 10 / zoom) {
          commitPenDraft(true, true);
          return;
        }
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      const newPt: PathPoint = {
        id: createId('pt'),
        x: roundNum(pt.x),
        y: roundNum(pt.y),
        inHandle: null,
        outHandle: null,
        smooth: false,
      };
      setPenDraft((prev) => [...prev, newPt]);
      setPenCursor(pt);
      penDraggingHandleRef.current = true;
      return;
    }

    // Curve Tool: click points to auto-fit smooth cubic Bezier curves (Alt+Click for sharp corner, double-click to finish)
    if (tool === 'curve') {
      e.preventDefault();
      // Double-click finishes open curve cleanly without adding a duplicate endpoint
      if (e.detail >= 2 && curveDraft.length >= 2) {
        commitCurveDraft(false, true);
        return;
      }
      // Click first anchor to close into a smooth closed curve
      if (curveDraft.length >= 3) {
        const first = curveDraft[0];
        if (Math.hypot(pt.x - first.x, pt.y - first.y) <= 10 / zoom) {
          commitCurveDraft(true, true);
          return;
        }
      }
      // Avoid duplicate coincident points on rapid clicks
      const last = curveDraft[curveDraft.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) <= 2 / zoom) {
        return;
      }
      const nextAnchor: CurveAnchorInput = {
        id: createId('pt'),
        x: roundNum(pt.x),
        y: roundNum(pt.y),
        sharp: e.altKey,
      };
      setCurveDraft((prev) => [...prev, nextAnchor]);
      setCurveCursor(pt);
      return;
    }

    // Pencil Tool: start freehand stroke
    if (tool === 'pencil') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = { kind: 'pencil', points: [pt] };
      setPencilPreview([pt]);
      return;
    }

    // Text Tool: create text immediately and open inline editor
    if (tool === 'text') {
      e.preventDefault();
      const textEl: VectorElement = {
        id: createId('text'),
        type: 'text',
        name: 'Text Layer',
        x: roundNum(pt.x),
        y: roundNum(pt.y - 14),
        width: 220,
        height: 40,
        rotation: 0,
        text: 'Heading',
        fontSize: 28,
        fontFamily: 'Plus Jakarta Sans',
        fontWeight: 600,
        textAlign: 'left',
        letterSpacing: 0,
        fill: '#0F172A',
        stroke: 'none',
        strokeWidth: 0,
        strokeDasharray: '',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        opacity: 1,
        blendMode: 'normal',
        visible: true,
        locked: false,
      };
      onCreateElement(textEl);
      onSelectIds([textEl.id]);
      onSetTool('select');
      setEditingTextId(textEl.id);
      return;
    }

    // Shape drawing tools
    if (tool === 'rect' || tool === 'ellipse' || tool === 'polygon' || tool === 'line') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: 'draw-shape',
        shapeType: tool,
        startPt: pt,
        currentPt: pt,
      };
      setShapePreview({
        type: tool,
        x: pt.x,
        y: pt.y,
        width: 1,
        height: 1,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      });
      return;
    }

    // Select or Node tool clicked on empty stage -> clear selection & start marquee
    if (tool === 'select' || tool === 'node') {
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      const baseSelectedIds = additive ? [...selectedIds] : [];
      if (!additive) {
        onSelectIds([]);
        onSelectNodeIndex(null);
      }
      if (tool === 'select') {
        e.currentTarget.setPointerCapture(e.pointerId);
        interactionRef.current = {
          kind: 'marquee',
          startPt: pt,
          currentPt: pt,
          additive,
          baseSelectedIds,
        };
        setMarquee({ startX: pt.x, startY: pt.y, endX: pt.x, endY: pt.y });
      }
    }
  };

  // Pointer down on an individual SVG element
  const handleElementPointerDown = (e: React.PointerEvent, el: VectorElement) => {
    if (tool === 'hand' || spacePressed || e.button === 1) return;

    // Clicking an existing unlocked text element with the Text tool edits it in place
    if (tool === 'text') {
      if (el.type === 'text' && !isElementEffectivelyLocked(el, doc.groups)) {
        e.preventDefault();
        e.stopPropagation();
        startInlineTextEdit(el.id);
      }
      return;
    }

    if (
      tool === 'pen' ||
      tool === 'curve' ||
      tool === 'pencil' ||
      tool === 'rect' ||
      tool === 'ellipse' ||
      tool === 'polygon' ||
      tool === 'line'
    ) {
      return; // Let stage handle drawing over shapes
    }
    e.stopPropagation();

    if (isElementEffectivelyLocked(el, doc.groups)) return;

    const pt = clientToArtboard(e.clientX, e.clientY);
    const isToggle = e.shiftKey || e.metaKey || e.ctrlKey;
    const wasSelected = selectedIds.includes(el.id);

    // Detect double-click BEFORE setPointerCapture (pointer capture suppresses native dblclick on SVG elements)
    const now = performance.now();
    const prevClick = lastElementClickRef.current;
    const isDoubleClick =
      !isToggle &&
      e.button === 0 &&
      (e.detail >= 2 ||
        (prevClick !== null &&
          prevClick.id === el.id &&
          now - prevClick.time < 420 &&
          Math.hypot(e.clientX - prevClick.x, e.clientY - prevClick.y) < 8));

    if (isDoubleClick) {
      lastElementClickRef.current = null;
      if (el.type === 'text') {
        e.preventDefault();
        startInlineTextEdit(el.id);
        return;
      }
      if (el.type === 'path' && el.points.length > 0) {
        e.preventDefault();
        onSelectIds([el.id]);
        onSelectNodeIndex(null);
        onSetTool('node');
        return;
      }
    } else if (!isToggle && e.button === 0) {
      lastElementClickRef.current = { id: el.id, time: now, x: e.clientX, y: e.clientY };
    }

    let nextSelectedIds: string[];
    if (isToggle) {
      nextSelectedIds = wasSelected
        ? selectedIds.filter((id) => id !== el.id)
        : [...selectedIds, el.id];
    } else if (wasSelected) {
      nextSelectedIds = selectedIds;
    } else {
      nextSelectedIds = [el.id];
    }

    onSelectIds(nextSelectedIds);
    onSelectNodeIndex(null);

    if (tool === 'node') {
      return;
    }

    // If user toggled this layer OFF, don't start dragging
    if (isToggle && wasSelected) {
      return;
    }

    // Begin dragging selected elements
    containerRef.current?.setPointerCapture(e.pointerId);
    const initialMap = new Map<string, VectorElement>();
    for (const item of doc.elements) {
      if (nextSelectedIds.includes(item.id) && !isElementEffectivelyLocked(item, doc.groups)) {
        initialMap.set(item.id, structuredClone(item));
      }
    }
    interactionRef.current = {
      kind: 'drag',
      startPt: pt,
      initialElements: initialMap,
      moved: false,
      clickedSelectedId: !isToggle && wasSelected && selectedIds.length > 1 ? el.id : undefined,
    };
  };

  // Start dragging the whole multi-selection bounding box (or drill into text on double-click / toggle on modifier)
  const handleMultiBoxPointerDown = (e: React.PointerEvent) => {
    if (tool !== 'select' || spacePressed || e.button !== 0) return;
    e.stopPropagation();

    const pt = clientToArtboard(e.clientX, e.clientY);
    const isToggle = e.shiftKey || e.metaKey || e.ctrlKey;

    const findHitAtPoint = () =>
      [...doc.elements]
        .reverse()
        .find(
          (el) =>
            isElementEffectivelyVisible(el, doc.groups) &&
            !isElementEffectivelyLocked(el, doc.groups) &&
            pt.x >= el.x &&
            pt.x <= el.x + el.width &&
            pt.y >= el.y &&
            pt.y <= el.y + el.height
        );

    if (isToggle) {
      const hit = findHitAtPoint();
      if (hit) {
        const next = selectedIds.includes(hit.id)
          ? selectedIds.filter((id) => id !== hit.id)
          : [...selectedIds, hit.id];
        onSelectIds(next);
      }
      return;
    }

    // Double-clicking a text layer inside a multi-selection drills directly into inline text editing
    const now = performance.now();
    const prevClick = lastElementClickRef.current;
    const isDoubleClick =
      e.detail >= 2 ||
      (prevClick !== null &&
        prevClick.id === '__multi__' &&
        now - prevClick.time < 420 &&
        Math.hypot(e.clientX - prevClick.x, e.clientY - prevClick.y) < 8);
    if (isDoubleClick) {
      const hit = findHitAtPoint();
      if (hit && hit.type === 'text') {
        lastElementClickRef.current = null;
        e.preventDefault();
        startInlineTextEdit(hit.id);
        return;
      }
    }
    lastElementClickRef.current = { id: '__multi__', time: now, x: e.clientX, y: e.clientY };

    containerRef.current?.setPointerCapture(e.pointerId);
    const initialMap = new Map<string, VectorElement>();
    for (const item of doc.elements) {
      if (selectedIds.includes(item.id) && !isElementEffectivelyLocked(item, doc.groups)) {
        initialMap.set(item.id, structuredClone(item));
      }
    }
    interactionRef.current = {
      kind: 'drag',
      startPt: pt,
      initialElements: initialMap,
      moved: false,
    };
  };

  // Start resize handle interaction (single element)
  const handleResizePointerDown = (e: React.PointerEvent, handle: ResizeHandle, el: VectorElement) => {
    e.stopPropagation();
    if (isElementEffectivelyLocked(el, doc.groups)) return;
    onPushHistorySnapshot();
    containerRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: 'resize',
      handle,
      startPt: clientToArtboard(e.clientX, e.clientY),
      element: structuredClone(el),
    };
  };

  // Start resize handle interaction (multi-selection group)
  const handleMultiResizePointerDown = (
    e: React.PointerEvent,
    handle: ResizeHandle,
    bounds: { x: number; y: number; width: number; height: number }
  ) => {
    e.stopPropagation();
    const movable = selectedElements.filter((el) => !isElementEffectivelyLocked(el, doc.groups));
    if (movable.length === 0) return;
    onPushHistorySnapshot();
    containerRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: 'resize-multi',
      handle,
      startPt: clientToArtboard(e.clientX, e.clientY),
      origBounds: { ...bounds },
      origElements: movable.map((el) => structuredClone(el)),
    };
  };

  // Start rotation knob interaction
  const handleRotatePointerDown = (e: React.PointerEvent, el: VectorElement) => {
    e.stopPropagation();
    if (isElementEffectivelyLocked(el, doc.groups)) return;
    onPushHistorySnapshot();
    containerRef.current?.setPointerCapture(e.pointerId);
    const pt = clientToArtboard(e.clientX, e.clientY);
    const center = { x: el.x + el.width / 2, y: el.y + el.height / 2 };
    const startAngle = Math.atan2(pt.y - center.y, pt.x - center.x);
    interactionRef.current = {
      kind: 'rotate',
      element: structuredClone(el),
      center,
      startAngle,
      origRotation: el.rotation,
    };
  };

  // Start Bezier anchor or control handle drag
  const handleNodePointerDown = (
    e: React.PointerEvent,
    el: PathElement,
    pointIndex: number,
    part: 'anchor' | 'in' | 'out'
  ) => {
    e.stopPropagation();
    if (isElementEffectivelyLocked(el, doc.groups)) return;
    onPushHistorySnapshot();
    onSelectNodeIndex(pointIndex);
    containerRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: 'drag-node',
      elementId: el.id,
      pointIndex,
      part,
      origElement: structuredClone(el),
    };
  };

  // Double-click anchor node to toggle sharp <-> smooth Bezier handles
  const handleNodeDoubleClick = (e: React.MouseEvent, el: PathElement, pointIndex: number) => {
    e.stopPropagation();
    onPushHistorySnapshot();
    const pts = structuredClone(el.points);
    const pt = pts[pointIndex];
    if (!pt) return;

    if (pt.inHandle || pt.outHandle) {
      pt.inHandle = null;
      pt.outHandle = null;
      pt.smooth = false;
    } else {
      const prev = pts[pointIndex - 1] ?? (el.closed ? pts[pts.length - 1] : null);
      const next = pts[pointIndex + 1] ?? (el.closed ? pts[0] : null);
      if (prev && next) {
        const vx = (next.x - prev.x) * 0.22;
        const vy = (next.y - prev.y) * 0.22;
        pt.inHandle = { x: roundNum(pt.x - vx), y: roundNum(pt.y - vy) };
        pt.outHandle = { x: roundNum(pt.x + vx), y: roundNum(pt.y + vy) };
      } else {
        pt.inHandle = { x: roundNum(pt.x - 32), y: pt.y };
        pt.outHandle = { x: roundNum(pt.x + 32), y: pt.y };
      }
      pt.smooth = true;
    }

    const bounds = computePathBounds(pts);
    onUpdateElement(el.id, { points: pts, ...bounds }, false);
  };

  // Insert a midpoint node between index i and nextIndex
  const handleInsertMidpoint = (e: React.MouseEvent, el: PathElement, index: number) => {
    e.stopPropagation();
    onPushHistorySnapshot();
    const pts = structuredClone(el.points);
    const a = pts[index];
    const nextIdx = (index + 1) % pts.length;
    const b = pts[nextIdx];
    if (!a || !b) return;

    // Evaluate midpoint at t=0.5 along cubic Bezier (or straight line)
    const p0 = { x: a.x, y: a.y };
    const p1 = a.outHandle ?? p0;
    const p2 = b.inHandle ?? { x: b.x, y: b.y };
    const p3 = { x: b.x, y: b.y };

    const midX = roundNum(0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x);
    const midY = roundNum(0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y);

    const hasHandles = Boolean(a.outHandle || b.inHandle);
    const newPt: PathPoint = {
      id: createId('pt'),
      x: midX,
      y: midY,
      inHandle: hasHandles ? { x: roundNum((midX + a.x) / 2), y: roundNum((midY + a.y) / 2) } : null,
      outHandle: hasHandles ? { x: roundNum((midX + b.x) / 2), y: roundNum((midY + b.y) / 2) } : null,
      smooth: hasHandles,
    };

    pts.splice(index + 1, 0, newPt);
    const bounds = computePathBounds(pts);
    onUpdateElement(el.id, { points: pts, ...bounds }, false);
    onSelectNodeIndex(index + 1);
  };

  // Global pointer move on canvas container
  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = clientToArtboard(e.clientX, e.clientY);
    onCursorMove({ x: roundNum(pt.x, 1), y: roundNum(pt.y, 1) });

    if (tool === 'pen') {
      setPenCursor(pt);
      if (penDraggingHandleRef.current && penDraft.length > 0) {
        setPenDraft((prev) => {
          const next = [...prev];
          const last = { ...next[next.length - 1] };
          const dx = pt.x - last.x;
          const dy = pt.y - last.y;
          if (Math.hypot(dx, dy) > 4 / zoom) {
            last.outHandle = { x: roundNum(pt.x), y: roundNum(pt.y) };
            last.inHandle = { x: roundNum(last.x - dx), y: roundNum(last.y - dy) };
            last.smooth = true;
            next[next.length - 1] = last;
          }
          return next;
        });
      }
      return;
    }

    if (tool === 'curve') {
      setCurveCursor(pt);
      return;
    }

    const inter = interactionRef.current;
    if (inter.kind === 'idle') return;

    if (inter.kind === 'pan') {
      onPanChange({
        x: inter.origPan.x + (e.clientX - inter.startClientX),
        y: inter.origPan.y + (e.clientY - inter.startClientY),
      });
      return;
    }

    if (inter.kind === 'drag') {
      let dx = pt.x - inter.startPt.x;
      let dy = pt.y - inter.startPt.y;
      if (!inter.moved && Math.hypot(dx, dy) > 2 / zoom) {
        inter.moved = true;
        onPushHistorySnapshot();
      }
      if (!inter.moved) return;

      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }

      // Compute combined bounding box of dragged items for smart snapping
      const items = Array.from(inter.initialElements.values());
      const minX = Math.min(...items.map((el) => el.x)) + dx;
      const minY = Math.min(...items.map((el) => el.y)) + dy;
      const maxX = Math.max(...items.map((el) => el.x + el.width)) + dx;
      const maxY = Math.max(...items.map((el) => el.y + el.height)) + dy;

      const excludeIds = new Set(inter.initialElements.keys());
      const snap = computeSnap({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, excludeIds);
      dx += snap.dx;
      dy += snap.dy;
      setSnapGuides(snap.guides);

      const patches: ElementPatch[] = items.map((orig) => ({
        id: orig.id,
        patch: translateElement(orig, dx, dy),
      }));
      onBatchUpdateElements(patches, false);
      return;
    }

    if (inter.kind === 'resize') {
      const orig = inter.element;
      const dx = pt.x - inter.startPt.x;
      const dy = pt.y - inter.startPt.y;

      let nx = orig.x;
      let ny = orig.y;
      let nw = orig.width;
      let nh = orig.height;

      const h = inter.handle;
      if (h.includes('e')) nw = Math.max(8, orig.width + dx);
      if (h.includes('s')) nh = Math.max(8, orig.height + dy);
      if (h.includes('w')) {
        const clamped = Math.min(dx, orig.width - 8);
        nx = orig.x + clamped;
        nw = orig.width - clamped;
      }
      if (h.includes('n')) {
        const clamped = Math.min(dy, orig.height - 8);
        ny = orig.y + clamped;
        nh = orig.height - clamped;
      }

      if (e.shiftKey && orig.width > 0 && orig.height > 0) {
        const ratio = orig.width / orig.height;
        if (h === 'n' || h === 's') {
          nw = nh * ratio;
        } else {
          nh = nw / ratio;
        }
      }

      const patch = resizeElementToBox(orig, { x: nx, y: ny, width: nw, height: nh });
      onUpdateElement(orig.id, patch, false);
      return;
    }

    if (inter.kind === 'resize-multi') {
      const ob = inter.origBounds;
      const dx = pt.x - inter.startPt.x;
      const dy = pt.y - inter.startPt.y;

      let nx = ob.x;
      let ny = ob.y;
      let nw = ob.width;
      let nh = ob.height;

      const h = inter.handle;
      if (h.includes('e')) nw = Math.max(12, ob.width + dx);
      if (h.includes('s')) nh = Math.max(12, ob.height + dy);
      if (h.includes('w')) {
        const clamped = Math.min(dx, ob.width - 12);
        nx = ob.x + clamped;
        nw = ob.width - clamped;
      }
      if (h.includes('n')) {
        const clamped = Math.min(dy, ob.height - 12);
        ny = ob.y + clamped;
        nh = ob.height - clamped;
      }

      if (e.shiftKey && ob.width > 0 && ob.height > 0) {
        const ratio = ob.width / ob.height;
        if (h === 'n' || h === 's') nw = nh * ratio;
        else nh = nw / ratio;
      }

      const scaleX = nw / Math.max(1, ob.width);
      const scaleY = nh / Math.max(1, ob.height);

      const patches: ElementPatch[] = inter.origElements.map((orig) => {
        const elX = nx + (orig.x - ob.x) * scaleX;
        const elY = ny + (orig.y - ob.y) * scaleY;
        const elW = Math.max(4, orig.width * scaleX);
        const elH = Math.max(4, orig.height * scaleY);
        return {
          id: orig.id,
          patch: resizeElementToBox(orig, { x: elX, y: elY, width: elW, height: elH }),
        };
      });
      onBatchUpdateElements(patches, false);
      return;
    }

    if (inter.kind === 'rotate') {
      const angle = Math.atan2(pt.y - inter.center.y, pt.x - inter.center.x);
      let deg = inter.origRotation + ((angle - inter.startAngle) * 180) / Math.PI;
      if (e.shiftKey) {
        deg = Math.round(deg / 15) * 15;
      } else {
        deg = Math.round(deg);
      }
      // Normalize to [-180, 180]
      deg = ((deg + 180) % 360 + 360) % 360 - 180;
      setLiveRotationBadge({ x: pt.x + 14 / zoom, y: pt.y - 14 / zoom, deg });
      onUpdateElement(inter.element.id, { rotation: deg }, false);
      return;
    }

    if (inter.kind === 'draw-shape') {
      let cx = pt.x;
      let cy = pt.y;
      if (e.shiftKey) {
        const dx = cx - inter.startPt.x;
        const dy = cy - inter.startPt.y;
        const size = Math.max(Math.abs(dx), Math.abs(dy));
        cx = inter.startPt.x + Math.sign(dx || 1) * size;
        cy = inter.startPt.y + Math.sign(dy || 1) * size;
      }
      inter.currentPt = { x: cx, y: cy };
      setShapePreview({
        type: inter.shapeType,
        x: Math.min(inter.startPt.x, cx),
        y: Math.min(inter.startPt.y, cy),
        width: Math.max(2, Math.abs(cx - inter.startPt.x)),
        height: Math.max(2, Math.abs(cy - inter.startPt.y)),
        x1: inter.startPt.x,
        y1: inter.startPt.y,
        x2: cx,
        y2: cy,
      });
      return;
    }

    if (inter.kind === 'pencil') {
      const last = inter.points[inter.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3 / zoom) {
        inter.points.push(pt);
        setPencilPreview([...inter.points]);
      }
      return;
    }

    if (inter.kind === 'marquee') {
      inter.currentPt = pt;
      setMarquee({
        startX: inter.startPt.x,
        startY: inter.startPt.y,
        endX: pt.x,
        endY: pt.y,
      });
      return;
    }

    if (inter.kind === 'drag-node') {
      const orig = inter.origElement;
      const center = { x: orig.x + orig.width / 2, y: orig.y + orig.height / 2 };
      const localPt =
        Math.abs(orig.rotation) > 0.01 ? rotatePoint(pt, center, -orig.rotation) : pt;

      const pts = structuredClone(orig.points);
      const target = pts[inter.pointIndex];
      if (!target) return;

      if (inter.part === 'anchor') {
        const dx = localPt.x - target.x;
        const dy = localPt.y - target.y;
        target.x = roundNum(localPt.x);
        target.y = roundNum(localPt.y);
        if (target.inHandle) {
          target.inHandle = { x: roundNum(target.inHandle.x + dx), y: roundNum(target.inHandle.y + dy) };
        }
        if (target.outHandle) {
          target.outHandle = { x: roundNum(target.outHandle.x + dx), y: roundNum(target.outHandle.y + dy) };
        }
      } else if (inter.part === 'in') {
        target.inHandle = { x: roundNum(localPt.x), y: roundNum(localPt.y) };
        if (target.smooth && !e.altKey) {
          target.outHandle = {
            x: roundNum(target.x * 2 - localPt.x),
            y: roundNum(target.y * 2 - localPt.y),
          };
        }
      } else if (inter.part === 'out') {
        target.outHandle = { x: roundNum(localPt.x), y: roundNum(localPt.y) };
        if (target.smooth && !e.altKey) {
          target.inHandle = {
            x: roundNum(target.x * 2 - localPt.x),
            y: roundNum(target.y * 2 - localPt.y),
          };
        }
      }

      const bounds = computePathBounds(pts);
      onUpdateElement(orig.id, { points: pts, ...bounds }, false);
    }
  };

  // Global pointer up
  const handleStagePointerUp = () => {
    if (tool === 'pen') {
      penDraggingHandleRef.current = false;
      return;
    }
    if (tool === 'curve') {
      return;
    }

    const inter = interactionRef.current;
    interactionRef.current = { kind: 'idle' };
    setSnapGuides([]);
    setLiveRotationBadge(null);

    if (inter.kind === 'draw-shape') {
      const start = inter.startPt;
      const end = inter.currentPt;
      const dist = Math.hypot(end.x - start.x, end.y - start.y);
      const isClick = dist < 6 / zoom;

      const x = isClick ? roundNum(start.x - 60) : roundNum(Math.min(start.x, end.x));
      const y = isClick ? roundNum(start.y - 45) : roundNum(Math.min(start.y, end.y));
      const width = isClick ? 120 : Math.max(12, roundNum(Math.abs(end.x - start.x)));
      const height = isClick ? (inter.shapeType === 'rect' ? 90 : 120) : Math.max(12, roundNum(Math.abs(end.y - start.y)));

      let created: VectorElement;
      if (inter.shapeType === 'rect') {
        created = {
          id: createId('rect'),
          type: 'rect',
          name: 'Rectangle',
          x,
          y,
          width,
          height,
          rx: 12,
          rotation: 0,
          fill: '#2563EB',
          stroke: 'none',
          strokeWidth: 0,
          strokeDasharray: '',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: 1,
          blendMode: 'normal',
          visible: true,
          locked: false,
        };
      } else if (inter.shapeType === 'ellipse') {
        created = {
          id: createId('ellipse'),
          type: 'ellipse',
          name: 'Ellipse',
          x,
          y,
          width,
          height,
          rotation: 0,
          fill: '#0EA5E9',
          stroke: 'none',
          strokeWidth: 0,
          strokeDasharray: '',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: 1,
          blendMode: 'normal',
          visible: true,
          locked: false,
        };
      } else if (inter.shapeType === 'polygon') {
        created = {
          id: createId('poly'),
          type: 'polygon',
          name: 'Polygon',
          x,
          y,
          width,
          height,
          sides: 6,
          isStar: false,
          innerRadiusRatio: 0.5,
          rotation: 0,
          fill: '#6366F1',
          stroke: 'none',
          strokeWidth: 0,
          strokeDasharray: '',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: 1,
          blendMode: 'normal',
          visible: true,
          locked: false,
        };
      } else {
        const x1 = isClick ? roundNum(start.x - 60) : roundNum(start.x);
        const y1 = isClick ? roundNum(start.y) : roundNum(start.y);
        const x2 = isClick ? roundNum(start.x + 60) : roundNum(end.x);
        const y2 = isClick ? roundNum(start.y) : roundNum(end.y);
        created = {
          id: createId('line'),
          type: 'line',
          name: 'Line',
          x1,
          y1,
          x2,
          y2,
          x: Math.min(x1, x2),
          y: Math.min(y1, y2),
          width: Math.max(2, Math.abs(x2 - x1)),
          height: Math.max(2, Math.abs(y2 - y1)),
          rotation: 0,
          fill: 'none',
          stroke: '#0F172A',
          strokeWidth: 3,
          strokeDasharray: '',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: 1,
          blendMode: 'normal',
          visible: true,
          locked: false,
        } as LineElement;
      }

      setShapePreview(null);
      onCreateElement(created);
      onSelectIds([created.id]);
      onSetTool('select');
      return;
    }

    if (inter.kind === 'pencil') {
      const rawPts = inter.points;
      setPencilPreview([]);
      if (rawPts.length >= 2) {
        const smoothed = simplifyAndSmoothFreehand(rawPts, Math.max(2.5, 4 / zoom));
        if (smoothed.length >= 2) {
          const bounds = computePathBounds(smoothed);
          const created: PathElement = {
            id: createId('path'),
            type: 'path',
            name: 'Freehand Path',
            ...bounds,
            rotation: 0,
            fill: 'none',
            stroke: '#0F172A',
            strokeWidth: 3.5,
            strokeDasharray: '',
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            opacity: 1,
            blendMode: 'normal',
            visible: true,
            locked: false,
            points: smoothed,
            closed: false,
          };
          onCreateElement(created);
          onSelectIds([created.id]);
        }
      }
      return;
    }

    if (inter.kind === 'drag') {
      if (!inter.moved && inter.clickedSelectedId) {
        onSelectIds([inter.clickedSelectedId]);
      }
      return;
    }

    if (inter.kind === 'marquee') {
      const minX = Math.min(inter.startPt.x, inter.currentPt.x);
      const maxX = Math.max(inter.startPt.x, inter.currentPt.x);
      const minY = Math.min(inter.startPt.y, inter.currentPt.y);
      const maxY = Math.max(inter.startPt.y, inter.currentPt.y);
      setMarquee(null);

      if (maxX - minX > 4 / zoom || maxY - minY > 4 / zoom) {
        const hitIds = doc.elements
          .filter(
            (el) =>
              isElementEffectivelyVisible(el, doc.groups) &&
              !isElementEffectivelyLocked(el, doc.groups) &&
              el.x + el.width >= minX &&
              el.x <= maxX &&
              el.y + el.height >= minY &&
              el.y <= maxY
          )
          .map((el) => el.id);
        if (inter.additive) {
          const merged = Array.from(new Set([...inter.baseSelectedIds, ...hitIds]));
          onSelectIds(merged);
        } else {
          onSelectIds(hitIds);
        }
      }
    }
  };

  // Render an individual SVG vector element
  const renderElement = (el: VectorElement) => {
    if (!isElementEffectivelyVisible(el, doc.groups)) return null;
    const isLocked = isElementEffectivelyLocked(el, doc.groups);
    const cx = el.x + el.width / 2;
    const cy = el.y + el.height / 2;
    const transform = Math.abs(el.rotation) > 0.01 ? `rotate(${el.rotation} ${cx} ${cy})` : undefined;
    const commonProps = {
      fill: el.fill,
      stroke: el.stroke,
      strokeWidth: el.stroke !== 'none' ? el.strokeWidth : 0,
      strokeDasharray: el.strokeDasharray || undefined,
      strokeLinecap: el.strokeLinecap,
      strokeLinejoin: el.strokeLinejoin,
      opacity: el.opacity,
      style: {
        mixBlendMode: el.blendMode,
        cursor:
          tool === 'hand' || spacePressed
            ? 'grab'
            : tool === 'select' || tool === 'node'
              ? isLocked
                ? 'not-allowed'
                : 'move'
              : 'crosshair',
      } as React.CSSProperties,
      onPointerDown: (e: React.PointerEvent) => handleElementPointerDown(e, el),
      onDoubleClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isLocked) return;
        if (el.type === 'path' && el.points.length > 0) {
          onSelectIds([el.id]);
          onSetTool('node');
        } else if (el.type === 'text') {
          startInlineTextEdit(el.id);
        }
      },
    };

    switch (el.type) {
      case 'rect':
        return (
          <rect
            key={el.id}
            x={el.x}
            y={el.y}
            width={el.width}
            height={el.height}
            rx={el.rx}
            transform={transform}
            {...commonProps}
          />
        );
      case 'ellipse':
        return (
          <ellipse
            key={el.id}
            cx={cx}
            cy={cy}
            rx={el.width / 2}
            ry={el.height / 2}
            transform={transform}
            {...commonProps}
          />
        );
      case 'line':
        return (
          <g key={el.id} transform={transform}>
            {/* Invisible thicker hit area for easy line selection */}
            <line
              x1={el.x1}
              y1={el.y1}
              x2={el.x2}
              y2={el.y2}
              stroke="transparent"
              strokeWidth={Math.max(14 / zoom, el.strokeWidth + 8)}
              onPointerDown={commonProps.onPointerDown}
              style={{ cursor: commonProps.style.cursor }}
            />
            <line
              x1={el.x1}
              y1={el.y1}
              x2={el.x2}
              y2={el.y2}
              {...commonProps}
              pointerEvents="none"
            />
          </g>
        );
      case 'polygon': {
        const pts = getPolygonVertices(el)
          .map((p) => `${p.x},${p.y}`)
          .join(' ');
        return <polygon key={el.id} points={pts} transform={transform} {...commonProps} />;
      }
      case 'path': {
        const d = getPathD(el, 2);
        return (
          <g key={el.id} transform={transform}>
            {el.fill === 'none' && (
              <path
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth={Math.max(14 / zoom, el.strokeWidth + 8)}
                onPointerDown={commonProps.onPointerDown}
                onDoubleClick={commonProps.onDoubleClick}
                style={{ cursor: commonProps.style.cursor }}
              />
            )}
            <path d={d} {...commonProps} />
          </g>
        );
      }
      case 'text': {
        const anchor = el.textAlign === 'center' ? 'middle' : el.textAlign === 'right' ? 'end' : 'start';
        const tx =
          el.textAlign === 'center'
            ? el.x + el.width / 2
            : el.textAlign === 'right'
              ? el.x + el.width
              : el.x;
        const ty = el.y + el.fontSize * 0.88;
        return (
          <g key={el.id} transform={transform}>
            <rect
              x={el.x}
              y={el.y}
              width={el.width}
              height={el.height}
              fill="transparent"
              onPointerDown={commonProps.onPointerDown}
              onDoubleClick={commonProps.onDoubleClick}
              style={{ cursor: commonProps.style.cursor }}
            />
            <text
              x={tx}
              y={ty}
              fontFamily={`${el.fontFamily}, sans-serif`}
              fontSize={el.fontSize}
              fontWeight={el.fontWeight}
              textAnchor={anchor}
              letterSpacing={el.letterSpacing}
              {...commonProps}
              opacity={editingTextId === el.id ? 0 : el.opacity}
              style={{ ...commonProps.style, userSelect: 'none' }}
            >
              {el.text}
            </text>
          </g>
        );
      }
    }
  };

  // Multi-selection bounding box
  const multiBounds = useMemo(() => {
    if (selectedElements.length < 2) return null;
    const minX = Math.min(...selectedElements.map((e) => e.x));
    const minY = Math.min(...selectedElements.map((e) => e.y));
    const maxX = Math.max(...selectedElements.map((e) => e.x + e.width));
    const maxY = Math.max(...selectedElements.map((e) => e.y + e.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }, [selectedElements]);

  const invScale = 1 / zoom;
  const handleSize = 8 * invScale;

  const cursorClass =
    spacePressed || tool === 'hand'
      ? 'cursor-grab active:cursor-grabbing'
      : tool === 'pen' ||
          tool === 'curve' ||
          tool === 'pencil' ||
          tool === 'rect' ||
          tool === 'ellipse' ||
          tool === 'polygon' ||
          tool === 'line'
        ? 'cursor-crosshair'
        : tool === 'text'
          ? 'cursor-text'
          : 'cursor-default';

  const editingTextEl = editingTextId
    ? (doc.elements.find((e) => e.id === editingTextId && e.type === 'text') as
        | Extract<VectorElement, { type: 'text' }>
        | undefined)
    : undefined;

  return (
    <div
      ref={containerRef}
      className={`relative flex-1 h-full overflow-hidden canvas-dot-grid select-none ${cursorClass}`}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerLeave={() => onCursorMove(null)}
    >
      {/* Transformed Artboard Container */}
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
        }}
      >
        {/* Unobtrusive Artboard Label above top-left (Figma-style) */}
        <div
          className="absolute left-0 flex items-center gap-2 text-neutral-500 dark:text-neutral-400 pointer-events-none whitespace-nowrap"
          style={{
            top: `${-26 * invScale}px`,
            fontSize: `${11 * invScale}px`,
          }}
        >
          <span className="font-medium">{doc.name}</span>
          <span className="font-mono-tabular opacity-75">
            {doc.width} × {doc.height}
          </span>
        </div>

        {/* Artboard Backdrop Surface */}
        <div
          className={`relative shadow-[0_1px_2px_rgba(0,0,0,0.06),0_12px_32px_rgba(15,23,42,0.10)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.4),0_16px_40px_rgba(0,0,0,0.45)] ring-1 ring-neutral-900/8 dark:ring-white/10 ${
            doc.background === 'transparent' ? 'checkerboard-bg' : ''
          }`}
          style={{
            width: doc.width,
            height: doc.height,
            backgroundColor: doc.background === 'transparent' ? undefined : doc.background,
          }}
        >
          {/* Main Interactive SVG Canvas (overflow visible for handles & remote cursors) */}
          <svg
            width={doc.width}
            height={doc.height}
            viewBox={`0 0 ${doc.width} ${doc.height}`}
            className="block overflow-visible"
          >
            {/* Optional Crisp Grid Overlay */}
            {showGrid && (
              <defs>
                <pattern id="forma-artboard-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path
                    d="M 20 0 L 0 0 0 20"
                    fill="none"
                    stroke="rgba(100,116,139,0.18)"
                    strokeWidth={0.75 * invScale}
                  />
                </pattern>
              </defs>
            )}
            {showGrid && (
              <rect
                x={0}
                y={0}
                width={doc.width}
                height={doc.height}
                fill="url(#forma-artboard-grid)"
                pointerEvents="none"
              />
            )}

            {/* Artboard Clip Group for Vector Layers */}
            <defs>
              <clipPath id="forma-artboard-clip">
                <rect x={0} y={0} width={doc.width} height={doc.height} />
              </clipPath>
            </defs>
            <g clipPath="url(#forma-artboard-clip)">{doc.elements.map(renderElement)}</g>

            {/* Peer Collaborator Selection Highlights */}
            {peers.map((peer) =>
              peer.selectedIds.map((selId) => {
                const target = doc.elements.find(
                  (e) => e.id === selId && isElementEffectivelyVisible(e, doc.groups)
                );
                if (!target) return null;
                const cx = target.x + target.width / 2;
                const cy = target.y + target.height / 2;
                return (
                  <g
                    key={`peer-sel-${peer.id}-${selId}`}
                    transform={Math.abs(target.rotation) > 0.01 ? `rotate(${target.rotation} ${cx} ${cy})` : undefined}
                    pointerEvents="none"
                  >
                    <rect
                      x={target.x}
                      y={target.y}
                      width={target.width}
                      height={target.height}
                      fill="none"
                      stroke={peer.color}
                      strokeWidth={1.5 * invScale}
                      strokeDasharray={`${4 * invScale} ${3 * invScale}`}
                    />
                    <g transform={`translate(${target.x}, ${target.y - 18 * invScale})`}>
                      <rect
                        x={0}
                        y={0}
                        width={(peer.name.length * 6.5 + 10) * invScale}
                        height={15 * invScale}
                        rx={3 * invScale}
                        fill={peer.color}
                      />
                      <text
                        x={5 * invScale}
                        y={11 * invScale}
                        fill="#FFFFFF"
                        fontSize={9.5 * invScale}
                        fontWeight={600}
                        fontFamily="DM Sans, sans-serif"
                      >
                        {peer.name}
                      </text>
                    </g>
                  </g>
                );
              })
            )}

            {/* Single-Element Transform Box (Select Tool) */}
            {singleSelected && tool !== 'node' && !activePathForNodes && (
              <g
                transform={
                  Math.abs(singleSelected.rotation) > 0.01
                    ? `rotate(${singleSelected.rotation} ${singleSelected.x + singleSelected.width / 2} ${singleSelected.y + singleSelected.height / 2})`
                    : undefined
                }
              >
                <rect
                  x={singleSelected.x}
                  y={singleSelected.y}
                  width={singleSelected.width}
                  height={singleSelected.height}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={1.5 * invScale}
                  pointerEvents="none"
                />

                {/* Rotation stem + knob */}
                {!isElementEffectivelyLocked(singleSelected, doc.groups) &&
                  editingTextId !== singleSelected.id && (
                  <g>
                    <line
                      x1={singleSelected.x + singleSelected.width / 2}
                      y1={singleSelected.y}
                      x2={singleSelected.x + singleSelected.width / 2}
                      y2={singleSelected.y - 24 * invScale}
                      stroke="#2563EB"
                      strokeWidth={1.25 * invScale}
                      pointerEvents="none"
                    />
                    <circle
                      cx={singleSelected.x + singleSelected.width / 2}
                      cy={singleSelected.y - 24 * invScale}
                      r={4.5 * invScale}
                      fill="#FFFFFF"
                      stroke="#2563EB"
                      strokeWidth={1.5 * invScale}
                      style={{ cursor: 'grab' }}
                      onPointerDown={(e) => handleRotatePointerDown(e, singleSelected)}
                    />
                  </g>
                )}

                {/* 8-Point Resize Handles */}
                {!isElementEffectivelyLocked(singleSelected, doc.groups) &&
                  editingTextId !== singleSelected.id &&
                  (
                    [
                      { id: 'nw', x: singleSelected.x, y: singleSelected.y, cursor: 'nwse-resize' },
                      {
                        id: 'n',
                        x: singleSelected.x + singleSelected.width / 2,
                        y: singleSelected.y,
                        cursor: 'ns-resize',
                      },
                      {
                        id: 'ne',
                        x: singleSelected.x + singleSelected.width,
                        y: singleSelected.y,
                        cursor: 'nesw-resize',
                      },
                      {
                        id: 'e',
                        x: singleSelected.x + singleSelected.width,
                        y: singleSelected.y + singleSelected.height / 2,
                        cursor: 'ew-resize',
                      },
                      {
                        id: 'se',
                        x: singleSelected.x + singleSelected.width,
                        y: singleSelected.y + singleSelected.height,
                        cursor: 'nwse-resize',
                      },
                      {
                        id: 's',
                        x: singleSelected.x + singleSelected.width / 2,
                        y: singleSelected.y + singleSelected.height,
                        cursor: 'ns-resize',
                      },
                      {
                        id: 'sw',
                        x: singleSelected.x,
                        y: singleSelected.y + singleSelected.height,
                        cursor: 'nesw-resize',
                      },
                      {
                        id: 'w',
                        x: singleSelected.x,
                        y: singleSelected.y + singleSelected.height / 2,
                        cursor: 'ew-resize',
                      },
                    ] as Array<{ id: ResizeHandle; x: number; y: number; cursor: string }>
                  ).map((h) => (
                    <rect
                      key={h.id}
                      x={h.x - handleSize / 2}
                      y={h.y - handleSize / 2}
                      width={handleSize}
                      height={handleSize}
                      rx={1.5 * invScale}
                      fill="#FFFFFF"
                      stroke="#2563EB"
                      strokeWidth={1.5 * invScale}
                      style={{ cursor: h.cursor }}
                      onPointerDown={(e) => handleResizePointerDown(e, h.id, singleSelected)}
                    />
                  ))}
              </g>
            )}

            {/* Multi-Selection Bounding Box (Draggable + 8-Point Group Resize) */}
            {multiBounds && (
              <g>
                {/* Interactive drag hit area across the group bounding box */}
                <rect
                  x={multiBounds.x}
                  y={multiBounds.y}
                  width={multiBounds.width}
                  height={multiBounds.height}
                  fill="transparent"
                  style={{ cursor: tool === 'select' && !spacePressed ? 'move' : undefined }}
                  onPointerDown={handleMultiBoxPointerDown}
                />
                {selectedElements.map((el) => (
                  <rect
                    key={`multi-sub-${el.id}`}
                    x={el.x}
                    y={el.y}
                    width={el.width}
                    height={el.height}
                    fill="none"
                    stroke="#2563EB"
                    strokeOpacity={0.45}
                    strokeWidth={1 * invScale}
                    pointerEvents="none"
                  />
                ))}
                <rect
                  x={multiBounds.x}
                  y={multiBounds.y}
                  width={multiBounds.width}
                  height={multiBounds.height}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={1.5 * invScale}
                  pointerEvents="none"
                />
                {tool === 'select' &&
                  selectedElements.some((el) => !isElementEffectivelyLocked(el, doc.groups)) &&
                  (
                    [
                      { id: 'nw', x: multiBounds.x, y: multiBounds.y, cursor: 'nwse-resize' },
                      {
                        id: 'n',
                        x: multiBounds.x + multiBounds.width / 2,
                        y: multiBounds.y,
                        cursor: 'ns-resize',
                      },
                      {
                        id: 'ne',
                        x: multiBounds.x + multiBounds.width,
                        y: multiBounds.y,
                        cursor: 'nesw-resize',
                      },
                      {
                        id: 'e',
                        x: multiBounds.x + multiBounds.width,
                        y: multiBounds.y + multiBounds.height / 2,
                        cursor: 'ew-resize',
                      },
                      {
                        id: 'se',
                        x: multiBounds.x + multiBounds.width,
                        y: multiBounds.y + multiBounds.height,
                        cursor: 'nwse-resize',
                      },
                      {
                        id: 's',
                        x: multiBounds.x + multiBounds.width / 2,
                        y: multiBounds.y + multiBounds.height,
                        cursor: 'ns-resize',
                      },
                      {
                        id: 'sw',
                        x: multiBounds.x,
                        y: multiBounds.y + multiBounds.height,
                        cursor: 'nesw-resize',
                      },
                      {
                        id: 'w',
                        x: multiBounds.x,
                        y: multiBounds.y + multiBounds.height / 2,
                        cursor: 'ew-resize',
                      },
                    ] as Array<{ id: ResizeHandle; x: number; y: number; cursor: string }>
                  ).map((h) => (
                    <rect
                      key={`multi-h-${h.id}`}
                      x={h.x - handleSize / 2}
                      y={h.y - handleSize / 2}
                      width={handleSize}
                      height={handleSize}
                      rx={1.5 * invScale}
                      fill="#FFFFFF"
                      stroke="#2563EB"
                      strokeWidth={1.5 * invScale}
                      style={{ cursor: h.cursor }}
                      onPointerDown={(e) => handleMultiResizePointerDown(e, h.id, multiBounds)}
                    />
                  ))}
              </g>
            )}

            {/* Bezier Path Node Editor Overlay (Node Tool) */}
            {activePathForNodes && (
              <g
                transform={
                  Math.abs(activePathForNodes.rotation) > 0.01
                    ? `rotate(${activePathForNodes.rotation} ${activePathForNodes.x + activePathForNodes.width / 2} ${activePathForNodes.y + activePathForNodes.height / 2})`
                    : undefined
                }
              >
                {/* Path skeleton guide */}
                <path
                  d={getPathD(activePathForNodes, 2)}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={1.25 * invScale}
                  pointerEvents="none"
                />

                {/* Midpoint insert triggers on each segment */}
                {activePathForNodes.points.map((pt, i) => {
                  const isLast = i === activePathForNodes.points.length - 1;
                  if (isLast && !activePathForNodes.closed) return null;
                  const next = activePathForNodes.points[(i + 1) % activePathForNodes.points.length];
                  const p0 = { x: pt.x, y: pt.y };
                  const p1 = pt.outHandle ?? p0;
                  const p2 = next.inHandle ?? { x: next.x, y: next.y };
                  const p3 = { x: next.x, y: next.y };
                  const mx = 0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x;
                  const my = 0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y;

                  return (
                    <g
                      key={`mid-${pt.id}`}
                      style={{ cursor: 'copy' }}
                      onClick={(e) => handleInsertMidpoint(e, activePathForNodes, i)}
                    >
                      <circle cx={mx} cy={my} r={8 * invScale} fill="transparent" />
                      <circle
                        cx={mx}
                        cy={my}
                        r={3 * invScale}
                        fill="#FFFFFF"
                        stroke="#2563EB"
                        strokeWidth={1.2 * invScale}
                        opacity={0.75}
                      />
                    </g>
                  );
                })}

                {/* Control Handle Lines + Knobs + Anchor Nodes */}
                {activePathForNodes.points.map((pt, idx) => {
                  const isActive = activeNodeIndex === idx;
                  return (
                    <g key={pt.id}>
                      {pt.inHandle && (
                        <>
                          <line
                            x1={pt.x}
                            y1={pt.y}
                            x2={pt.inHandle.x}
                            y2={pt.inHandle.y}
                            stroke="#60A5FA"
                            strokeWidth={1.1 * invScale}
                            pointerEvents="none"
                          />
                          <circle
                            cx={pt.inHandle.x}
                            cy={pt.inHandle.y}
                            r={4 * invScale}
                            fill="#FFFFFF"
                            stroke="#2563EB"
                            strokeWidth={1.4 * invScale}
                            style={{ cursor: 'pointer' }}
                            onPointerDown={(e) => handleNodePointerDown(e, activePathForNodes, idx, 'in')}
                          />
                        </>
                      )}
                      {pt.outHandle && (
                        <>
                          <line
                            x1={pt.x}
                            y1={pt.y}
                            x2={pt.outHandle.x}
                            y2={pt.outHandle.y}
                            stroke="#60A5FA"
                            strokeWidth={1.1 * invScale}
                            pointerEvents="none"
                          />
                          <circle
                            cx={pt.outHandle.x}
                            cy={pt.outHandle.y}
                            r={4 * invScale}
                            fill="#FFFFFF"
                            stroke="#2563EB"
                            strokeWidth={1.4 * invScale}
                            style={{ cursor: 'pointer' }}
                            onPointerDown={(e) => handleNodePointerDown(e, activePathForNodes, idx, 'out')}
                          />
                        </>
                      )}
                      {pt.smooth ? (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={5 * invScale}
                          fill={isActive ? '#2563EB' : '#FFFFFF'}
                          stroke="#2563EB"
                          strokeWidth={1.75 * invScale}
                          style={{ cursor: 'move' }}
                          onPointerDown={(e) => handleNodePointerDown(e, activePathForNodes, idx, 'anchor')}
                          onDoubleClick={(e) => handleNodeDoubleClick(e, activePathForNodes, idx)}
                        />
                      ) : (
                        <rect
                          x={pt.x - 4.5 * invScale}
                          y={pt.y - 4.5 * invScale}
                          width={9 * invScale}
                          height={9 * invScale}
                          rx={1.5 * invScale}
                          fill={isActive ? '#2563EB' : '#FFFFFF'}
                          stroke="#2563EB"
                          strokeWidth={1.75 * invScale}
                          style={{ cursor: 'move' }}
                          onPointerDown={(e) => handleNodePointerDown(e, activePathForNodes, idx, 'anchor')}
                          onDoubleClick={(e) => handleNodeDoubleClick(e, activePathForNodes, idx)}
                        />
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Live Pen Tool Draft Preview */}
            {tool === 'pen' && penDraft.length > 0 && (
              <g pointerEvents="none">
                <path
                  d={pathPointsToD(penDraft, false, 2)}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={2 * invScale}
                />
                {penCursor && (
                  <path
                    d={pathPointsToD(
                      [
                        penDraft[penDraft.length - 1],
                        { id: 'preview', x: penCursor.x, y: penCursor.y },
                      ],
                      false,
                      2
                    )}
                    fill="none"
                    stroke="#2563EB"
                    strokeDasharray={`${5 * invScale} ${4 * invScale}`}
                    strokeWidth={1.4 * invScale}
                  />
                )}
                {penDraft.map((pt, idx) => {
                  const isCloseHover =
                    idx === 0 &&
                    penDraft.length >= 3 &&
                    penCursor !== null &&
                    Math.hypot(penCursor.x - pt.x, penCursor.y - pt.y) <= 10 / zoom;
                  return (
                    <g key={pt.id}>
                      {pt.inHandle && (
                        <>
                          <line
                            x1={pt.x}
                            y1={pt.y}
                            x2={pt.inHandle.x}
                            y2={pt.inHandle.y}
                            stroke="#60A5FA"
                            strokeWidth={1 * invScale}
                          />
                          <circle
                            cx={pt.inHandle.x}
                            cy={pt.inHandle.y}
                            r={3.5 * invScale}
                            fill="#FFFFFF"
                            stroke="#2563EB"
                            strokeWidth={1.2 * invScale}
                          />
                        </>
                      )}
                      {pt.outHandle && (
                        <>
                          <line
                            x1={pt.x}
                            y1={pt.y}
                            x2={pt.outHandle.x}
                            y2={pt.outHandle.y}
                            stroke="#60A5FA"
                            strokeWidth={1 * invScale}
                          />
                          <circle
                            cx={pt.outHandle.x}
                            cy={pt.outHandle.y}
                            r={3.5 * invScale}
                            fill="#FFFFFF"
                            stroke="#2563EB"
                            strokeWidth={1.2 * invScale}
                          />
                        </>
                      )}
                      {isCloseHover && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={10 * invScale}
                          fill="rgba(37, 99, 235, 0.16)"
                          stroke="#2563EB"
                          strokeWidth={1.25 * invScale}
                        />
                      )}
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={(idx === 0 && penDraft.length >= 3 ? 6 : 4.5) * invScale}
                        fill={idx === 0 ? '#DBEAFE' : '#FFFFFF'}
                        stroke="#2563EB"
                        strokeWidth={1.75 * invScale}
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* Live Curve Tool Smooth Spline Draft Preview */}
            {tool === 'curve' && curveDraft.length > 0 && (() => {
              const first = curveDraft[0];
              const isCloseHover =
                curveDraft.length >= 3 &&
                curveCursor !== null &&
                Math.hypot(curveCursor.x - first.x, curveCursor.y - first.y) <= 10 / zoom;
              const liveAnchors: CurveAnchorInput[] =
                !isCloseHover && curveCursor
                  ? [...curveDraft, { id: 'curve-preview', x: curveCursor.x, y: curveCursor.y }]
                  : curveDraft;
              const livePts = buildSmoothCurvePoints(liveAnchors, isCloseHover);
              const committedPts = curveDraft.length >= 2 ? buildSmoothCurvePoints(curveDraft, false) : null;

              return (
                <g pointerEvents="none">
                  {/* Live rubber-band smooth curve preview */}
                  {livePts.length >= 2 && (
                    <path
                      d={pathPointsToD(livePts, isCloseHover, 2)}
                      fill={isCloseHover ? 'rgba(37, 99, 235, 0.12)' : 'none'}
                      stroke="#2563EB"
                      strokeDasharray={isCloseHover ? undefined : `${5 * invScale} ${4 * invScale}`}
                      strokeWidth={1.6 * invScale}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {/* Solid curve across already-placed anchors */}
                  {committedPts && committedPts.length >= 2 && !isCloseHover && (
                    <path
                      d={pathPointsToD(committedPts, false, 2)}
                      fill="none"
                      stroke="#2563EB"
                      strokeWidth={2.2 * invScale}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {/* Anchor markers */}
                  {curveDraft.map((pt, idx) => (
                    <g key={pt.id}>
                      {idx === 0 && isCloseHover && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={10 * invScale}
                          fill="rgba(37, 99, 235, 0.18)"
                          stroke="#2563EB"
                          strokeWidth={1.25 * invScale}
                        />
                      )}
                      {pt.sharp ? (
                        <rect
                          x={pt.x - 4.5 * invScale}
                          y={pt.y - 4.5 * invScale}
                          width={9 * invScale}
                          height={9 * invScale}
                          rx={1.5 * invScale}
                          fill={idx === 0 ? '#DBEAFE' : '#FFFFFF'}
                          stroke="#2563EB"
                          strokeWidth={1.75 * invScale}
                        />
                      ) : (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={(idx === 0 && curveDraft.length >= 3 ? 6 : 4.5) * invScale}
                          fill={idx === 0 ? '#DBEAFE' : '#FFFFFF'}
                          stroke="#2563EB"
                          strokeWidth={1.75 * invScale}
                        />
                      )}
                    </g>
                  ))}
                </g>
              );
            })()}

            {/* Live Freehand Pencil Preview */}
            {pencilPreview.length > 1 && (
              <polyline
                points={pencilPreview.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke="#2563EB"
                strokeWidth={2.5 * invScale}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )}

            {/* Live Shape Drawing Preview */}
            {shapePreview && (
              <g pointerEvents="none">
                {shapePreview.type === 'rect' && (
                  <rect
                    x={shapePreview.x}
                    y={shapePreview.y}
                    width={shapePreview.width}
                    height={shapePreview.height}
                    rx={12}
                    fill="rgba(37, 99, 235, 0.14)"
                    stroke="#2563EB"
                    strokeWidth={1.5 * invScale}
                  />
                )}
                {shapePreview.type === 'ellipse' && (
                  <ellipse
                    cx={shapePreview.x + shapePreview.width / 2}
                    cy={shapePreview.y + shapePreview.height / 2}
                    rx={shapePreview.width / 2}
                    ry={shapePreview.height / 2}
                    fill="rgba(14, 165, 233, 0.14)"
                    stroke="#0EA5E9"
                    strokeWidth={1.5 * invScale}
                  />
                )}
                {shapePreview.type === 'polygon' && (
                  <polygon
                    points={getPolygonVertices({
                      id: 'prev',
                      type: 'polygon',
                      name: '',
                      x: shapePreview.x,
                      y: shapePreview.y,
                      width: shapePreview.width,
                      height: shapePreview.height,
                      sides: 6,
                      isStar: false,
                      innerRadiusRatio: 0.5,
                      rotation: 0,
                      fill: 'none',
                      stroke: '#6366F1',
                      strokeWidth: 1,
                      strokeDasharray: '',
                      strokeLinecap: 'round',
                      strokeLinejoin: 'round',
                      opacity: 1,
                      blendMode: 'normal',
                      visible: true,
                      locked: false,
                    })
                      .map((p) => `${p.x},${p.y}`)
                      .join(' ')}
                    fill="rgba(99, 102, 241, 0.14)"
                    stroke="#6366F1"
                    strokeWidth={1.5 * invScale}
                  />
                )}
                {shapePreview.type === 'line' && (
                  <line
                    x1={shapePreview.x1}
                    y1={shapePreview.y1}
                    x2={shapePreview.x2}
                    y2={shapePreview.y2}
                    stroke="#2563EB"
                    strokeWidth={2.5 * invScale}
                    strokeLinecap="round"
                  />
                )}
              </g>
            )}

            {/* Marquee Selection Box */}
            {marquee && (
              <rect
                x={Math.min(marquee.startX, marquee.endX)}
                y={Math.min(marquee.startY, marquee.endY)}
                width={Math.abs(marquee.endX - marquee.startX)}
                height={Math.abs(marquee.endY - marquee.startY)}
                fill="rgba(37, 99, 235, 0.1)"
                stroke="#2563EB"
                strokeWidth={1 * invScale}
                pointerEvents="none"
              />
            )}

            {/* Smart Alignment Snap Guides */}
            {snapGuides.map((g, idx) =>
              g.axis === 'x' ? (
                <line
                  key={`snap-x-${idx}`}
                  x1={g.pos}
                  y1={-40 * invScale}
                  x2={g.pos}
                  y2={doc.height + 40 * invScale}
                  stroke="#E11D48"
                  strokeWidth={1 * invScale}
                  strokeDasharray={`${4 * invScale} ${3 * invScale}`}
                  pointerEvents="none"
                />
              ) : (
                <line
                  key={`snap-y-${idx}`}
                  x1={-40 * invScale}
                  y1={g.pos}
                  x2={doc.width + 40 * invScale}
                  y2={g.pos}
                  stroke="#E11D48"
                  strokeWidth={1 * invScale}
                  strokeDasharray={`${4 * invScale} ${3 * invScale}`}
                  pointerEvents="none"
                />
              )
            )}

            {/* Live Rotation Degree Readout */}
            {liveRotationBadge && (
              <g
                transform={`translate(${liveRotationBadge.x}, ${liveRotationBadge.y})`}
                pointerEvents="none"
              >
                <rect
                  x={0}
                  y={0}
                  width={42 * invScale}
                  height={20 * invScale}
                  rx={4 * invScale}
                  fill="#0F172A"
                />
                <text
                  x={21 * invScale}
                  y={14 * invScale}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize={10 * invScale}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {liveRotationBadge.deg}°
                </text>
              </g>
            )}

            {/* Remote Collaborator Live Cursors */}
            {peers.map((peer) => {
              if (!peer.cursor) return null;
              return (
                <g
                  key={`cursor-${peer.id}`}
                  transform={`translate(${peer.cursor.x}, ${peer.cursor.y}) scale(${invScale})`}
                  pointerEvents="none"
                  style={{ transition: 'transform 45ms linear' }}
                >
                  <path
                    d="M 0 0 L 0 16 L 4.5 12.2 L 8.2 18 L 10.6 16.5 L 7 10.8 L 12.2 10.2 Z"
                    fill={peer.color}
                    stroke="#FFFFFF"
                    strokeWidth={1.25}
                  />
                  <g transform="translate(11, 14)">
                    <rect
                      x={0}
                      y={0}
                      width={peer.name.length * 6.4 + 12}
                      height={18}
                      rx={4}
                      fill={peer.color}
                    />
                    <text
                      x={6}
                      y={12.5}
                      fill="#FFFFFF"
                      fontSize={10.5}
                      fontWeight={600}
                      fontFamily="DM Sans, sans-serif"
                    >
                      {peer.name}
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>

          {/* Inline Text Editor Input Overlay (renders directly inside the text selection box) */}
          {editingTextEl && (
            <input
              ref={textInputRef}
              type="text"
              value={editingTextEl.text}
              aria-label="Edit text content"
              onChange={(e) => {
                const nextText = e.target.value;
                const estWidth = Math.max(
                  80,
                  Math.round(nextText.length * editingTextEl.fontSize * 0.62 + Math.max(0, nextText.length - 1) * editingTextEl.letterSpacing)
                );
                onUpdateElement(
                  editingTextEl.id,
                  {
                    text: nextText,
                    width: Math.max(editingTextEl.width, estWidth),
                    height: Math.max(editingTextEl.height, Math.round(editingTextEl.fontSize * 1.35)),
                  },
                  false
                );
              }}
              onBlur={() => setEditingTextId(null)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.preventDefault();
                  setEditingTextId(null);
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="absolute bg-blue-500/10 rounded-[2px] outline-none ring-1 ring-blue-500 px-0.5 select-text"
              style={{
                left: editingTextEl.x,
                top: editingTextEl.y,
                width: Math.max(100, editingTextEl.width + 8),
                height: Math.max(editingTextEl.height, Math.round(editingTextEl.fontSize * 1.35)),
                fontSize: editingTextEl.fontSize,
                lineHeight: `${Math.round(editingTextEl.fontSize * 1.25)}px`,
                fontFamily: `${editingTextEl.fontFamily}, sans-serif`,
                fontWeight: editingTextEl.fontWeight,
                letterSpacing: editingTextEl.letterSpacing,
                textAlign: editingTextEl.textAlign,
                color: editingTextEl.fill !== 'none' ? editingTextEl.fill : '#0F172A',
                caretColor: '#2563EB',
                transform:
                  Math.abs(editingTextEl.rotation) > 0.01
                    ? `rotate(${editingTextEl.rotation}deg)`
                    : undefined,
                transformOrigin: 'center center',
              }}
            />
          )}
        </div>
      </div>

      {/* Contextual Pen / Curve / Node Mode Action Bar */}
      {(tool === 'pen' || tool === 'curve') && (() => {
        const isCurve = tool === 'curve';
        const count = isCurve ? curveDraft.length : penDraft.length;
        const canFinish = count >= 2;
        const canClose = count >= 3;
        return (
          <div
            data-canvas-hud="true"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/95 dark:bg-[#1E2229]/95 border border-neutral-200 dark:border-neutral-700/80 shadow-md text-xs text-neutral-700 dark:text-neutral-200"
          >
            <span className="whitespace-nowrap">
              {count === 0
                ? isCurve
                  ? 'Curve Tool · Click to place smooth points (Alt for corner)'
                  : 'Pen Tool · Click to place anchors, drag for Bezier handles'
                : isCurve
                  ? `${count} ${count === 1 ? 'point' : 'points'} · Double-click or click start to close`
                  : `${count} ${count === 1 ? 'anchor' : 'anchors'} · Click start to close or double-click to finish`}
            </span>
            {count > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (isCurve) setCurveDraft((prev) => prev.slice(0, -1));
                  else setPenDraft((prev) => prev.slice(0, -1));
                }}
                className="px-2 py-1 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
                title="Remove last point (Backspace)"
              >
                Undo Point
              </button>
            )}
            {canClose && (
              <button
                type="button"
                onClick={() => (isCurve ? commitCurveDraft(true, true) : commitPenDraft(true, true))}
                className="px-2.5 py-1 rounded-md border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors whitespace-nowrap"
              >
                Close
              </button>
            )}
            {count > 0 && (
              <button
                type="button"
                disabled={!canFinish}
                onClick={() => (isCurve ? commitCurveDraft(false, true) : commitPenDraft(false, true))}
                className="px-2.5 py-1 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none transition-colors whitespace-nowrap"
                title={canFinish ? 'Finish open path (Enter)' : 'Place at least 2 points to finish'}
              >
                {isCurve ? 'Finish Curve' : 'Finish Path'}
              </button>
            )}
            <button
              type="button"
              onClick={() => (isCurve ? cancelCurveDraft(true) : cancelPenDraft(true))}
              className="px-2 py-1 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
              title="Cancel and return to Select (Esc)"
            >
              Cancel
            </button>
          </div>
        );
      })()}

      {activePathForNodes && (
        <div
          data-canvas-hud="true"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/95 dark:bg-[#1E2229]/95 border border-neutral-200 dark:border-neutral-700/80 shadow-md text-xs text-neutral-700 dark:text-neutral-200"
        >
          <span>Node Edit · Drag handles, double-click node to toggle smooth, click midpoints to add</span>
          <button
            type="button"
            onClick={() => onSetTool('select')}
            className="px-2.5 py-1 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            Done
          </button>
        </div>
      )}

      {/* Floating Zoom Controls (Bottom-Left, smoothly tracks left panel border) */}
      <div
        data-canvas-hud="true"
        className={`absolute bottom-4 z-20 flex items-center gap-0.5 p-1 rounded-lg bg-white/95 dark:bg-[#1A1D22]/95 border border-neutral-200 dark:border-neutral-800 shadow-sm transition-[left] duration-300 ease-out ${
          leftPanelOpen ? 'left-4 lg:left-[276px]' : 'left-4'
        }`}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onZoomChange(Math.max(0.05, Math.round((zoom - 0.1) * 100) / 100))}
          className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          title="Zoom Out"
          aria-label="Zoom out"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onZoomChange(1)}
          className="px-2 py-1 text-xs font-mono-tabular font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-md min-w-[50px] text-center transition-colors"
          title="Reset Zoom to 100%"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => onZoomChange(Math.min(5, Math.round((zoom + 0.1) * 100) / 100))}
          className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          title="Zoom In"
          aria-label="Zoom in"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-neutral-200 dark:bg-neutral-700 mx-0.5" />
        <button
          type="button"
          onClick={fitToViewport}
          className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          title="Fit Artboard to Screen (Ctrl/Cmd+0)"
          aria-label="Fit artboard to screen"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
