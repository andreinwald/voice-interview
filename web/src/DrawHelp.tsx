import { useState } from "react";
import type { Editor } from "tldraw";
import { applyDrawHelp, captureBoardPng } from "./applyDrawHelp";
import { emptyScene, tldrawToScene } from "./tldrawToScene";

type Props = {
  editor: Editor | null;
  question: string;
};

export function DrawHelp({ editor, question }: Props) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const submit = async () => {
    if (!editor || !prompt.trim() || busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const scene = tldrawToScene(editor, new Map());
      const image = await captureBoardPng(editor);
      const res = await fetch("/draw-help", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          question,
          scene: scene.nodes.length || scene.edges.length ? scene : emptyScene(),
          ...(image ? { image } : {}),
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || `Draw help failed (${res.status})`);
      }
      const help = JSON.parse(text) as {
        note: string;
        nodes: Parameters<typeof applyDrawHelp>[1]["nodes"];
        edges: Parameters<typeof applyDrawHelp>[1]["edges"];
      };
      const added = applyDrawHelp(editor, help);
      if (!added) {
        throw new Error("The model returned shapes that could not be placed");
      }
      setNote(help.note || `Added ${added} item${added === 1 ? "" : "s"}`);
      setPrompt("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="draw-help">
      {open ? (
        <form
          className="draw-help-panel"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label htmlFor="draw-help-prompt">Help me draw</label>
          <textarea
            id="draw-help-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. add a cache in front of the DB and an arrow from the API"
            rows={4}
            disabled={busy}
          />
          {note ? <div className="draw-help-note">{note}</div> : null}
          {error ? <div className="error">{error}</div> : null}
          <div className="draw-help-actions">
            <button type="submit" disabled={busy || !editor || !prompt.trim()}>
              {busy ? "Drawing…" : "Add to board"}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setOpen(false)}
              disabled={busy}
            >
              Close
            </button>
          </div>
        </form>
      ) : null}
      <button
        type="button"
        className="draw-help-fab"
        onClick={() => {
          setOpen((v) => !v);
          setError(null);
        }}
      >
        Help me draw
      </button>
    </div>
  );
}
