import { useEffect, useRef, useState } from "react";
import { Tldraw, type Editor } from "tldraw";
import "tldraw/tldraw.css";
import { DrawHelp } from "./DrawHelp";
import { useLive } from "./useLive";
import {
  cloneJson,
  DEFAULT_REMAINING,
  loadInterview,
  resetInterview,
  saveInterview,
  type InterviewPhase,
  type StoredInterview,
} from "./interviewIdb";
import { buildResumeBrief } from "./resumeBrief";
import { emptyScene, pointingAt, tldrawToScene, type Pointing } from "./tldrawToScene";
import { useSceneSync } from "./useSceneSync";

const QUESTION = "Design a URL shortener for 100M new links/day.";

function formatTime(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60);
  const s = Math.max(0, seconds) % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function phaseOf(ended: boolean, status: string): InterviewPhase {
  if (ended) return "ended";
  if (status === "idle" || status === "error") return "idle";
  return "active";
}

export function App() {
  const [boot, setBoot] = useState<StoredInterview | null>(null);

  useEffect(() => {
    void loadInterview().then(setBoot);
  }, []);

  if (!boot) {
    return (
      <div className="app">
        <p className="meta" style={{ padding: 16 }}>
          Loading interview…
        </p>
      </div>
    );
  }

  return <InterviewApp boot={boot} />;
}

function InterviewApp({ boot }: { boot: StoredInterview }) {
  const [roomId, setRoomId] = useState(boot.id);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [remaining, setRemaining] = useState(boot.remaining || DEFAULT_REMAINING);
  const [ended, setEnded] = useState(boot.phase === "ended");
  const [judging, setJudging] = useState(false);
  const [judgement, setJudgement] = useState(boot.judgement);
  const [judgementError, setJudgementError] = useState<string | null>(boot.judgementError);
  const [drawRev, setDrawRev] = useState(0);
  const judgementReq = useRef(0);
  const endingRef = useRef(false);
  const persistReady = useRef(!boot.drawing);
  const saveGen = useRef(0);
  const hoverRef = useRef<Pointing | null>(null);
  const [pointing, setPointing] = useState<Pointing | null>(null);
  const transcriptRef = useRef<HTMLOListElement | null>(null);
  const stickTranscript = useRef(true);

  const { status, error, lines, resuming, start, hangup, pauseTalk } = useLive(
    () => {
      const scene = editor ? tldrawToScene(editor, new Map()) : emptyScene();
      return pointing ? { ...scene, pointing } : scene;
    },
    roomId,
    {
      lines: boot.lines,
      status: boot.phase === "active" ? "paused" : "idle",
    },
    {
      getPointing: () => {
        if (editor) hoverRef.current = pointingAt(editor);
        return hoverRef.current;
      },
      onPointing: setPointing,
    },
  );
  const paused = status === "paused";
  const inSession = status === "live" || status === "connecting" || paused;
  const canToggleTalk = (status === "live" || paused) && !ended && !resuming;

  useSceneSync(editor, roomId, status === "live" || paused, setSyncedAt, pointing);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el || !stickTranscript.current) return;
    el.scrollTop = el.scrollHeight;
  }, [lines]);

  useEffect(() => {
    if (!editor) return;
    const track = () => {
      hoverRef.current = pointingAt(editor);
    };
    const container = editor.getContainer();
    container.addEventListener("pointermove", track);
    return () => container.removeEventListener("pointermove", track);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    return editor.store.listen(
      () => {
        setDrawRev((n) => n + 1);
      },
      { scope: "document" },
    );
  }, [editor]);

  useEffect(() => {
    if (!persistReady.current) return;
    const gen = saveGen.current;
    const handle = window.setTimeout(() => {
      if (gen !== saveGen.current) return;
      void saveInterview({
        id: roomId,
        remaining,
        phase: phaseOf(ended, status),
        lines,
        judgement,
        judgementError,
        drawing: editor ? cloneJson(editor.getSnapshot()) : null,
        updatedAt: Date.now(),
      });
    }, 350);
    return () => window.clearTimeout(handle);
  }, [roomId, remaining, ended, status, lines, judgement, judgementError, editor, drawRev]);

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
    const elapsedSec = Math.max(0, DEFAULT_REMAINING - remaining);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, status, ended]);

  const startAgain = async () => {
    hangup();
    judgementReq.current += 1;
    endingRef.current = false;
    saveGen.current += 1;
    persistReady.current = true;
    const next = await resetInterview();
    setEnded(false);
    setJudging(false);
    setJudgement(null);
    setJudgementError(null);
    setSyncedAt(null);
    setRemaining(DEFAULT_REMAINING);
    setEditor(null);
    setPointing(null);
    hoverRef.current = null;
    setRoomId(next.id);
    await start(next.id);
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
        <Tldraw
          key={roomId}
          onMount={(next) => {
            setEditor(next);
            if (boot.drawing && boot.id === roomId && !persistReady.current) {
              try {
                next.loadSnapshot(boot.drawing as Parameters<Editor["loadSnapshot"]>[0]);
              } catch (err) {
                console.error("restore drawing failed", err);
              }
            }
            persistReady.current = true;
            setDrawRev((n) => n + 1);
          }}
        />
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
                setRemaining(DEFAULT_REMAINING);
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
        <div className="transcript-wrap">
          <h1>Transcript</h1>
          <ol
            className="transcript"
            ref={transcriptRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickTranscript.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            }}
          >
            {lines.length === 0 ? (
              <li className="transcript-empty">Conversation will appear here.</li>
            ) : (
              lines.map((line, i) => (
                <li key={`${i}-${line}`}>{line}</li>
              ))
            )}
          </ol>
        </div>
        <p className="meta">Headphones recommended. Local {roomId}</p>
      </aside>
    </div>
  );
}
