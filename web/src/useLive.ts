import { useCallback, useRef, useState, type MutableRefObject } from "react";
import type { Scene } from "./tldrawToScene";

export type LiveStatus = "idle" | "connecting" | "live" | "error";

type UseLive = {
  status: LiveStatus;
  error: string | null;
  lines: string[];
  start: () => Promise<void>;
  hangup: () => void;
};

function roomId(): string {
  const key = "voice-interview-room";
  const existing = sessionStorage.getItem(key);
  if (existing) return existing;
  const id = crypto.randomUUID();
  sessionStorage.setItem(key, id);
  return id;
}

export function getRoomId(): string {
  return roomId();
}

async function acquireMicStream(
  silentCtxRef: MutableRefObject<AudioContext | null>,
): Promise<MediaStream> {
  if (navigator.mediaDevices?.getUserMedia) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      /* VM / denied / no hardware — fall back to a silent track */
    }
  }

  const ctx = new AudioContext();
  silentCtxRef.current = ctx;
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain);
  gain.connect(dest);
  osc.start();
  return dest.stream;
}

export function useLive(getScene: () => Scene): UseLive {
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const silentCtxRef = useRef<AudioContext | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const getSceneRef = useRef(getScene);
  getSceneRef.current = getScene;
  const seenCallIds = useRef(new Set<string>());

  const cleanup = useCallback(() => {
    dcRef.current?.close();
    dcRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    void silentCtxRef.current?.close();
    silentCtxRef.current = null;
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
  }, []);

  const hangup = useCallback(() => {
    const dc = dcRef.current;
    if (dc && dc.readyState === "open") {
      try {
        dc.send(JSON.stringify({ type: "session.close" }));
      } catch {
        /* ignore */
      }
    }
    cleanup();
    seenCallIds.current.clear();
    setStatus("idle");
  }, [cleanup]);

  const start = useCallback(async () => {
    setError(null);
    setStatus("connecting");
    setLines([]);
    seenCallIds.current.clear();
    cleanup();

    const audioEl = audioRef.current ?? new Audio();
    audioEl.autoplay = true;
    audioRef.current = audioEl;
    void audioEl.play().catch(() => undefined);

    try {
      const pc = new RTCPeerConnection();
      pcRef.current = pc;

      pc.addEventListener("track", (event) => {
        audioEl.srcObject = new MediaStream([event.track]);
        void audioEl.play().catch(() => undefined);
      });

      const mic = await acquireMicStream(silentCtxRef);
      micRef.current = mic;
      for (const track of mic.getAudioTracks()) {
        pc.addTrack(track, mic);
      }

      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.addEventListener("message", ({ data }) => {
        let event: unknown;
        try {
          event = JSON.parse(String(data));
        } catch {
          return;
        }
        const rec = event && typeof event === "object" ? (event as Record<string, unknown>) : null;
        if (rec?.type === "session.started") {
          setStatus("live");
        }
        if (
          rec?.type === "session.input_transcript.delta" ||
          rec?.type === "session.output_transcript.delta"
        ) {
          const text = typeof rec.delta === "string" ? rec.delta.trim() : "";
          if (text) setLines((prev) => [...prev, text].slice(-3));
        }
        if (rec?.type === "error") {
          console.error("live data-channel error", event);
        }
        for (const nested of flattenLiveEvents(event)) {
          const callId = extractGetSceneCall(nested);
          if (!callId || seenCallIds.current.has(callId)) continue;
          seenCallIds.current.add(callId);
          replyGetScene(dc, callId, getSceneRef.current());
        }
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (pc.iceGatheringState !== "complete") {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            pc.removeEventListener("icegatheringstatechange", onState);
            reject(new Error("Timed out while gathering ICE candidates"));
          }, 10_000);
          function onState() {
            if (pc.iceGatheringState !== "complete") return;
            clearTimeout(timeout);
            pc.removeEventListener("icegatheringstatechange", onState);
            resolve();
          }
          pc.addEventListener("icegatheringstatechange", onState);
          onState();
        });
      }

      const sdp = pc.localDescription?.sdp;
      if (!sdp) throw new Error("Missing local SDP offer");

      const res = await fetch("/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: getRoomId(), sdp }),
      });
      if (!res.ok) {
        throw new Error(await res.text());
      }
      const result = (await res.json()) as { sessionId: string; sdp: string };
      await pc.setRemoteDescription({ type: "answer", sdp: result.sdp });
      setStatus("live");
    } catch (err) {
      cleanup();
      setStatus("error");
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [cleanup]);

  return { status, error, lines, start, hangup };
}

function replyGetScene(dc: RTCDataChannel, callId: string, scene: Scene): void {
  if (dc.readyState !== "open") return;
  const output = JSON.stringify(scene);
  console.log("get_scene", callId, "nodes", scene.nodes.length, "edges", scene.edges.length);
  dc.send(
    JSON.stringify({
      type: "response.item.create",
      event_id: `scene_${callId}`,
      item: {
        type: "function_call_output",
        call_id: callId,
        output,
      },
    }),
  );
  dc.send(
    JSON.stringify({
      type: "response.create",
      event_id: `cont_${callId}`,
    }),
  );
}

function flattenLiveEvents(msg: unknown): unknown[] {
  if (!msg || typeof msg !== "object") return [];
  const rec = msg as Record<string, unknown>;
  const events: unknown[] = [msg];
  if (rec.type === "response.event" && rec.event) {
    events.push(rec.event);
  }
  return events;
}

function extractGetSceneCall(event: unknown): string | null {
  if (!event || typeof event !== "object") return null;
  const rec = event as Record<string, unknown>;
  const item =
    rec.item && typeof rec.item === "object"
      ? (rec.item as Record<string, unknown>)
      : rec;
  if (rec.type !== "response.output_item.done") return null;
  if (item.type !== "function_call") return null;
  if (item.status && item.status !== "completed") return null;
  if (item.name !== "get_scene") return null;
  if (typeof item.call_id !== "string" || !item.call_id) return null;
  return item.call_id;
}
