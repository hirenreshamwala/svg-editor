import type {
  LayerGroup,
  LineElement,
  PathElement,
  PathPoint,
  PolygonElement,
  Vec2,
  VectorDocument,
  VectorElement,
} from '../types/vector.ts';
import { createId } from './templates.ts';

export function roundNum(n: number, precision = 2): number {
  const factor = Math.pow(10, precision);
  return Math.round(n * factor) / factor;
}

/** Check whether an element is effectively visible considering its parent group */
export function isElementEffectivelyVisible(el: VectorElement, groups?: LayerGroup[]): boolean {
  if (!el.visible) return false;
  if (!el.groupId || !groups || groups.length === 0) return true;
  const grp = groups.find((g) => g.id === el.groupId);
  return grp ? grp.visible : true;
}

/** Check whether an element is effectively locked considering its parent group */
export function isElementEffectivelyLocked(el: VectorElement, groups?: LayerGroup[]): boolean {
  if (el.locked) return true;
  if (!el.groupId || !groups || groups.length === 0) return false;
  const grp = groups.find((g) => g.id === el.groupId);
  return grp ? grp.locked : false;
}

/** Generate SVG points string for regular polygon or star */
export function getPolygonVertices(el: PolygonElement): Vec2[] {
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const rx = Math.max(1, el.width / 2);
  const ry = Math.max(1, el.height / 2);
  const sides = Math.max(3, Math.min(24, Math.round(el.sides)));
  const vertices: Vec2[] = [];

  if (el.isStar) {
    const total = sides * 2;
    const ratio = Math.max(0.15, Math.min(0.95, el.innerRadiusRatio));
    for (let i = 0; i < total; i++) {
      const angle = (Math.PI * 2 * i) / total - Math.PI / 2;
      const rScale = i % 2 === 0 ? 1 : ratio;
      vertices.push({
        x: roundNum(cx + Math.cos(angle) * rx * rScale),
        y: roundNum(cy + Math.sin(angle) * ry * rScale),
      });
    }
  } else {
    for (let i = 0; i < sides; i++) {
      const angle = (Math.PI * 2 * i) / sides - Math.PI / 2;
      vertices.push({
        x: roundNum(cx + Math.cos(angle) * rx),
        y: roundNum(cy + Math.sin(angle) * ry),
      });
    }
  }
  return vertices;
}

/** Convert PathPoint[] into a crisp SVG path `d` attribute */
export function pathPointsToD(points: PathPoint[], closed: boolean, precision = 2): string {
  if (!points || points.length === 0) return '';
  const fmt = (n: number) => roundNum(n, precision);
  const parts: string[] = [`M ${fmt(points[0].x)} ${fmt(points[0].y)}`];

  const appendSegment = (from: PathPoint, to: PathPoint) => {
    const h1 = from.outHandle;
    const h2 = to.inHandle;
    if (h1 && h2) {
      parts.push(`C ${fmt(h1.x)} ${fmt(h1.y)}, ${fmt(h2.x)} ${fmt(h2.y)}, ${fmt(to.x)} ${fmt(to.y)}`);
    } else if (h1) {
      parts.push(`Q ${fmt(h1.x)} ${fmt(h1.y)}, ${fmt(to.x)} ${fmt(to.y)}`);
    } else if (h2) {
      parts.push(`Q ${fmt(h2.x)} ${fmt(h2.y)}, ${fmt(to.x)} ${fmt(to.y)}`);
    } else {
      parts.push(`L ${fmt(to.x)} ${fmt(to.y)}`);
    }
  };

  for (let i = 1; i < points.length; i++) {
    appendSegment(points[i - 1], points[i]);
  }

  if (closed && points.length > 1) {
    appendSegment(points[points.length - 1], points[0]);
    parts.push('Z');
  }

  return parts.join(' ');
}

export function getPathD(el: PathElement, precision = 2): string {
  if (el.points && el.points.length > 0) {
    return pathPointsToD(el.points, el.closed, precision);
  }
  return el.rawD || '';
}

/** Compute tight bounding box for a PathPoint[] list (including Bezier handles safely) */
export function computePathBounds(
  points: PathPoint[],
  closed = false
): { x: number; y: number; width: number; height: number } {
  if (!points || points.length === 0) {
    return { x: 0, y: 0, width: 10, height: 10 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  // Sample cubic segments for accurate bounds (instead of overly loose control polygon)
  const sampleSeg = (a: PathPoint, b: PathPoint) => {
    include(a.x, a.y);
    include(b.x, b.y);
    if (!a.outHandle && !b.inHandle) return;
    const p0 = { x: a.x, y: a.y };
    const p1 = a.outHandle ?? { x: a.x, y: a.y };
    const p2 = b.inHandle ?? { x: b.x, y: b.y };
    const p3 = { x: b.x, y: b.y };
    const steps = 12;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
      const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;
      include(x, y);
    }
  };

  if (points.length === 1) {
    include(points[0].x, points[0].y);
  } else {
    for (let i = 1; i < points.length; i++) {
      sampleSeg(points[i - 1], points[i]);
    }
    if (closed && points.length > 2) {
      sampleSeg(points[points.length - 1], points[0]);
    }
  }

  return {
    x: roundNum(minX),
    y: roundNum(minY),
    width: Math.max(4, roundNum(maxX - minX)),
    height: Math.max(4, roundNum(maxY - minY)),
  };
}

/** Translate any element cleanly by (dx, dy) */
export function translateElement(el: VectorElement, dx: number, dy: number): Partial<VectorElement> {
  if (el.type === 'line') {
    const x1 = roundNum(el.x1 + dx);
    const y1 = roundNum(el.y1 + dy);
    const x2 = roundNum(el.x2 + dx);
    const y2 = roundNum(el.y2 + dy);
    return {
      x1,
      y1,
      x2,
      y2,
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.max(2, Math.abs(x2 - x1)),
      height: Math.max(2, Math.abs(y2 - y1)),
    };
  }
  if (el.type === 'path' && el.points.length > 0) {
    const points = el.points.map((pt) => ({
      ...pt,
      x: roundNum(pt.x + dx),
      y: roundNum(pt.y + dy),
      inHandle: pt.inHandle ? { x: roundNum(pt.inHandle.x + dx), y: roundNum(pt.inHandle.y + dy) } : null,
      outHandle: pt.outHandle ? { x: roundNum(pt.outHandle.x + dx), y: roundNum(pt.outHandle.y + dy) } : null,
    }));
    const bounds = computePathBounds(points);
    return {
      points,
      ...bounds,
    };
  }
  if (el.type === 'path' && el.points.length === 0 && el.rawD) {
    const translated = transformAndMeasurePathD(el.rawD, [1, 0, 0, 1, dx, dy], 3);
    if (translated) {
      return {
        rawD: translated.d,
        ...translated.bounds,
      };
    }
  }
  return {
    x: roundNum(el.x + dx),
    y: roundNum(el.y + dy),
  };
}

/** Resize an element from its current bounding box to a new bounding box */
export function resizeElementToBox(
  el: VectorElement,
  nextBox: { x: number; y: number; width: number; height: number }
): Partial<VectorElement> {
  const nx = roundNum(nextBox.x);
  const ny = roundNum(nextBox.y);
  const nw = Math.max(4, roundNum(nextBox.width));
  const nh = Math.max(4, roundNum(nextBox.height));

  if (el.type === 'line') {
    const ow = Math.max(1, Math.abs(el.x2 - el.x1));
    const oh = Math.max(1, Math.abs(el.y2 - el.y1));
    const ox = Math.min(el.x1, el.x2);
    const oy = Math.min(el.y1, el.y2);
    const mapX = (val: number) => roundNum(nx + ((val - ox) / ow) * nw);
    const mapY = (val: number) => roundNum(ny + ((val - oy) / oh) * nh);
    const x1 = mapX(el.x1);
    const y1 = mapY(el.y1);
    const x2 = mapX(el.x2);
    const y2 = mapY(el.y2);
    return { x1, y1, x2, y2, x: nx, y: ny, width: nw, height: nh };
  }

  if (el.type === 'path' && el.points.length > 0) {
    const ow = Math.max(1, el.width);
    const oh = Math.max(1, el.height);
    const mapX = (val: number) => roundNum(nx + ((val - el.x) / ow) * nw);
    const mapY = (val: number) => roundNum(ny + ((val - el.y) / oh) * nh);
    const points = el.points.map((pt) => ({
      ...pt,
      x: mapX(pt.x),
      y: mapY(pt.y),
      inHandle: pt.inHandle ? { x: mapX(pt.inHandle.x), y: mapY(pt.inHandle.y) } : null,
      outHandle: pt.outHandle ? { x: mapX(pt.outHandle.x), y: mapY(pt.outHandle.y) } : null,
    }));
    return { points, x: nx, y: ny, width: nw, height: nh };
  }

  if (el.type === 'path' && el.points.length === 0 && el.rawD) {
    const ow = Math.max(0.001, el.width);
    const oh = Math.max(0.001, el.height);
    const sx = nw / ow;
    const sy = nh / oh;
    const tx = nx - el.x * sx;
    const ty = ny - el.y * sy;
    const resized = transformAndMeasurePathD(el.rawD, [sx, 0, 0, sy, tx, ty], 3);
    if (resized) {
      return { rawD: resized.d, x: nx, y: ny, width: nw, height: nh };
    }
  }

  if (el.type === 'text') {
    const ow = Math.max(1, el.width);
    const oh = Math.max(1, el.height);
    const scaleX = nw / ow;
    const scaleY = nh / oh;
    const widthChanged = Math.abs(nw - el.width) > 0.5;
    const heightChanged = Math.abs(nh - el.height) > 0.5;

    let rawScale = 1;
    if (widthChanged && heightChanged) {
      rawScale = Math.sqrt(scaleX * scaleY);
    } else if (heightChanged) {
      rawScale = scaleY;
    } else if (widthChanged) {
      rawScale = scaleX;
    }

    const nextFontSize = Math.max(8, Math.min(360, roundNum(el.fontSize * rawScale, 1)));
    const actualScale = nextFontSize / Math.max(1, el.fontSize);
    const finalW = Math.max(16, roundNum(el.width * actualScale));
    const finalH = Math.max(12, roundNum(el.height * actualScale));
    const nextLetterSpacing = el.letterSpacing ? roundNum(el.letterSpacing * actualScale, 2) : 0;

    // Keep the opposite edge anchored when resizing from left/top handles
    const rightAnchored = Math.abs(nx + nw - (el.x + el.width)) < 1 && Math.abs(nx - el.x) > 0.5;
    const bottomAnchored = Math.abs(ny + nh - (el.y + el.height)) < 1 && Math.abs(ny - el.y) > 0.5;

    return {
      x: rightAnchored ? roundNum(el.x + el.width - finalW) : nx,
      y: bottomAnchored ? roundNum(el.y + el.height - finalH) : ny,
      width: finalW,
      height: finalH,
      fontSize: nextFontSize,
      letterSpacing: nextLetterSpacing,
    };
  }

  return { x: nx, y: ny, width: nw, height: nh };
}

/** Convert any primitive shape (rect, ellipse, polygon, line) into an editable Bezier PathElement */
export function convertElementToPath(el: VectorElement): PathElement | null {
  if (el.type === 'path') return el;
  if (el.type === 'text') return null;

  let points: PathPoint[] = [];
  let closed = true;

  if (el.type === 'rect') {
    const { x, y, width: w, height: h } = el;
    const r = Math.min(el.rx || 0, w / 2, h / 2);
    if (r <= 0.5) {
      points = [
        { id: createId('pt'), x, y },
        { id: createId('pt'), x: x + w, y },
        { id: createId('pt'), x: x + w, y: y + h },
        { id: createId('pt'), x, y: y + h },
      ];
    } else {
      const k = r * 0.55228475;
      points = [
        { id: createId('pt'), x: x + r, y, inHandle: { x: x + r - k, y } },
        { id: createId('pt'), x: x + w - r, y, outHandle: { x: x + w - r + k, y } },
        { id: createId('pt'), x: x + w, y: y + r, inHandle: { x: x + w, y: y + r - k } },
        { id: createId('pt'), x: x + w, y: y + h - r, outHandle: { x: x + w, y: y + h - r + k } },
        { id: createId('pt'), x: x + w - r, y: y + h, inHandle: { x: x + w - r + k, y: y + h } },
        { id: createId('pt'), x: x + r, y: y + h, outHandle: { x: x + r - k, y: y + h } },
        { id: createId('pt'), x, y: y + h - r, inHandle: { x, y: y + h - r + k } },
        { id: createId('pt'), x, y: y + r, outHandle: { x, y: y + r - k } },
      ];
    }
  } else if (el.type === 'ellipse') {
    const cx = el.x + el.width / 2;
    const cy = el.y + el.height / 2;
    const rx = el.width / 2;
    const ry = el.height / 2;
    const kx = rx * 0.55228475;
    const ky = ry * 0.55228475;
    points = [
      { id: createId('pt'), x: cx, y: cy - ry, inHandle: { x: cx - kx, y: cy - ry }, outHandle: { x: cx + kx, y: cy - ry }, smooth: true },
      { id: createId('pt'), x: cx + rx, y: cy, inHandle: { x: cx + rx, y: cy - ky }, outHandle: { x: cx + rx, y: cy + ky }, smooth: true },
      { id: createId('pt'), x: cx, y: cy + ry, inHandle: { x: cx + kx, y: cy + ry }, outHandle: { x: cx - kx, y: cy + ry }, smooth: true },
      { id: createId('pt'), x: cx - rx, y: cy, inHandle: { x: cx - rx, y: cy + ky }, outHandle: { x: cx - rx, y: cy - ky }, smooth: true },
    ];
  } else if (el.type === 'polygon') {
    const verts = getPolygonVertices(el);
    points = verts.map((v) => ({ id: createId('pt'), x: v.x, y: v.y }));
  } else if (el.type === 'line') {
    closed = false;
    points = [
      { id: createId('pt'), x: el.x1, y: el.y1 },
      { id: createId('pt'), x: el.x2, y: el.y2 },
    ];
  }

  return {
    id: el.id,
    type: 'path',
    name: el.name.endsWith('Path') ? el.name : `${el.name} Path`,
    x: el.x,
    y: el.y,
    width: el.width,
    height: el.height,
    rotation: el.rotation,
    fill: el.fill,
    stroke: el.stroke,
    strokeWidth: el.strokeWidth,
    strokeDasharray: el.strokeDasharray,
    strokeLinecap: el.strokeLinecap,
    strokeLinejoin: el.strokeLinejoin,
    opacity: el.opacity,
    blendMode: el.blendMode,
    visible: el.visible,
    locked: el.locked,
    groupId: el.groupId ?? null,
    points,
    closed,
  };
}

/** Smooth raw freehand points into clean editable Bezier PathPoints */
export function simplifyAndSmoothFreehand(raw: Vec2[], tolerance = 3.5): PathPoint[] {
  if (raw.length === 0) return [];
  if (raw.length === 1) return [{ id: createId('pt'), x: roundNum(raw[0].x), y: roundNum(raw[0].y) }];

  // Ramer-Douglas-Peucker simplification
  const perpDist = (pt: Vec2, a: Vec2, b: Vec2) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const mag = Math.hypot(dx, dy);
    if (mag === 0) return Math.hypot(pt.x - a.x, pt.y - a.y);
    return Math.abs(dy * pt.x - dx * pt.y + b.x * a.y - b.y * a.x) / mag;
  };

  const rdp = (pts: Vec2[], eps: number): Vec2[] => {
    if (pts.length <= 2) return pts;
    let maxD = 0;
    let idx = 0;
    const end = pts.length - 1;
    for (let i = 1; i < end; i++) {
      const d = perpDist(pts[i], pts[0], pts[end]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > eps) {
      const left = rdp(pts.slice(0, idx + 1), eps);
      const right = rdp(pts.slice(idx), eps);
      return [...left.slice(0, -1), ...right];
    }
    return [pts[0], pts[end]];
  };

  const simplified = rdp(raw, tolerance);
  const tension = 0.22;

  return simplified.map((pt, i) => {
    const prev = simplified[i - 1];
    const next = simplified[i + 1];
    let inHandle: Vec2 | null = null;
    let outHandle: Vec2 | null = null;

    if (prev && next) {
      const vx = next.x - prev.x;
      const vy = next.y - prev.y;
      inHandle = { x: roundNum(pt.x - vx * tension), y: roundNum(pt.y - vy * tension) };
      outHandle = { x: roundNum(pt.x + vx * tension), y: roundNum(pt.y + vy * tension) };
    } else if (!prev && next) {
      outHandle = {
        x: roundNum(pt.x + (next.x - pt.x) * tension),
        y: roundNum(pt.y + (next.y - pt.y) * tension),
      };
    } else if (prev && !next) {
      inHandle = {
        x: roundNum(pt.x - (pt.x - prev.x) * tension),
        y: roundNum(pt.y - (pt.y - prev.y) * tension),
      };
    }

    return {
      id: createId('pt'),
      x: roundNum(pt.x),
      y: roundNum(pt.y),
      inHandle,
      outHandle,
      smooth: Boolean(prev && next),
    };
  });
}

export interface CurveAnchorInput {
  id: string;
  x: number;
  y: number;
  sharp?: boolean;
}

/**
 * Compute chord-scaled Catmull-Rom cubic Bezier PathPoints through a sequence of anchors.
 * Produces G1-continuous, loop-free smooth curves for the Curve tool while preserving sharp corners.
 */
export function buildSmoothCurvePoints(
  anchors: CurveAnchorInput[],
  closed = false,
  tension = 0.28
): PathPoint[] {
  const n = anchors.length;
  if (n === 0) return [];
  if (n === 1) {
    return [
      {
        id: anchors[0].id,
        x: roundNum(anchors[0].x),
        y: roundNum(anchors[0].y),
        inHandle: null,
        outHandle: null,
        smooth: !anchors[0].sharp,
      },
    ];
  }
  if (n === 2) {
    return anchors.map((a) => ({
      id: a.id,
      x: roundNum(a.x),
      y: roundNum(a.y),
      inHandle: null,
      outHandle: null,
      smooth: !a.sharp,
    }));
  }

  const result: PathPoint[] = anchors.map((a) => ({
    id: a.id,
    x: roundNum(a.x),
    y: roundNum(a.y),
    inHandle: null,
    outHandle: null,
    smooth: !a.sharp,
  }));

  // 1. Compute interior (or all, when closed) smooth handles scaled by adjacent segment lengths
  for (let i = 0; i < n; i++) {
    const cur = anchors[i];
    if (cur.sharp) {
      result[i].smooth = false;
      continue;
    }

    const prev = i > 0 ? anchors[i - 1] : closed ? anchors[n - 1] : null;
    const next = i < n - 1 ? anchors[i + 1] : closed ? anchors[0] : null;
    if (!prev || !next) continue;

    const vx = next.x - prev.x;
    const vy = next.y - prev.y;
    const vLen = Math.hypot(vx, vy);
    if (vLen < 1e-4) continue;

    const tx = vx / vLen;
    const ty = vy / vLen;
    const dIn = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const dOut = Math.hypot(next.x - cur.x, next.y - cur.y);

    result[i].inHandle = {
      x: roundNum(cur.x - tx * dIn * tension),
      y: roundNum(cur.y - ty * dIn * tension),
    };
    result[i].outHandle = {
      x: roundNum(cur.x + tx * dOut * tension),
      y: roundNum(cur.y + ty * dOut * tension),
    };
    result[i].smooth = true;
  }

  // 2. Natural parabolic end tangents for open curves so the first & last spans curve gracefully
  if (!closed) {
    if (!anchors[0].sharp) {
      const nextIn = result[1].inHandle ?? { x: anchors[1].x, y: anchors[1].y };
      result[0].outHandle = {
        x: roundNum(anchors[0].x + (nextIn.x - anchors[0].x) * 0.5),
        y: roundNum(anchors[0].y + (nextIn.y - anchors[0].y) * 0.5),
      };
    }
    if (!anchors[n - 1].sharp) {
      const prevOut = result[n - 2].outHandle ?? { x: anchors[n - 2].x, y: anchors[n - 2].y };
      result[n - 1].inHandle = {
        x: roundNum(anchors[n - 1].x + (prevOut.x - anchors[n - 1].x) * 0.5),
        y: roundNum(anchors[n - 1].y + (prevOut.y - anchors[n - 1].y) * 0.5),
      };
    }
  }

  return result;
}

/** Parse basic SVG path d syntax (M, L, H, V, C, Q, Z) into PathPoints */
export function parseSimpleSvgPathD(d: string): { points: PathPoint[]; closed: boolean } | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return null;

  const points: PathPoint[] = [];
  let closed = false;
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;

  const nextNum = () => parseFloat(tokens[i++] ?? '0');

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        closed = true;
        continue;
      }
    }

    if (cmd === 'M' || cmd === 'm') {
      const x = nextNum();
      const y = nextNum();
      cx = cmd === 'm' ? cx + x : x;
      cy = cmd === 'm' ? cy + y : y;
      points.push({ id: createId('pt'), x: roundNum(cx), y: roundNum(cy) });
      cmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      const x = nextNum();
      const y = nextNum();
      cx = cmd === 'l' ? cx + x : x;
      cy = cmd === 'l' ? cy + y : y;
      points.push({ id: createId('pt'), x: roundNum(cx), y: roundNum(cy) });
    } else if (cmd === 'H' || cmd === 'h') {
      const x = nextNum();
      cx = cmd === 'h' ? cx + x : x;
      points.push({ id: createId('pt'), x: roundNum(cx), y: roundNum(cy) });
    } else if (cmd === 'V' || cmd === 'v') {
      const y = nextNum();
      cy = cmd === 'v' ? cy + y : y;
      points.push({ id: createId('pt'), x: roundNum(cx), y: roundNum(cy) });
    } else if (cmd === 'C' || cmd === 'c') {
      const x1 = nextNum();
      const y1 = nextNum();
      const x2 = nextNum();
      const y2 = nextNum();
      const x = nextNum();
      const y = nextNum();
      const h1 = { x: roundNum(cmd === 'c' ? cx + x1 : x1), y: roundNum(cmd === 'c' ? cy + y1 : y1) };
      const h2 = { x: roundNum(cmd === 'c' ? cx + x2 : x2), y: roundNum(cmd === 'c' ? cy + y2 : y2) };
      cx = cmd === 'c' ? cx + x : x;
      cy = cmd === 'c' ? cy + y : y;
      if (points.length > 0) {
        points[points.length - 1].outHandle = h1;
      }
      points.push({ id: createId('pt'), x: roundNum(cx), y: roundNum(cy), inHandle: h2, smooth: true });
    } else if (cmd === 'Q' || cmd === 'q') {
      const qx = nextNum();
      const qy = nextNum();
      const x = nextNum();
      const y = nextNum();
      const cp = { x: roundNum(cmd === 'q' ? cx + qx : qx), y: roundNum(cmd === 'q' ? cy + qy : qy) };
      cx = cmd === 'q' ? cx + x : x;
      cy = cmd === 'q' ? cy + y : y;
      if (points.length > 0) {
        points[points.length - 1].outHandle = cp;
      }
      points.push({ id: createId('pt'), x: roundNum(cx), y: roundNum(cy) });
    } else {
      // Unsupported command (e.g. A/S/T) — fall back to rawD
      return null;
    }
  }

  return points.length > 0 ? { points, closed } : null;
}

/** Escape XML text content safely */
function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface ExportSvgOptions {
  includeBackground: boolean;
  minify: boolean;
  precision: number;
  selectedOnly?: boolean;
  selectedIds?: string[];
}

function elementToSvgString(el: VectorElement, precision: number): string {
  const fmt = (n: number) => roundNum(n, precision);
  const cx = fmt(el.x + el.width / 2);
  const cy = fmt(el.y + el.height / 2);

  const attrs: string[] = [];
  attrs.push(`id="${escapeXml(el.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'))}"`);
  if (el.fill) attrs.push(`fill="${escapeXml(el.fill)}"`);
  if (el.stroke && el.stroke !== 'none' && el.strokeWidth > 0) {
    attrs.push(`stroke="${escapeXml(el.stroke)}"`);
    attrs.push(`stroke-width="${fmt(el.strokeWidth)}"`);
    if (el.strokeDasharray) attrs.push(`stroke-dasharray="${el.strokeDasharray}"`);
    if (el.strokeLinecap !== 'butt') attrs.push(`stroke-linecap="${el.strokeLinecap}"`);
    if (el.strokeLinejoin !== 'miter') attrs.push(`stroke-linejoin="${el.strokeLinejoin}"`);
  }
  if (el.opacity < 1) attrs.push(`opacity="${fmt(el.opacity)}"`);
  if (el.blendMode !== 'normal') attrs.push(`style="mix-blend-mode:${el.blendMode}"`);
  if (Math.abs(el.rotation) > 0.01) {
    attrs.push(`transform="rotate(${fmt(el.rotation)} ${cx} ${cy})"`);
  }

  const common = attrs.join(' ');

  switch (el.type) {
    case 'rect': {
      const rxAttr = el.rx > 0 ? ` rx="${fmt(el.rx)}"` : '';
      return `<rect x="${fmt(el.x)}" y="${fmt(el.y)}" width="${fmt(el.width)}" height="${fmt(el.height)}"${rxAttr} ${common} />`;
    }
    case 'ellipse': {
      return `<ellipse cx="${cx}" cy="${cy}" rx="${fmt(el.width / 2)}" ry="${fmt(el.height / 2)}" ${common} />`;
    }
    case 'line': {
      return `<line x1="${fmt(el.x1)}" y1="${fmt(el.y1)}" x2="${fmt(el.x2)}" y2="${fmt(el.y2)}" ${common} />`;
    }
    case 'polygon': {
      const pts = getPolygonVertices(el)
        .map((p) => `${fmt(p.x)},${fmt(p.y)}`)
        .join(' ');
      return `<polygon points="${pts}" ${common} />`;
    }
    case 'path': {
      const d = getPathD(el, precision);
      return `<path d="${d}" ${common} />`;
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
      const lsAttr = el.letterSpacing ? ` letter-spacing="${fmt(el.letterSpacing)}"` : '';
      return `<text x="${fmt(tx)}" y="${fmt(ty)}" font-family="${escapeXml(el.fontFamily)}, sans-serif" font-size="${fmt(el.fontSize)}" font-weight="${el.fontWeight}" text-anchor="${anchor}"${lsAttr} ${common}>${escapeXml(el.text)}</text>`;
    }
  }
}

/** Serialize full VectorDocument (or selection) into clean standalone SVG markup */
export function serializeDocumentToSvg(doc: VectorDocument, options: ExportSvgOptions): string {
  const { includeBackground, minify, precision, selectedOnly, selectedIds } = options;
  const groupMap = new Map<string, LayerGroup>((doc.groups || []).map((g) => [g.id, g]));
  const visibleElements = doc.elements.filter((el) => {
    if (!isElementEffectivelyVisible(el, doc.groups)) return false;
    if (selectedOnly && selectedIds && selectedIds.length > 0) {
      return selectedIds.includes(el.id);
    }
    return true;
  });

  let vbX = 0;
  let vbY = 0;
  let vbW = doc.width;
  let vbH = doc.height;

  if (selectedOnly && visibleElements.length > 0) {
    const pad = 16;
    const minX = Math.min(...visibleElements.map((e) => e.x));
    const minY = Math.min(...visibleElements.map((e) => e.y));
    const maxX = Math.max(...visibleElements.map((e) => e.x + e.width));
    const maxY = Math.max(...visibleElements.map((e) => e.y + e.height));
    vbX = roundNum(minX - pad, precision);
    vbY = roundNum(minY - pad, precision);
    vbW = Math.max(16, roundNum(maxX - minX + pad * 2, precision));
    vbH = Math.max(16, roundNum(maxY - minY + pad * 2, precision));
  }

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">`
  );

  if (includeBackground && doc.background !== 'transparent' && !selectedOnly) {
    lines.push(`  <rect width="${doc.width}" height="${doc.height}" fill="${escapeXml(doc.background)}" />`);
  }

  // Group contiguous runs of elements sharing the same groupId inside <g id="...">
  let activeGroupId: string | null = null;
  for (const el of visibleElements) {
    const elGid = el.groupId && groupMap.has(el.groupId) ? el.groupId : null;
    if (elGid !== activeGroupId) {
      if (activeGroupId !== null) {
        lines.push('  </g>');
      }
      if (elGid !== null) {
        const grp = groupMap.get(elGid)!;
        const slug = grp.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || grp.id;
        lines.push(`  <g id="${escapeXml(slug)}" data-group-name="${escapeXml(grp.name)}">`);
      }
      activeGroupId = elGid;
    }
    const indent = activeGroupId ? '    ' : '  ';
    lines.push(`${indent}${elementToSvgString(el, precision)}`);
  }
  if (activeGroupId !== null) {
    lines.push('  </g>');
  }

  lines.push('</svg>');

  if (minify) {
    return lines.map((l) => l.trim()).join('');
  }
  return lines.join('\n');
}

/** Generate a clean copy-paste React TSX component from SVG markup */
export function serializeDocumentToReactTsx(doc: VectorDocument, options: ExportSvgOptions): string {
  const rawSvg = serializeDocumentToSvg(doc, { ...options, minify: false });
  const componentName =
    doc.name
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join('') || 'VectorGraphic';

  const jsxBody = rawSvg
    .replace(/stroke-width=/g, 'strokeWidth=')
    .replace(/stroke-dasharray=/g, 'strokeDasharray=')
    .replace(/stroke-linecap=/g, 'strokeLinecap=')
    .replace(/stroke-linejoin=/g, 'strokeLinejoin=')
    .replace(/font-family=/g, 'fontFamily=')
    .replace(/font-size=/g, 'fontSize=')
    .replace(/font-weight=/g, 'fontWeight=')
    .replace(/text-anchor=/g, 'textAnchor=')
    .replace(/letter-spacing=/g, 'letterSpacing=')
    .replace(/style="mix-blend-mode:([a-z]+)"/g, "style={{ mixBlendMode: '$1' }}")
    .replace('<svg ', '<svg {...props} ');

  const indented = jsxBody
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

  return `import type { SVGProps } from 'react';

export function ${componentName}(props: SVGProps<SVGSVGElement>) {
  return (
${indented}
  );
}
`;
}

/** Serialize a subset of elements (e.g. current selection) into clean SVG markup */
export function serializeElementsSnippet(elements: VectorElement[], precision = 2): string {
  return elements.map((el) => elementToSvgString(el, precision)).join('\n');
}

/** Pretty-format valid SVG markup cleanly */
export function formatSvgCode(svgText: string): string {
  const trimmed = svgText.trim();
  if (!trimmed) return '';
  const hasRootSvg = /<svg[\s>]/i.test(trimmed);
  const wrapped = hasRootSvg ? trimmed : `<svg xmlns="http://www.w3.org/2000/svg">${trimmed}</svg>`;
  const parser = new DOMParser();
  const xml = parser.parseFromString(wrapped, 'image/svg+xml');
  if (xml.querySelector('parsererror')) return svgText;

  const serializer = new XMLSerializer();
  const root = xml.documentElement;

  const formatNode = (node: Element, depth: number): string => {
    const indent = '  '.repeat(depth);
    const children = Array.from(node.children);
    if (children.length === 0) {
      const raw = serializer.serializeToString(node).replace(/\s+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, (m) =>
        depth === 0 ? m : ''
      );
      return `${indent}${raw}`;
    }
    const attrs = Array.from(node.attributes)
      .filter((a) => !(depth > 0 && a.name === 'xmlns'))
      .map((a) => `${a.name}="${a.value}"`)
      .join(' ');
    const open = attrs ? `${indent}<${node.tagName} ${attrs}>` : `${indent}<${node.tagName}>`;
    const inner = children.map((c) => formatNode(c, depth + 1)).join('\n');
    return `${open}\n${inner}\n${indent}</${node.tagName}>`;
  };

  if (!hasRootSvg) {
    return Array.from(root.children)
      .map((child) => formatNode(child, 0))
      .join('\n');
  }
  return formatNode(root, 0);
}

export type ParseSvgResult =
  | {
      ok: true;
      title?: string;
      width?: number;
      height?: number;
      background?: string;
      elements: VectorElement[];
      groups?: LayerGroup[];
    }
  | {
      ok: false;
      error: string;
    };

/** 2D affine matrix [a, b, c, d, e, f] matching SVG matrix(a b c d e f) */
type Matrix2D = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): Vec2 {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function matrixScaleFactor(m: Matrix2D): number {
  const det = Math.abs(m[0] * m[3] - m[1] * m[2]);
  return det > 0 ? Math.sqrt(det) : 1;
}

function parseTransformList(attr: string | null): Matrix2D {
  if (!attr || !attr.trim()) return IDENTITY_MATRIX;
  let result: Matrix2D = IDENTITY_MATRIX;
  const regex = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attr)) !== null) {
    const fn = match[1].toLowerCase();
    const nums = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (nums.some(Number.isNaN)) continue;

    let m: Matrix2D = IDENTITY_MATRIX;
    if (fn === 'translate' && nums.length >= 1) {
      m = [1, 0, 0, 1, nums[0], nums[1] ?? 0];
    } else if (fn === 'scale' && nums.length >= 1) {
      const sx = nums[0];
      const sy = nums[1] ?? sx;
      m = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate' && nums.length >= 1) {
      const rad = (nums[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        m = multiplyMatrix(
          multiplyMatrix([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]),
          [1, 0, 0, 1, -cx, -cy]
        );
      } else {
        m = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === 'skewx' && nums.length >= 1) {
      m = [1, 0, Math.tan((nums[0] * Math.PI) / 180), 1, 0, 0];
    } else if (fn === 'skewy' && nums.length >= 1) {
      m = [1, Math.tan((nums[0] * Math.PI) / 180), 0, 1, 0, 0];
    } else if (fn === 'matrix' && nums.length >= 6) {
      m = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    }
    result = multiplyMatrix(result, m);
  }
  return result;
}

/** Convert an SVG elliptical arc segment to one or more cubic Bezier segments */
function arcToCubicBeziers(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number
): Array<[number, number, number, number, number, number]> {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) {
    return [[x1, y1, x2, y2, x2, y2]];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(den > 0 ? num / den : 0);
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = mag > 0 ? Math.max(-1, Math.min(1, dot / mag)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (!sweepFlag && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweepFlag && dTheta < 0) dTheta += Math.PI * 2;

  const segments = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segments;
  const alpha = (4 / 3) * Math.tan(delta / 4);

  const mapPt = (px: number, py: number): Vec2 => ({
    x: cosPhi * px * rx - sinPhi * py * ry + cx,
    y: sinPhi * px * rx + cosPhi * py * ry + cy,
  });

  const result: Array<[number, number, number, number, number, number]> = [];
  for (let s = 0; s < segments; s++) {
    const t1 = theta1 + s * delta;
    const t2 = t1 + delta;
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2);
    const sin2 = Math.sin(t2);

    const cp1 = mapPt(cos1 - alpha * sin1, sin1 + alpha * cos1);
    const cp2 = mapPt(cos2 + alpha * sin2, sin2 - alpha * cos2);
    const end = mapPt(cos2, sin2);
    result.push([cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y]);
  }
  return result;
}

interface TransformedPathResult {
  d: string;
  bounds: { x: number; y: number; width: number; height: number };
  subpathCount: number;
  closed: boolean;
  singleSubpathPoints: PathPoint[] | null;
}

/**
 * Parse any SVG path `d` string (M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z),
 * apply an arbitrary 2D affine matrix, compute exact tight bounds, and return both
 * transformed absolute `d` and editable `PathPoint[]` when single-subpath.
 */
function transformAndMeasurePathD(
  d: string,
  matrix: Matrix2D,
  precision = 2
): TransformedPathResult | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return null;

  const fmt = (n: number) => roundNum(n, precision);
  const parts: string[] = [];
  const points: PathPoint[] = [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePt = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const sampleCubic = (p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2) => {
    includePt(p0.x, p0.y);
    includePt(p3.x, p3.y);
    const steps = 10;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
      const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;
      includePt(x, y);
    }
  };

  const sampleQuad = (p0: Vec2, p1: Vec2, p2: Vec2) => {
    includePt(p0.x, p0.y);
    includePt(p2.x, p2.y);
    const steps = 10;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x;
      const y = mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y;
      includePt(x, y);
    }
  };

  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCmd = '';
  let lastCubicCtrl: Vec2 | null = null;
  let lastQuadCtrl: Vec2 | null = null;
  let subpathCount = 0;
  let closed = false;
  let canBuildEditablePoints = true;

  const hasMoreNums = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const nextNum = () => parseFloat(tokens[i++] ?? '0');

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        parts.push('Z');
        cx = sx;
        cy = sy;
        closed = true;
        lastCmd = cmd;
        lastCubicCtrl = null;
        lastQuadCtrl = null;
        continue;
      }
    }

    if (!hasMoreNums()) {
      break;
    }

    if (cmd === 'M' || cmd === 'm') {
      const x = nextNum();
      const y = nextNum();
      cx = cmd === 'm' ? cx + x : x;
      cy = cmd === 'm' ? cy + y : y;
      sx = cx;
      sy = cy;
      subpathCount += 1;
      if (subpathCount > 1) canBuildEditablePoints = false;

      const tp = applyMatrix(matrix, cx, cy);
      includePt(tp.x, tp.y);
      parts.push(`M ${fmt(tp.x)} ${fmt(tp.y)}`);
      if (canBuildEditablePoints) {
        points.push({ id: createId('pt'), x: fmt(tp.x), y: fmt(tp.y) });
      }
      lastCmd = cmd;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      cmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      const x = nextNum();
      const y = nextNum();
      cx = cmd === 'l' ? cx + x : x;
      cy = cmd === 'l' ? cy + y : y;
      const tp = applyMatrix(matrix, cx, cy);
      includePt(tp.x, tp.y);
      parts.push(`L ${fmt(tp.x)} ${fmt(tp.y)}`);
      if (canBuildEditablePoints) {
        points.push({ id: createId('pt'), x: fmt(tp.x), y: fmt(tp.y) });
      }
      lastCmd = cmd;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else if (cmd === 'H' || cmd === 'h') {
      const x = nextNum();
      cx = cmd === 'h' ? cx + x : x;
      const tp = applyMatrix(matrix, cx, cy);
      includePt(tp.x, tp.y);
      parts.push(`L ${fmt(tp.x)} ${fmt(tp.y)}`);
      if (canBuildEditablePoints) {
        points.push({ id: createId('pt'), x: fmt(tp.x), y: fmt(tp.y) });
      }
      lastCmd = cmd;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else if (cmd === 'V' || cmd === 'v') {
      const y = nextNum();
      cy = cmd === 'v' ? cy + y : y;
      const tp = applyMatrix(matrix, cx, cy);
      includePt(tp.x, tp.y);
      parts.push(`L ${fmt(tp.x)} ${fmt(tp.y)}`);
      if (canBuildEditablePoints) {
        points.push({ id: createId('pt'), x: fmt(tp.x), y: fmt(tp.y) });
      }
      lastCmd = cmd;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else if (cmd === 'C' || cmd === 'c') {
      const x1 = nextNum();
      const y1 = nextNum();
      const x2 = nextNum();
      const y2 = nextNum();
      const x = nextNum();
      const y = nextNum();

      const p0 = applyMatrix(matrix, cx, cy);
      const ax1 = cmd === 'c' ? cx + x1 : x1;
      const ay1 = cmd === 'c' ? cy + y1 : y1;
      const ax2 = cmd === 'c' ? cx + x2 : x2;
      const ay2 = cmd === 'c' ? cy + y2 : y2;
      cx = cmd === 'c' ? cx + x : x;
      cy = cmd === 'c' ? cy + y : y;

      const tp1 = applyMatrix(matrix, ax1, ay1);
      const tp2 = applyMatrix(matrix, ax2, ay2);
      const tp3 = applyMatrix(matrix, cx, cy);
      sampleCubic(p0, tp1, tp2, tp3);
      parts.push(`C ${fmt(tp1.x)} ${fmt(tp1.y)} ${fmt(tp2.x)} ${fmt(tp2.y)} ${fmt(tp3.x)} ${fmt(tp3.y)}`);
      if (canBuildEditablePoints) {
        if (points.length > 0) {
          points[points.length - 1].outHandle = { x: fmt(tp1.x), y: fmt(tp1.y) };
        }
        points.push({
          id: createId('pt'),
          x: fmt(tp3.x),
          y: fmt(tp3.y),
          inHandle: { x: fmt(tp2.x), y: fmt(tp2.y) },
          smooth: true,
        });
      }
      lastCmd = cmd;
      lastCubicCtrl = { x: ax2, y: ay2 };
      lastQuadCtrl = null;
    } else if (cmd === 'S' || cmd === 's') {
      const x2 = nextNum();
      const y2 = nextNum();
      const x = nextNum();
      const y = nextNum();

      const p0 = applyMatrix(matrix, cx, cy);
      const ax1 =
        (lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's') && lastCubicCtrl
          ? 2 * cx - lastCubicCtrl.x
          : cx;
      const ay1 =
        (lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's') && lastCubicCtrl
          ? 2 * cy - lastCubicCtrl.y
          : cy;
      const ax2 = cmd === 's' ? cx + x2 : x2;
      const ay2 = cmd === 's' ? cy + y2 : y2;
      cx = cmd === 's' ? cx + x : x;
      cy = cmd === 's' ? cy + y : y;

      const tp1 = applyMatrix(matrix, ax1, ay1);
      const tp2 = applyMatrix(matrix, ax2, ay2);
      const tp3 = applyMatrix(matrix, cx, cy);
      sampleCubic(p0, tp1, tp2, tp3);
      parts.push(`C ${fmt(tp1.x)} ${fmt(tp1.y)} ${fmt(tp2.x)} ${fmt(tp2.y)} ${fmt(tp3.x)} ${fmt(tp3.y)}`);
      if (canBuildEditablePoints) {
        if (points.length > 0) {
          points[points.length - 1].outHandle = { x: fmt(tp1.x), y: fmt(tp1.y) };
        }
        points.push({
          id: createId('pt'),
          x: fmt(tp3.x),
          y: fmt(tp3.y),
          inHandle: { x: fmt(tp2.x), y: fmt(tp2.y) },
          smooth: true,
        });
      }
      lastCmd = cmd;
      lastCubicCtrl = { x: ax2, y: ay2 };
      lastQuadCtrl = null;
    } else if (cmd === 'Q' || cmd === 'q') {
      const qx = nextNum();
      const qy = nextNum();
      const x = nextNum();
      const y = nextNum();

      const p0 = applyMatrix(matrix, cx, cy);
      const aqx = cmd === 'q' ? cx + qx : qx;
      const aqy = cmd === 'q' ? cy + qy : qy;
      cx = cmd === 'q' ? cx + x : x;
      cy = cmd === 'q' ? cy + y : y;

      const tp1 = applyMatrix(matrix, aqx, aqy);
      const tp2 = applyMatrix(matrix, cx, cy);
      sampleQuad(p0, tp1, tp2);
      parts.push(`Q ${fmt(tp1.x)} ${fmt(tp1.y)} ${fmt(tp2.x)} ${fmt(tp2.y)}`);
      if (canBuildEditablePoints) {
        if (points.length > 0) {
          points[points.length - 1].outHandle = { x: fmt(tp1.x), y: fmt(tp1.y) };
        }
        points.push({ id: createId('pt'), x: fmt(tp2.x), y: fmt(tp2.y) });
      }
      lastCmd = cmd;
      lastQuadCtrl = { x: aqx, y: aqy };
      lastCubicCtrl = null;
    } else if (cmd === 'T' || cmd === 't') {
      const x = nextNum();
      const y = nextNum();

      const p0 = applyMatrix(matrix, cx, cy);
      const aqx: number =
        (lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't') && lastQuadCtrl
          ? 2 * cx - lastQuadCtrl.x
          : cx;
      const aqy: number =
        (lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't') && lastQuadCtrl
          ? 2 * cy - lastQuadCtrl.y
          : cy;
      cx = cmd === 't' ? cx + x : x;
      cy = cmd === 't' ? cy + y : y;

      const tp1 = applyMatrix(matrix, aqx, aqy);
      const tp2 = applyMatrix(matrix, cx, cy);
      sampleQuad(p0, tp1, tp2);
      parts.push(`Q ${fmt(tp1.x)} ${fmt(tp1.y)} ${fmt(tp2.x)} ${fmt(tp2.y)}`);
      if (canBuildEditablePoints) {
        if (points.length > 0) {
          points[points.length - 1].outHandle = { x: fmt(tp1.x), y: fmt(tp1.y) };
        }
        points.push({ id: createId('pt'), x: fmt(tp2.x), y: fmt(tp2.y) });
      }
      lastCmd = cmd;
      lastQuadCtrl = { x: aqx, y: aqy };
      lastCubicCtrl = null;
    } else if (cmd === 'A' || cmd === 'a') {
      const rx = nextNum();
      const ry = nextNum();
      const rot = nextNum();
      const largeArc = nextNum();
      const sweep = nextNum();
      const x = nextNum();
      const y = nextNum();
      const nx = cmd === 'a' ? cx + x : x;
      const ny = cmd === 'a' ? cy + y : y;

      const cubics = arcToCubicBeziers(cx, cy, rx, ry, rot, largeArc, sweep, nx, ny);
      let prev = applyMatrix(matrix, cx, cy);
      for (const [c1x, c1y, c2x, c2y, ex, ey] of cubics) {
        const tp1 = applyMatrix(matrix, c1x, c1y);
        const tp2 = applyMatrix(matrix, c2x, c2y);
        const tp3 = applyMatrix(matrix, ex, ey);
        sampleCubic(prev, tp1, tp2, tp3);
        parts.push(`C ${fmt(tp1.x)} ${fmt(tp1.y)} ${fmt(tp2.x)} ${fmt(tp2.y)} ${fmt(tp3.x)} ${fmt(tp3.y)}`);
        if (canBuildEditablePoints) {
          if (points.length > 0) {
            points[points.length - 1].outHandle = { x: fmt(tp1.x), y: fmt(tp1.y) };
          }
          points.push({
            id: createId('pt'),
            x: fmt(tp3.x),
            y: fmt(tp3.y),
            inHandle: { x: fmt(tp2.x), y: fmt(tp2.y) },
            smooth: true,
          });
        }
        prev = tp3;
      }
      cx = nx;
      cy = ny;
      lastCmd = cmd;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else {
      break;
    }
  }

  if (parts.length === 0 || !Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }

  // If a closed single-subpath ends with a closing point coinciding with points[0], merge its inHandle cleanly
  if (canBuildEditablePoints && closed && points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 0.5) {
      if (last.inHandle && !first.inHandle) {
        first.inHandle = last.inHandle;
      }
      points.pop();
    }
  }

  // For very dense single-subpath traced glyphs (> 40 anchors), keep canonical rawD for crisp precision & smooth performance
  const useEditablePoints = canBuildEditablePoints && subpathCount === 1 && points.length > 0 && points.length <= 40;

  return {
    d: parts.join(' '),
    bounds: {
      x: roundNum(minX),
      y: roundNum(minY),
      width: Math.max(1, roundNum(maxX - minX)),
      height: Math.max(1, roundNum(maxY - minY)),
    },
    subpathCount,
    closed,
    singleSubpathPoints: useEditablePoints ? points : null,
  };
}

function parseInlineStyle(styleAttr: string | null): Record<string, string> {
  const map: Record<string, string> = {};
  if (!styleAttr) return map;
  for (const decl of styleAttr.split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (key && val) map[key] = val;
  }
  return map;
}

function mapDashArray(raw: string | null): '' | '6 4' | '2 4' | '10 4 2 4' {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!cleaned || cleaned === 'none') return '';
  if (cleaned === '6 4' || cleaned === '2 4' || cleaned === '10 4 2 4') return cleaned;
  const nums = cleaned.split(' ').map(Number).filter((n) => !Number.isNaN(n) && n > 0);
  if (nums.length === 0) return '';
  if (nums.length >= 4) return '10 4 2 4';
  if (nums[0] <= 2.5) return '2 4';
  return '6 4';
}

function formatFriendlyName(raw: string): string {
  return raw
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Validate and parse SVG markup (full document or element snippet) into editable VectorElements */
export function parseSvgCode(svgText: string, allowFragment = false): ParseSvgResult {
  const trimmed = svgText.trim();
  if (!trimmed) {
    return { ok: true, elements: [] };
  }

  const hasRootSvg = /<svg[\s>]/i.test(trimmed);
  if (!hasRootSvg && !allowFragment) {
    return { ok: false, error: 'Root <svg> element is required.' };
  }

  const toParse = hasRootSvg ? trimmed : `<svg xmlns="http://www.w3.org/2000/svg">${trimmed}</svg>`;
  const parser = new DOMParser();
  const xml = parser.parseFromString(toParse, 'image/svg+xml');
  const parseErr = xml.querySelector('parsererror');
  if (parseErr) {
    const rawMsg = (parseErr.textContent || 'Invalid SVG XML syntax')
      .replace(/This page contains the following errors:/i, '')
      .replace(/Below is a rendering of the page up to the first error\./i, '')
      .trim()
      .split('\n')[0]
      .trim();
    return { ok: false, error: rawMsg || 'Invalid SVG XML syntax' };
  }

  const svgEl = xml.querySelector('svg');
  if (!svgEl) {
    return { ok: false, error: 'Missing <svg> root element.' };
  }

  const titleNode = Array.from(svgEl.children).find((c) => c.tagName.toLowerCase() === 'title');
  const title = titleNode?.textContent?.trim() || undefined;

  let width: number | undefined;
  let height: number | undefined;
  let vbX = 0;
  let vbY = 0;
  const vb = svgEl.getAttribute('viewBox');
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && !parts.some(Number.isNaN)) {
      vbX = parts[0];
      vbY = parts[1];
      width = Math.round(parts[2]);
      height = Math.round(parts[3]);
    }
  }
  if (!width) {
    const w = parseFloat(svgEl.getAttribute('width') || '');
    if (!Number.isNaN(w) && w > 0) width = Math.round(w);
  }
  if (!height) {
    const h = parseFloat(svgEl.getAttribute('height') || '');
    if (!Number.isNaN(h) && h > 0) height = Math.round(h);
  }

  // Index all elements with an id (including inside <defs> / <symbol>) for <use href="#...">
  const idMap = new Map<string, Element>();
  svgEl.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id');
    if (id) idMap.set(id, el);
  });

  const nonRenderingContainers = new Set([
    'defs',
    'symbol',
    'clippath',
    'mask',
    'pattern',
    'marker',
    'style',
    'title',
    'desc',
    'metadata',
    'lineargradient',
    'radialgradient',
    'filter',
  ]);

  const validCap = new Set(['butt', 'round', 'square']);
  const validJoin = new Set(['miter', 'round', 'bevel']);
  const validBlend = new Set(['normal', 'multiply', 'screen', 'overlay']);

  interface InheritedContext {
    matrix: Matrix2D;
    fill: string | null;
    stroke: string | null;
    strokeWidth: number | null;
    strokeDasharray: string | null;
    strokeLinecap: string | null;
    strokeLinejoin: string | null;
    opacity: number;
    blendMode: 'normal' | 'multiply' | 'screen' | 'overlay';
    visible: boolean;
    namePrefix: string | null;
    groupId: string | null;
    useDepth: number;
  }

  const rootMatrix: Matrix2D = [1, 0, 0, 1, -vbX, -vbY];
  const initialCtx: InheritedContext = {
    matrix: rootMatrix,
    fill: svgEl.getAttribute('fill'),
    stroke: svgEl.getAttribute('stroke'),
    strokeWidth: svgEl.getAttribute('stroke-width') ? parseFloat(svgEl.getAttribute('stroke-width')!) : null,
    strokeDasharray: svgEl.getAttribute('stroke-dasharray'),
    strokeLinecap: svgEl.getAttribute('stroke-linecap'),
    strokeLinejoin: svgEl.getAttribute('stroke-linejoin'),
    opacity: 1,
    blendMode: 'normal',
    visible: true,
    namePrefix: null,
    groupId: null,
    useDepth: 0,
  };

  let detectedBackground: string | undefined;
  const elements: VectorElement[] = [];
  const groups: LayerGroup[] = [];
  let shapeCounter = 0;

  const mergeContext = (node: Element, parent: InheritedContext, extraMatrix?: Matrix2D): InheritedContext => {
    const style = parseInlineStyle(node.getAttribute('style'));
    const nodeTransform = parseTransformList(node.getAttribute('transform'));
    let matrix = multiplyMatrix(parent.matrix, nodeTransform);
    if (extraMatrix) {
      matrix = multiplyMatrix(matrix, extraMatrix);
    }

    const rawFill = style.fill ?? node.getAttribute('fill');
    const rawStroke = style.stroke ?? node.getAttribute('stroke');
    const rawSw = style['stroke-width'] ?? node.getAttribute('stroke-width');
    const parsedSw = rawSw !== null && rawSw !== undefined ? parseFloat(rawSw) : null;
    const rawDash = style['stroke-dasharray'] ?? node.getAttribute('stroke-dasharray');
    const rawCap = style['stroke-linecap'] ?? node.getAttribute('stroke-linecap');
    const rawJoin = style['stroke-linejoin'] ?? node.getAttribute('stroke-linejoin');
    const rawOpacity = style.opacity ?? node.getAttribute('opacity');
    const nodeOpacity = rawOpacity !== null && rawOpacity !== undefined ? parseFloat(rawOpacity) : 1;
    const opacity = Number.isNaN(nodeOpacity) ? parent.opacity : Math.max(0, Math.min(1, parent.opacity * nodeOpacity));

    const rawBlend = (style['mix-blend-mode'] || '').toLowerCase();
    const blendMode = (validBlend.has(rawBlend) ? rawBlend : parent.blendMode) as InheritedContext['blendMode'];

    const visAttr = (style.visibility ?? node.getAttribute('visibility') ?? '').toLowerCase();
    const visible = visAttr === 'hidden' || visAttr === 'collapse' ? false : parent.visible;

    return {
      matrix,
      fill: rawFill !== null && rawFill !== undefined ? rawFill : parent.fill,
      stroke: rawStroke !== null && rawStroke !== undefined ? rawStroke : parent.stroke,
      strokeWidth: parsedSw !== null && !Number.isNaN(parsedSw) ? parsedSw : parent.strokeWidth,
      strokeDasharray: rawDash !== null && rawDash !== undefined ? rawDash : parent.strokeDasharray,
      strokeLinecap: rawCap !== null && rawCap !== undefined ? rawCap : parent.strokeLinecap,
      strokeLinejoin: rawJoin !== null && rawJoin !== undefined ? rawJoin : parent.strokeLinejoin,
      opacity,
      blendMode,
      visible,
      namePrefix: parent.namePrefix,
      groupId: parent.groupId,
      useDepth: parent.useDepth,
    };
  };

  const walkNode = (node: Element, parentCtx: InheritedContext) => {
    const tag = node.tagName.toLowerCase();
    if (nonRenderingContainers.has(tag)) return;

    const style = parseInlineStyle(node.getAttribute('style'));
    if ((style.display ?? node.getAttribute('display') ?? '').toLowerCase() === 'none') {
      return;
    }

    if (tag === 'g' || tag === 'a' || tag === 'switch' || tag === 'svg') {
      let extraMatrix: Matrix2D | undefined;
      if (tag === 'svg') {
        const sx = parseFloat(node.getAttribute('x') || '0') || 0;
        const sy = parseFloat(node.getAttribute('y') || '0') || 0;
        if (sx !== 0 || sy !== 0) extraMatrix = [1, 0, 0, 1, sx, sy];
      }
      const nextCtx = mergeContext(node, parentCtx, extraMatrix);
      const groupIdAttr = node.getAttribute('id') || '';
      const dataGroupName = node.getAttribute('data-group-name') || '';
      const inkscapeLabel = node.getAttribute('inkscape:label') || '';
      const isTopLevelNamedGroup =
        tag === 'g' &&
        parentCtx.groupId === null &&
        parentCtx.useDepth === 0 &&
        Boolean(dataGroupName || inkscapeLabel || groupIdAttr);

      let candidateGroup: LayerGroup | null = null;
      const beforeCount = elements.length;
      if (isTopLevelNamedGroup) {
        const gid = createId('grp');
        const label = dataGroupName || inkscapeLabel || formatFriendlyName(groupIdAttr);
        candidateGroup = {
          id: gid,
          name: label,
          visible: nextCtx.visible,
          locked: false,
          collapsed: false,
        };
        nextCtx.groupId = gid;
        // Group visibility is carried on the LayerGroup itself; keep child elements visible unless individually hidden
        nextCtx.visible = true;
      }

      if (groupIdAttr && !parentCtx.namePrefix && tag === 'g') {
        // Carry meaningful non-layer group names (like Logo_Top_Flap) into <use> children
        const isInkscapeLayer = node.getAttribute('inkscape:groupmode') === 'layer';
        if (!isInkscapeLayer && !isTopLevelNamedGroup) {
          nextCtx.namePrefix = formatFriendlyName(groupIdAttr);
        } else if (inkscapeLabel) {
          nextCtx.namePrefix = null;
        }
      }
      Array.from(node.children).forEach((child) => walkNode(child, nextCtx));
      if (candidateGroup && elements.length > beforeCount) {
        groups.push(candidateGroup);
      }
      return;
    }

    if (tag === 'use') {
      if (parentCtx.useDepth >= 12) return;
      const href =
        node.getAttribute('href') ||
        node.getAttribute('xlink:href') ||
        node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
        '';
      if (!href.startsWith('#')) return;
      const target = idMap.get(href.slice(1));
      if (!target) return;

      const ux = parseFloat(node.getAttribute('x') || '0') || 0;
      const uy = parseFloat(node.getAttribute('y') || '0') || 0;
      const useOffset: Matrix2D | undefined = ux !== 0 || uy !== 0 ? [1, 0, 0, 1, ux, uy] : undefined;
      const nextCtx = mergeContext(node, parentCtx, useOffset);
      nextCtx.useDepth = parentCtx.useDepth + 1;
      const useId = node.getAttribute('id');
      if (useId) nextCtx.namePrefix = formatFriendlyName(useId);

      // Traverse target even if target is a <symbol> or <g> inside <defs>
      const targetTag = target.tagName.toLowerCase();
      if (targetTag === 'symbol' || targetTag === 'g') {
        const targetCtx = mergeContext(target, nextCtx);
        Array.from(target.children).forEach((child) => walkNode(child, targetCtx));
      } else {
        walkNode(target, nextCtx);
      }
      return;
    }

    if (!['rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'path', 'text'].includes(tag)) {
      return;
    }

    const idx = shapeCounter++;
    const ctx = mergeContext(node, parentCtx);
    const m = ctx.matrix;
    const isIdentityRotSkew = Math.abs(m[1]) < 1e-5 && Math.abs(m[2]) < 1e-5 && m[0] > 0 && m[3] > 0;
    const scaleFactor = matrixScaleFactor(m);

    // Recognize standalone artboard background rect emitted by serializeDocumentToSvg
    if (
      hasRootSvg &&
      idx === 0 &&
      tag === 'rect' &&
      !node.getAttribute('id') &&
      !node.getAttribute('rx') &&
      !ctx.stroke &&
      isIdentityRotSkew &&
      Math.abs(m[0] - 1) < 1e-4 &&
      Math.abs(m[3] - 1) < 1e-4 &&
      (parseFloat(node.getAttribute('x') || '0') || 0) === vbX &&
      (parseFloat(node.getAttribute('y') || '0') || 0) === vbY &&
      width !== undefined &&
      height !== undefined &&
      Math.round(parseFloat(node.getAttribute('width') || '0')) === width &&
      Math.round(parseFloat(node.getAttribute('height') || '0')) === height
    ) {
      const bgFill = ctx.fill;
      if (bgFill && bgFill !== 'none') {
        detectedBackground = bgFill;
        return;
      }
    }

    const fill = ctx.fill ?? (tag === 'line' ? 'none' : '#000000');
    const stroke = ctx.stroke ?? 'none';
    const rawStrokeWidth = ctx.strokeWidth ?? (stroke !== 'none' ? 1 : 0);
    const strokeWidth = stroke !== 'none' ? roundNum(Math.max(0.25, rawStrokeWidth * scaleFactor), 2) : 0;

    const strokeDasharray = mapDashArray(ctx.strokeDasharray);
    const rawCap = (ctx.strokeLinecap || 'round').trim().toLowerCase();
    const strokeLinecap = (validCap.has(rawCap) ? rawCap : 'round') as 'butt' | 'round' | 'square';
    const rawJoin = (ctx.strokeLinejoin || 'round').trim().toLowerCase();
    const strokeLinejoin = (validJoin.has(rawJoin) ? rawJoin : 'round') as 'miter' | 'round' | 'bevel';

    const rawId = node.getAttribute('id') || '';
    const friendlyName = rawId
      ? formatFriendlyName(rawId)
      : ctx.namePrefix
        ? `${ctx.namePrefix} ${idx + 1}`
        : `${tag.charAt(0).toUpperCase() + tag.slice(1)} ${idx + 1}`;

    // Extract pure rotation when node has rotate() directly and parent is identity
    let simpleRotation = 0;
    const ownTransform = node.getAttribute('transform') || '';
    const rotMatch = ownTransform.match(/rotate\(\s*([-+]?(?:\d*\.\d+|\d+))/i);
    const parentIsTranslationOnly =
      Math.abs(parentCtx.matrix[0] - 1) < 1e-5 &&
      Math.abs(parentCtx.matrix[1]) < 1e-5 &&
      Math.abs(parentCtx.matrix[2]) < 1e-5 &&
      Math.abs(parentCtx.matrix[3] - 1) < 1e-5;
    const isSimpleOwnRotate =
      parentIsTranslationOnly && Boolean(rotMatch) && !/scale|skew|matrix|translate/i.test(ownTransform);
    if (isSimpleOwnRotate && rotMatch) {
      const deg = parseFloat(rotMatch[1]);
      if (!Number.isNaN(deg)) simpleRotation = roundNum(deg, 1);
    }

    const base = {
      id: createId(tag),
      name: friendlyName,
      rotation: simpleRotation,
      fill,
      stroke,
      strokeWidth,
      strokeDasharray,
      strokeLinecap,
      strokeLinejoin,
      opacity: ctx.opacity,
      blendMode: ctx.blendMode,
      visible: ctx.visible,
      locked: false,
      groupId: ctx.groupId,
    };

    if (tag === 'rect') {
      const x = parseFloat(node.getAttribute('x') || '0') || 0;
      const y = parseFloat(node.getAttribute('y') || '0') || 0;
      const w = parseFloat(node.getAttribute('width') || '100') || 100;
      const h = parseFloat(node.getAttribute('height') || '100') || 100;
      const rx = parseFloat(node.getAttribute('rx') || node.getAttribute('ry') || '0') || 0;
      if (isSimpleOwnRotate) {
        elements.push({
          ...base,
          type: 'rect',
          x: roundNum(x + parentCtx.matrix[4]),
          y: roundNum(y + parentCtx.matrix[5]),
          width: roundNum(w),
          height: roundNum(h),
          rx: roundNum(rx),
        });
      } else if (isIdentityRotSkew) {
        const p = applyMatrix(m, x, y);
        elements.push({
          ...base,
          type: 'rect',
          x: roundNum(p.x),
          y: roundNum(p.y),
          width: roundNum(w * m[0]),
          height: roundNum(h * m[3]),
          rx: roundNum(rx * scaleFactor),
        });
      } else {
        const corners = [
          applyMatrix(m, x, y),
          applyMatrix(m, x + w, y),
          applyMatrix(m, x + w, y + h),
          applyMatrix(m, x, y + h),
        ].map((p) => ({ id: createId('pt'), x: roundNum(p.x), y: roundNum(p.y) }));
        const bounds = computePathBounds(corners);
        elements.push({ ...base, rotation: 0, type: 'path', ...bounds, points: corners, closed: true });
      }
    } else if (tag === 'circle' || tag === 'ellipse') {
      const cx = parseFloat(node.getAttribute('cx') || '0') || 0;
      const cy = parseFloat(node.getAttribute('cy') || '0') || 0;
      const rx =
        tag === 'circle'
          ? parseFloat(node.getAttribute('r') || '40') || 40
          : parseFloat(node.getAttribute('rx') || '50') || 50;
      const ry =
        tag === 'circle' ? rx : parseFloat(node.getAttribute('ry') || '30') || 30;
      if (isSimpleOwnRotate) {
        elements.push({
          ...base,
          type: 'ellipse',
          x: roundNum(cx - rx + parentCtx.matrix[4]),
          y: roundNum(cy - ry + parentCtx.matrix[5]),
          width: roundNum(rx * 2),
          height: roundNum(ry * 2),
        });
      } else if (isIdentityRotSkew) {
        const center = applyMatrix(m, cx, cy);
        const trx = rx * m[0];
        const try_ = ry * m[3];
        elements.push({
          ...base,
          type: 'ellipse',
          x: roundNum(center.x - trx),
          y: roundNum(center.y - try_),
          width: roundNum(trx * 2),
          height: roundNum(try_ * 2),
        });
      } else {
        const kx = rx * 0.55228475;
        const ky = ry * 0.55228475;
        const rawPts: PathPoint[] = [
          { id: createId('pt'), x: cx, y: cy - ry, inHandle: { x: cx - kx, y: cy - ry }, outHandle: { x: cx + kx, y: cy - ry }, smooth: true },
          { id: createId('pt'), x: cx + rx, y: cy, inHandle: { x: cx + rx, y: cy - ky }, outHandle: { x: cx + rx, y: cy + ky }, smooth: true },
          { id: createId('pt'), x: cx, y: cy + ry, inHandle: { x: cx + kx, y: cy + ry }, outHandle: { x: cx - kx, y: cy + ry }, smooth: true },
          { id: createId('pt'), x: cx - rx, y: cy, inHandle: { x: cx - rx, y: cy + ky }, outHandle: { x: cx - rx, y: cy - ky }, smooth: true },
        ].map((pt) => {
          const p = applyMatrix(m, pt.x, pt.y);
          const ih = pt.inHandle ? applyMatrix(m, pt.inHandle.x, pt.inHandle.y) : null;
          const oh = pt.outHandle ? applyMatrix(m, pt.outHandle.x, pt.outHandle.y) : null;
          return {
            ...pt,
            x: roundNum(p.x),
            y: roundNum(p.y),
            inHandle: ih ? { x: roundNum(ih.x), y: roundNum(ih.y) } : null,
            outHandle: oh ? { x: roundNum(oh.x), y: roundNum(oh.y) } : null,
          };
        });
        const bounds = computePathBounds(rawPts);
        elements.push({ ...base, rotation: 0, type: 'path', ...bounds, points: rawPts, closed: true });
      }
    } else if (tag === 'line') {
      const rx1 = parseFloat(node.getAttribute('x1') || '0') || 0;
      const ry1 = parseFloat(node.getAttribute('y1') || '0') || 0;
      const rx2 = parseFloat(node.getAttribute('x2') || '100') || 100;
      const ry2 = parseFloat(node.getAttribute('y2') || '100') || 100;
      const p1 = applyMatrix(m, rx1, ry1);
      const p2 = applyMatrix(m, rx2, ry2);
      const x1 = roundNum(p1.x);
      const y1 = roundNum(p1.y);
      const x2 = roundNum(p2.x);
      const y2 = roundNum(p2.y);
      elements.push({
        ...base,
        rotation: 0,
        type: 'line',
        stroke: stroke === 'none' ? '#0F172A' : stroke,
        strokeWidth: strokeWidth || 2,
        x1,
        y1,
        x2,
        y2,
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.max(2, roundNum(Math.abs(x2 - x1))),
        height: Math.max(2, roundNum(Math.abs(y2 - y1))),
      } as LineElement);
    } else if (tag === 'polygon' || tag === 'polyline') {
      const rawPts = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      const pts: PathPoint[] = [];
      for (let i = 0; i + 1 < rawPts.length; i += 2) {
        if (!Number.isNaN(rawPts[i]) && !Number.isNaN(rawPts[i + 1])) {
          const tp = applyMatrix(m, rawPts[i], rawPts[i + 1]);
          pts.push({ id: createId('pt'), x: roundNum(tp.x), y: roundNum(tp.y) });
        }
      }
      if (pts.length > 0) {
        const bounds = computePathBounds(pts);
        elements.push({
          ...base,
          rotation: 0,
          type: 'path',
          ...bounds,
          points: pts,
          closed: tag === 'polygon',
        });
      }
    } else if (tag === 'path') {
      const d = node.getAttribute('d') || '';
      if (d) {
        const pathMatrix = isSimpleOwnRotate ? parentCtx.matrix : m;
        const transformed = transformAndMeasurePathD(d, pathMatrix, 2);
        if (transformed) {
          if (transformed.singleSubpathPoints) {
            elements.push({
              ...base,
              rotation: isSimpleOwnRotate ? simpleRotation : 0,
              type: 'path',
              ...transformed.bounds,
              points: transformed.singleSubpathPoints,
              closed: transformed.closed,
            });
          } else {
            elements.push({
              ...base,
              rotation: isSimpleOwnRotate ? simpleRotation : 0,
              type: 'path',
              ...transformed.bounds,
              points: [],
              closed: transformed.closed,
              rawD: transformed.d,
            });
          }
        }
      }
    } else if (tag === 'text') {
      const text = (node.textContent || '').trim();
      if (text) {
        const baseFontSize = parseFloat(style['font-size'] ?? node.getAttribute('font-size') ?? '24') || 24;
        const fontSize = roundNum(Math.max(6, baseFontSize * scaleFactor), 1);
        const rawFamily = (style['font-family'] ?? node.getAttribute('font-family') ?? 'Plus Jakarta Sans')
          .split(',')[0]
          .replace(/['"]/g, '')
          .trim();
        const rawWeight = parseInt(style['font-weight'] ?? node.getAttribute('font-weight') ?? '600', 10);
        const fontWeight = (
          [400, 500, 600, 700].includes(rawWeight) ? rawWeight : 600
        ) as 400 | 500 | 600 | 700;
        const anchor = (style['text-anchor'] ?? node.getAttribute('text-anchor') ?? 'start').trim();
        const textAlign: 'left' | 'center' | 'right' =
          anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
        const letterSpacing = roundNum(
          (parseFloat(style['letter-spacing'] ?? node.getAttribute('letter-spacing') ?? '0') || 0) * scaleFactor,
          2
        );
        const estWidth = Math.max(40, Math.round(text.length * fontSize * 0.6));
        const rawX = parseFloat(node.getAttribute('x') || '0') || 0;
        const rawY = parseFloat(node.getAttribute('y') || '0') || 0;
        const pt = isSimpleOwnRotate
          ? { x: rawX + parentCtx.matrix[4], y: rawY + parentCtx.matrix[5] }
          : applyMatrix(m, rawX, rawY);
        const x =
          textAlign === 'center' ? pt.x - estWidth / 2 : textAlign === 'right' ? pt.x - estWidth : pt.x;
        const y = pt.y - fontSize * 0.88;
        elements.push({
          ...base,
          type: 'text',
          x: roundNum(x),
          y: roundNum(y),
          width: estWidth,
          height: Math.round(fontSize * 1.35),
          text,
          fontSize,
          fontFamily: rawFamily || 'Plus Jakarta Sans',
          fontWeight,
          textAlign,
          letterSpacing,
        });
      }
    }
  };

  Array.from(svgEl.children).forEach((child) => walkNode(child, initialCtx));

  return {
    ok: true,
    title,
    width,
    height,
    background: detectedBackground,
    elements,
    groups: groups.length > 0 ? groups : undefined,
  };
}

/** Import external SVG markup into editable VectorElements */
export function importSvgMarkup(svgText: string): {
  title?: string;
  width?: number;
  height?: number;
  background?: string;
  elements: VectorElement[];
  groups?: LayerGroup[];
} {
  const result = parseSvgCode(svgText, false);
  if (!result.ok) return { elements: [] };
  return {
    title: result.title,
    width: result.width,
    height: result.height,
    background: result.background,
    elements: result.elements,
    groups: result.groups,
  };
}

/** Rotate a point around a center by angleDeg */
export function rotatePoint(pt: Vec2, center: Vec2, angleDeg: number): Vec2 {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - center.x;
  const dy = pt.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}
