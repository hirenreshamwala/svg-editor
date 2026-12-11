export type ToolType =
  | 'select'
  | 'node'
  | 'pen'
  | 'curve'
  | 'pencil'
  | 'rect'
  | 'ellipse'
  | 'polygon'
  | 'line'
  | 'text'
  | 'hand';

export type ElementType = 'rect' | 'ellipse' | 'line' | 'polygon' | 'path' | 'text';

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay';
export type StrokeLinecap = 'butt' | 'round' | 'square';
export type StrokeLinejoin = 'miter' | 'round' | 'bevel';
export type DashPattern = '' | '6 4' | '2 4' | '10 4 2 4';

export interface Vec2 {
  x: number;
  y: number;
}

export interface PathPoint {
  id: string;
  x: number;
  y: number;
  inHandle?: Vec2 | null;
  outHandle?: Vec2 | null;
  smooth?: boolean;
}

export interface BaseElement {
  id: string;
  type: ElementType;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeDasharray: DashPattern;
  strokeLinecap: StrokeLinecap;
  strokeLinejoin: StrokeLinejoin;
  opacity: number;
  blendMode: BlendMode;
  visible: boolean;
  locked: boolean;
  groupId?: string | null;
}

export interface LayerGroup {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  collapsed?: boolean;
}

export interface RectElement extends BaseElement {
  type: 'rect';
  rx: number;
}

export interface EllipseElement extends BaseElement {
  type: 'ellipse';
}

export interface LineElement extends BaseElement {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PolygonElement extends BaseElement {
  type: 'polygon';
  sides: number;
  isStar: boolean;
  innerRadiusRatio: number;
}

export interface PathElement extends BaseElement {
  type: 'path';
  points: PathPoint[];
  closed: boolean;
  rawD?: string;
}

export interface TextElement extends BaseElement {
  type: 'text';
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: 400 | 500 | 600 | 700;
  textAlign: 'left' | 'center' | 'right';
  letterSpacing: number;
}

export type VectorElement =
  | RectElement
  | EllipseElement
  | LineElement
  | PolygonElement
  | PathElement
  | TextElement;

export interface VectorDocument {
  id: string;
  name: string;
  width: number;
  height: number;
  background: string; // hex color or 'transparent'
  elements: VectorElement[];
  groups?: LayerGroup[];
  version: number;
}

export interface Collaborator {
  id: string;
  name: string;
  color: string;
  cursor: Vec2 | null;
  selectedIds: string[];
}

export interface ElementPatch {
  id: string;
  patch: Partial<VectorElement>;
}

export type ClientToServerMessage =
  | { type: 'join'; roomId: string; user: { id: string; name: string; color: string } }
  | { type: 'element:create'; element: VectorElement }
  | { type: 'element:update'; id: string; patch: Partial<VectorElement> }
  | { type: 'elements:batch_update'; patches: ElementPatch[] }
  | { type: 'element:delete'; ids: string[] }
  | { type: 'elements:reorder'; orderedIds: string[] }
  | { type: 'doc:update'; patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>> }
  | { type: 'doc:replace'; doc: VectorDocument }
  | { type: 'presence:cursor'; cursor: Vec2 | null }
  | { type: 'presence:selection'; selectedIds: string[] }
  | { type: 'user:update'; name: string; color: string };

export type ServerToClientMessage =
  | { type: 'room:init'; roomId: string; doc: VectorDocument; users: Collaborator[] }
  | { type: 'user:joined'; user: Collaborator }
  | { type: 'user:left'; userId: string }
  | { type: 'user:updated'; user: Collaborator }
  | { type: 'element:created'; element: VectorElement; senderId: string; version: number }
  | { type: 'element:updated'; id: string; patch: Partial<VectorElement>; senderId: string; version: number }
  | { type: 'elements:batch_updated'; patches: ElementPatch[]; senderId: string; version: number }
  | { type: 'element:deleted'; ids: string[]; senderId: string; version: number }
  | { type: 'elements:reordered'; orderedIds: string[]; senderId: string; version: number }
  | { type: 'doc:updated'; patch: Partial<Pick<VectorDocument, 'name' | 'width' | 'height' | 'background'>>; senderId: string; version: number }
  | { type: 'doc:replaced'; doc: VectorDocument; senderId: string }
  | { type: 'presence:cursor'; userId: string; cursor: Vec2 | null }
  | { type: 'presence:selection'; userId: string; selectedIds: string[] };
