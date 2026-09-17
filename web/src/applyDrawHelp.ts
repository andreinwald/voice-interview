import {
  createBindingId,
  createShapeId,
  toRichText,
  type Editor,
  type TLShapeId,
} from "tldraw";

export type DrawHelpNode = {
  id: string;
  kind: "rectangle" | "ellipse" | "diamond" | "text";
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type DrawHelpEdge = { from: string; to: string; label?: string };

export type DrawHelpResult = {
  note: string;
  nodes: DrawHelpNode[];
  edges: DrawHelpEdge[];
};

function asShapeId(id: string): TLShapeId {
  return (id.startsWith("shape:") ? id : `shape:${id}`) as TLShapeId;
}

function resolveId(editor: Editor, raw: string, created: Map<string, TLShapeId>): TLShapeId | null {
  const mapped = created.get(raw);
  if (mapped && editor.getShape(mapped)) return mapped;
  const direct = asShapeId(raw);
  if (editor.getShape(direct)) return direct;
  if (editor.getShape(raw as TLShapeId)) return raw as TLShapeId;
  return null;
}

export function applyDrawHelp(editor: Editor, help: DrawHelpResult): number {
  const created = new Map<string, TLShapeId>();
  let added = 0;

  editor.run(() => {
    for (const node of help.nodes) {
      if (resolveId(editor, node.id, created)) continue;
      const id = createShapeId();
      created.set(node.id, id);
      const label = node.label || node.kind;
      if (node.kind === "text") {
        editor.createShape({
          id,
          type: "text",
          x: node.x,
          y: node.y,
          props: {
            richText: toRichText(label),
            autoSize: true,
          },
        });
      } else {
        editor.createShape({
          id,
          type: "geo",
          x: node.x,
          y: node.y,
          props: {
            geo: node.kind,
            w: node.w,
            h: node.h,
            richText: toRichText(label),
          },
        });
      }
      added += 1;
    }

    for (const edge of help.edges) {
      const from = resolveId(editor, edge.from, created);
      const to = resolveId(editor, edge.to, created);
      if (!from || !to || from === to) continue;
      const fromBounds = editor.getShapePageBounds(from);
      const toBounds = editor.getShapePageBounds(to);
      if (!fromBounds || !toBounds) continue;
      const arrowId = createShapeId();
      editor.createShape({
        id: arrowId,
        type: "arrow",
        x: 0,
        y: 0,
        props: {
          start: { x: fromBounds.midX, y: fromBounds.midY },
          end: { x: toBounds.midX, y: toBounds.midY },
          ...(edge.label ? { richText: toRichText(edge.label) } : {}),
        },
      });
      editor.createBinding({
        id: createBindingId(),
        type: "arrow",
        fromId: arrowId,
        toId: from,
        props: {
          terminal: "start",
          normalizedAnchor: { x: 0.5, y: 0.5 },
          isExact: false,
          isPrecise: false,
        },
      });
      editor.createBinding({
        id: createBindingId(),
        type: "arrow",
        fromId: arrowId,
        toId: to,
        props: {
          terminal: "end",
          normalizedAnchor: { x: 0.5, y: 0.5 },
          isExact: false,
          isPrecise: false,
        },
      });
      added += 1;
    }
  });

  return added;
}

export async function captureBoardPng(editor: Editor): Promise<string | null> {
  try {
    const ids = [...editor.getCurrentPageShapeIds()];
    if (ids.length === 0) return null;
    const result = await editor.toImage(ids, {
      format: "png",
      background: true,
      pixelRatio: 1,
      padding: 32,
    });
    if (!result?.blob || result.blob.size > 700_000) return null;
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(result.blob);
    });
  } catch {
    return null;
  }
}
