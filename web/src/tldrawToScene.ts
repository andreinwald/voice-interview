import {
  Editor,
  getArrowBindings,
  renderPlaintextFromRichText,
  type TLArrowShape,
  type TLShape,
} from "tldraw";

export type SceneNode = { id: string; kind?: string; label: string };
export type SceneEdge = { from: string; to: string; label?: string };
export type Scene = { nodes: SceneNode[]; edges: SceneEdge[] };

const MAX_NODES = 80;
const UNLABELED = "(unlabeled)";

function shapeLabel(editor: Editor, shape: TLShape): string {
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
  return UNLABELED;
}

function kindOf(shape: TLShape): string | undefined {
  if (shape.type === "geo") {
    const geo = (shape.props as { geo?: string }).geo;
    return geo ?? "geo";
  }
  return shape.type;
}

export function tldrawToScene(
  editor: Editor,
  lastEdited: Map<string, number>,
): Scene {
  const shapes = editor.getCurrentPageShapes();
  const nodeShapes = shapes.filter(
    (s) => s.type === "geo" || s.type === "text" || s.type === "note",
  );

  const ranked = [...nodeShapes].sort((a, b) => {
    const ta = lastEdited.get(a.id) ?? 0;
    const tb = lastEdited.get(b.id) ?? 0;
    return tb - ta;
  });
  const kept = ranked.slice(0, MAX_NODES);
  const keptIds = new Set(kept.map((s) => s.id));

  const nodes: SceneNode[] = kept.map((shape) => ({
    id: shape.id,
    kind: kindOf(shape),
    label: shapeLabel(editor, shape),
  }));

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
      ...(label !== UNLABELED ? { label } : {}),
    });
  }

  return { nodes, edges };
}
