import { useCallback, useRef, useState } from "react";

export type LiveStatus = "idle" | "connecting" | "live" | "error";

type UseLive = {
  status: LiveStatus;
  error: string | null;
  inputNote: string | null;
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

function isMissingMic(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String(err.name) : "";
  const message = "message" in err ? String(err.message).toLowerCase() : "";
  return (
    name === "NotFoundError" ||
    name === "OverconstrainedError" ||
    name === "DevicesNotFoundError" ||
    message.includes("requested device not found") ||
    message.includes("could not start audio source")
  );
}

function mediaErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "name" in err) {
    const name = String(err.name);
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Microphone permission denied. Allow mic access and try again.";
    }
    if (name === "NotReadableError") {
      return "Microphone is busy in another app. Close it and try again.";
    }
    if (isMissingMic(err)) {
      return "No microphone found. Plug one in (or allow Chrome to use it) and try again.";
    }
  }
  return err instanceof Error ? err.message : String(err);
}

function silentAudioInput(): { stream: MediaStream; stop: () => void } {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain).connect(dest);
  osc.start();
  void ctx.resume();
  return {
    stream: dest.stream,
    stop: () => {
      try {
        osc.stop();
      } catch {
        /* already stopped */
      }
      dest.stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

async function acquireAudioInput(): Promise<{
  stream: MediaStream;
  source: "mic" | "silent";
  stop: () => void;
}> {
  const attempts: MediaStreamConstraints[] = [
    { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } },
    { audio: true },
  ];
  let lastErr: unknown;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        throw new DOMException("Requested device not found", "NotFoundError");
      }
      return {
        stream,
        source: "mic",
        stop: () => stream.getTracks().forEach((t) => t.stop()),
      };
    } catch (err) {
      lastErr = err;
      const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        throw err;
      }
    }
  }
  if (isMissingMic(lastErr)) {
    const silent = silentAudioInput();
    return { stream: silent.stream, source: "silent", stop: silent.stop };
  }
  throw lastErr;
}

export function useLive(): UseLive {
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [inputNote, setInputNote] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const stopInputRef = useRef<(() => void) | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const cleanup = useCallback(() => {
    dcRef.current?.close();
    dcRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    stopInputRef.current?.();
    stopInputRef.current = null;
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
    setInputNote(null);
    setStatus("idle");
  }, [cleanup]);

  const start = useCallback(async () => {
    setError(null);
    setInputNote(null);
    setStatus("connecting");
    setLines([]);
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

      const input = await acquireAudioInput();
      stopInputRef.current = input.stop;
      if (input.source === "silent") {
        setInputNote("No microphone found — using silent input. Live can still speak.");
      }
      for (const track of input.stream.getAudioTracks()) {
        pc.addTrack(track, input.stream);
      }

      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.addEventListener("message", ({ data }) => {
        let event: { type?: string; delta?: string; session?: { id?: string } };
        try {
          event = JSON.parse(String(data));
        } catch {
          return;
        }
        if (event.type === "session.started") {
          setStatus("live");
        }
        if (
          event.type === "session.input_transcript.delta" ||
          event.type === "session.output_transcript.delta"
        ) {
          const text = event.delta?.trim();
          if (!text) return;
          setLines((prev) => [...prev, text].slice(-3));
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
      setError(mediaErrorMessage(err));
    }
  }, [cleanup]);

  return { status, error, inputNote, lines, start, hangup };
}
