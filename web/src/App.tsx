import { useEffect, useRef, useState } from "react";
import { Tldraw, type Editor } from "tldraw";
import "tldraw/tldraw.css";
import { DrawHelp } from "./DrawHelp";
import { getRoomId, resetRoomId, useLive } from "./useLive";
import { buildResumeBrief } from "./resumeBrief";
import { emptyScene, tldrawToScene } from "./tldrawToScene";
import { useSceneSync } from "./useSceneSync";

const QUESTION = "Design a URL shortener for 100M new links/day.";
const DURATION_SEC = 35 * 60;

function formatTime(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60);
  const s = Math.max(0, seconds) % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function clearBoard(editor: Editor | null) {
  if (!editor) return;
  const ids = [...editor.getCurrentPageShapeIds()];
  if (ids.length) editor.deleteShapes(ids);
}

export function App() {
  const [roomId, setRoomId] = useState(() => getRoomId());
  const [editor, setEditor] = useState<Editor | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [remaining, setRemaining] = useState(DURATION_SEC);
  const [ended, setEnded] = useState(false);
  const [judging, setJudging] = useState(false);
  const [judgement, setJudgement] = useState<{ score: number; verdict: string } | null>(
    null,
  );
  const [judgementError, setJudgementError] = useState<string | null>(null);
  const judgementReq = useRef(0);
  const endingRef = useRef(false);
  const { status, error, lines, resuming, start, hangup, pauseTalk } = useLive(
    () => (editor ? tldrawToScene(editor, new Map()) : emptyScene()),
    roomId,
  );
  const paused = status === "paused";
  const inSession = status === "live" || status === "connecting" || paused;
  const canToggleTalk = (status === "live" || paused) && !ended && !resuming;

  useSceneSync(editor, roomId, status === "live" || paused, setSyncedAt);

  useEffect(() => {
    if (status !== "live" || ended) return;
    const t = setInterval(() => setRemaining((n) => n - 1), 1000);
    return () => clearInterval(t);
  }, [status, ended]);

  const endInterview = async () => {
    if (ended || judging || endingRef.current) return;
    if (status === "connecting") {
      hangup();
      return;
    }
    if (status !== "live" && status !== "paused") {
      hangup();
      return;
    }
    endingRef.current = true;
    const elapsedSec = Math.max(0, DURATION_SEC - remaining);
    const scene = editor ? tldrawToScene(editor, new Map()) : emptyScene();
    const transcript = lines.join("\n");
    hangup();
    setEnded(true);
    setJudging(true);
    setJudgement(null);
    setJudgementError(null);
    const reqId = ++judgementReq.current;
    try {
      const res = await fetch("/judgement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: QUESTION,
          transcript,
          scene,
          elapsedSec,
        }),
      });
      const text = await res.text();
      if (reqId !== judgementReq.current) return;
      if (!res.ok) throw new Error(text || `Judgement failed (${res.status})`);
      setJudgement(JSON.parse(text) as { score: number; verdict: string });
    } catch (err) {
      if (reqId !== judgementReq.current) return;
      setJudgementError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === judgementReq.current) setJudging(false);
    }
  };

  useEffect(() => {
    if (status === "live" && remaining <= 0 && !ended) {
      void endInterview();
    }
    // endInterview closes over remaining/lines; only auto-fire on the zero tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, status, ended]);

  const startAgain = async () => {
    hangup();
    judgementReq.current += 1;
    endingRef.current = false;
    setEnded(false);
    setJudging(false);
    setJudgement(null);
    setJudgementError(null);
    setSyncedAt(null);
    setRemaining(DURATION_SEC);
    clearBoard(editor);
    const next = resetRoomId();
    setRoomId(next);
    await start(next);
  };

  const toggleTalk = () => {
    if (paused) {
      const scene = editor ? tldrawToScene(editor, new Map()) : emptyScene();
      void start({
        keepTranscript: true,
        resume: buildResumeBrief(scene, lines),
      });
      return;
    }
    if (status === "live") pauseTalk();
  };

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
          {ended ? "ended" : paused ? "paused" : status}
        </div>
        <div className="actions">
          {ended ? (
            <button type="button" onClick={() => void startAgain()}>
              Start again
            </button>
          ) : inSession ? (
            <button
              type="button"
              onClick={() => void endInterview()}
              disabled={judging}
            >
              End interview
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEnded(false);
                setJudgement(null);
                setJudgementError(null);
                setRemaining(DURATION_SEC);
                void start();
              }}
            >
              Start interview
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={toggleTalk}
            disabled={!canToggleTalk}
          >
            {paused || resuming ? "Continue talk" : "Pause talk"}
          </button>
        </div>
        {error ? <div className="error">{error}</div> : null}
        {judging ? <div className="sync">Writing judgement…</div> : null}
        {ended && judgementError ? <div className="error">{judgementError}</div> : null}
        {ended && judgement ? (
          <div>
            <h1>Judgement</h1>
            <div className="timer score">{judgement.score}/10</div>
            <p className="question">{judgement.verdict}</p>
          </div>
        ) : null}
        <div className="sync">
          board synced {syncedAt ? syncedAt.toLocaleTimeString() : "—"}
        </div>
        {lines.length > 0 ? (
          <div>
            <h1>Transcript</h1>
            <ol className="transcript">
              {lines.slice(-8).map((line, i) => (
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
