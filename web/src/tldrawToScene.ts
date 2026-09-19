import {
  Editor,
  getArrowBindings,
  renderPlaintextFromRichText,
  type TLArrowShape,
  type TLShape,
} from "tldraw";

export type SceneNode = {
  id: string;
  kind?: string;
  label: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
};
export type SceneEdge = { from: string; to: string; label?: string };
export type Pointing = { id: string; kind: string; label: string };
export type Scene = {
  nodes: SceneNode[];
  edges: SceneEdge[];
  pointing?: Pointing | null;
};

const MAX_NODES = 80;
const NODE_TYPES = new Set([
  "geo",
  "text",
  "note",
  "draw",
  "line",
  "highlight",
  "frame",
]);

function shapeLabel(editor: Editor, shape: TLShape): string | null {
  const props = shape.props as Record<string, unknown>;
  if (props.richText) {
    const text = renderPlaintextFromRichText(
      editor,
      props.richText as Parameters<typeof renderPlaintextFromRichText>[1],
    ).trim();
    if (text) return text;
  }
  if (typeof props.text === "string" && props.text.trim()) {
    return props.text.trim();
  }
  return null;
}

function kindOf(shape: TLShape): string {
  if (shape.type === "geo") {
    return (shape.props as { geo?: string }).geo ?? "geo";
  }
  return shape.type;
}

export function emptyScene(): Scene {
  return { nodes: [], edges: [] };
}

export function pointingAt(editor: Editor): Pointing | null {
  const hovered = editor.getHoveredShape();
  const shape =
    hovered ??
    editor.getShapeAtPoint(editor.inputs.currentPagePoint, {
      hitInside: true,
      hitLabels: true,
      margin: 8,
    });
  if (!shape) return null;
  if (editor.isShapeOfType<TLArrowShape>(shape, "arrow")) {
    const bindings = getArrowBindings(editor, shape);
    const from = bindings.start?.toId ? editor.getShape(bindings.start.toId) : undefined;
    const to = bindings.end?.toId ? editor.getShape(bindings.end.toId) : undefined;
    const fromLabel = from ? (shapeLabel(editor, from) ?? kindOf(from)) : "?";
    const toLabel = to ? (shapeLabel(editor, to) ?? kindOf(to)) : "?";
    const arrowLabel = shapeLabel(editor, shape);
    return {
      id: shape.id,
      kind: "arrow",
      label: arrowLabel ? `${arrowLabel} (${fromLabel} → ${toLabel})` : `${fromLabel} → ${toLabel}`,
    };
  }
  const kind = kindOf(shape);
  return {
    id: shape.id,
    kind,
    label: shapeLabel(editor, shape) ?? kind,
  };
}

export function formatPointing(p: Pointing): string {
  return `${p.label} [${p.kind}]`;
}

export function tldrawToScene(
  editor: Editor,
  lastEdited: Map<string, number>,
): Scene {
  const shapes = editor.getCurrentPageShapes();
  const nodeShapes = shapes.filter((s) => NODE_TYPES.has(s.type));

  const ranked = [...nodeShapes].sort((a, b) => {
    const ta = lastEdited.get(a.id) ?? 0;
    const tb = lastEdited.get(b.id) ?? 0;
    return tb - ta;
  });
  const kept = ranked.slice(0, MAX_NODES);
  const keptIds = new Set(kept.map((s) => s.id));

  const nodes: SceneNode[] = kept.map((shape) => {
    const kind = kindOf(shape);
    const text = shapeLabel(editor, shape);
    const bounds = editor.getShapePageBounds(shape);
    return {
      id: shape.id,
      kind,
      label: text ?? kind,
      ...(bounds
        ? {
            x: Math.round(bounds.x),
            y: Math.round(bounds.y),
            w: Math.round(bounds.w),
            h: Math.round(bounds.h),
          }
        : {}),
    };
  });

  const edges: SceneEdge[] = [];
  for (const shape of shapes) {
    if (!editor.isShapeOfType<TLArrowShape>(shape, "arrow")) continue;
    const bindings = getArrowBindings(editor, shape);
    const from = bindings.start?.toId;
    const to = bindings.end?.toId;
    if (!from || !to) continue;
    if (!keptIds.has(from) || !keptIds.has(to)) continue;
    const label = shapeLabel(editor, shape);
    edges.push({
      from,
      to,
      ...(label ? { label } : {}),
    });
  }

  return { nodes, edges };
}
