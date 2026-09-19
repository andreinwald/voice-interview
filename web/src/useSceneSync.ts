import { useCallback, useEffect, useRef } from "react";
import type { Editor } from "tldraw";
import { tldrawToScene, type Pointing } from "./tldrawToScene";

const DEBOUNCE_MS = 250;

export function useSceneSync(
  editor: Editor | null,
  roomId: string,
  enabled: boolean,
  onSynced: (at: Date) => void,
  pointing: Pointing | null,
) {
  const lastEdited = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const putScene = useCallback(async () => {
    if (!editor) return;
    const scene = tldrawToScene(editor, lastEdited.current);
    const res = await fetch(`/scene/${encodeURIComponent(roomId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pointing ? { ...scene, pointing } : scene),
    });
    if (res.ok) onSynced(new Date());
  }, [editor, onSynced, pointing, roomId]);

  useEffect(() => {
    if (!editor) return;

    const unsub = editor.store.listen(
      (entry) => {
        const now = Date.now();
        for (const change of Object.values(entry.changes.added)) {
          if (change && typeof change === "object" && "typeName" in change) {
            const rec = change as { typeName?: string; id?: string };
            if (rec.typeName === "shape" && rec.id) lastEdited.current.set(rec.id, now);
          }
        }
        for (const [, next] of Object.values(entry.changes.updated)) {
          if (next && typeof next === "object" && "typeName" in next) {
            const rec = next as { typeName?: string; id?: string };
            if (rec.typeName === "shape" && rec.id) lastEdited.current.set(rec.id, now);
          }
        }
        if (!enabled) return;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          void putScene();
        }, DEBOUNCE_MS);
      },
      { source: "user", scope: "document" },
    );

    return () => {
      unsub();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [editor, enabled, putScene]);

  useEffect(() => {
    if (!enabled || !editor) return;
    void putScene();
  }, [enabled, editor, putScene]);

  return { putScene };
}
