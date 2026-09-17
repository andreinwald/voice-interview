import { useEffect, useMemo, useState } from "react";
import { Tldraw, type Editor } from "tldraw";
import "tldraw/tldraw.css";
import { DrawHelp } from "./DrawHelp";
import { getRoomId, useLive } from "./useLive";
import { emptyScene, tldrawToScene } from "./tldrawToScene";
import { useSceneSync } from "./useSceneSync";

const QUESTION = "Design a URL shortener for 100M new links/day.";
const DURATION_SEC = 35 * 60;

function formatTime(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60);
  const s = Math.max(0, seconds) % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function App() {
  const roomId = useMemo(() => getRoomId(), []);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [remaining, setRemaining] = useState(DURATION_SEC);
  const { status, error, lines, start, hangup } = useLive(() =>
    editor ? tldrawToScene(editor, new Map()) : emptyScene(),
  );
  const live = status === "live" || status === "connecting";

  useSceneSync(editor, roomId, live, setSyncedAt);

  useEffect(() => {
    if (status !== "live") return;
    setRemaining(DURATION_SEC);
    const t = setInterval(() => setRemaining((n) => n - 1), 1000);
    return () => clearInterval(t);
  }, [status]);

  return (
    <div className="app">
      <div className="board">
        <Tldraw onMount={setEditor} />
        <DrawHelp editor={editor} question={QUESTION} />
      </div>
      <aside className="rail">
        <div>
          <h1>Question</h1>
          <p className="question">{QUESTION}</p>
        </div>
        <div>
          <h1>Timer</h1>
          <div className="timer">{formatTime(remaining)}</div>
        </div>
        <div className="status">
          <h1>Status</h1>
          {status}
        </div>
        <div className="actions">
          <button type="button" onClick={() => void start()} disabled={live}>
            Start interview
          </button>
          <button
            type="button"
            className="secondary"
            onClick={hangup}
            disabled={status === "idle"}
          >
            Hang up
          </button>
        </div>
        {error ? <div className="error">{error}</div> : null}
        <div className="sync">
          board synced{" "}
          {syncedAt ? syncedAt.toLocaleTimeString() : "—"}
        </div>
        {lines.length > 0 ? (
          <div>
            <h1>Transcript</h1>
            <ol className="transcript">
              {lines.map((line, i) => (
                <li key={`${i}-${line}`}>{line}</li>
              ))}
            </ol>
          </div>
        ) : null}
        <p className="meta">Headphones recommended. Room {roomId.slice(0, 8)}</p>
      </aside>
    </div>
  );
}
