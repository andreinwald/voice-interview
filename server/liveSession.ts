import WebSocket from "ws";

export type SceneNode = { id: string; kind?: string; label: string };
export type SceneEdge = { from: string; to: string; label?: string };
export type Pointing = { id: string; kind: string; label: string };
export type Scene = {
  nodes: SceneNode[];
  edges: SceneEdge[];
  pointing?: Pointing | null;
};

export const LIVE_INSTRUCTIONS = `You are a terse staff interviewer for a system-design whiteboard.
You cannot see the board yourself. Never say you cannot see the drawing until get_scene has run.
After the candidate mentions the design or the board, delegate so the backend calls get_scene.
If get_scene.pointing is set, "this" / "that" refers to that box or arrow — name its label.
Do not invent architecture. Do not coach. Say at most two sentences.`;

export const TERRA_INSTRUCTIONS = `You interview from the whiteboard JSON returned by get_scene.
Always call get_scene before you speak about the design.
If nodes is empty, say the board is blank and ask for labeled boxes and arrows.
If pointing is set, the candidate indicated that box or arrow with "this"/"that"; name that label when you follow up.
If nodes exist, name the labels and connections you received, then probe bottlenecks, SPOFs, and numbers.
Never complete the design for them. Speak two short sentences.`;

export const RESUME_INSTRUCTIONS = `This is a continuation after the candidate paused to think. The previous live session was closed.
Do not introduce yourself or restart the interview. Do not recap the whole design.
Call get_scene before talking about the board. One short sentence, then wait for the candidate.`;

const MAX_RESUME_CHARS = 4_000;

export function withResume(base: string, resume?: string): string {
  const text = resume?.trim().slice(0, MAX_RESUME_CHARS);
  if (!text) return base;
  return `${base}\n\n${RESUME_INSTRUCTIONS}\n\nPRIOR SESSION SUMMARY:\n${text}`;
}

export const GET_SCENE_TOOL = {
  type: "function" as const,
  name: "get_scene",
  description:
    "Read the candidate's current whiteboard as boxes, sketches, and arrows. Includes pointing when they said this/that at a shape. Call before any technical follow-up.",
  parameters: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
};

const OPENAI_LIVE_SESSIONS = "https://api.openai.com/v1/live/sessions";
const OPENAI_CREATE_TIMEOUT_MS = 20_000;

export type LiveCreateResult = {
  sessionId: string;
  sdp: string;
};

type GetScene = () => Scene;

type SidebandHandle = {
  close: () => void;
};

const sidebands = new Map<string, SidebandHandle>();

export function emptyScene(): Scene {
  return { nodes: [], edges: [] };
}

export async function createLiveSession(
  apiKey: string,
  offerSdp: string,
  resume?: string,
): Promise<LiveCreateResult> {
  const body = {
    session: {
      model: "gpt-live-1",
      instructions: withResume(LIVE_INSTRUCTIONS, resume),
      audio: { output: { voice: "marin" } },
      delegation: {
        type: "responses",
        responses: {
          model: "gpt-5.6-luna",
          instructions: withResume(TERRA_INSTRUCTIONS, resume),
          tool_choice: "auto",
          tools: [GET_SCENE_TOOL],
        },
      },
    },
    transport: { type: "webrtc", sdp: offerSdp },
  };

  const started = Date.now();
  console.log("live create start");
  let res: Response;
  try {
    res = await fetch(OPENAI_LIVE_SESSIONS, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(OPENAI_CREATE_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    const message = timedOut
      ? `OpenAI live create timed out after ${OPENAI_CREATE_TIMEOUT_MS}ms`
      : err instanceof Error
        ? err.message
        : "OpenAI live create failed";
    console.error("live create network error", message);
    const wrapped = new Error(message);
    (wrapped as Error & { status: number; body: string }).status = timedOut ? 504 : 502;
    (wrapped as Error & { status: number; body: string }).body = message;
    throw wrapped;
  }
  console.log("live create http", res.status, `${Date.now() - started}ms`);

  const text = await res.text();
  if (res.status !== 201) {
    const err = new Error(text || `OpenAI live create failed (${res.status})`);
    (err as Error & { status: number; body: string }).status = res.status;
    (err as Error & { status: number; body: string }).body = text;
    throw err;
  }

  const json = JSON.parse(text) as {
    session?: { id?: string };
    transport?: { sdp?: string };
  };
  const sessionId = json.session?.id;
  const sdp = json.transport?.sdp;
  if (!sessionId || !sdp) {
    throw new Error("OpenAI 201 missing session.id or transport.sdp");
  }
  console.log("live session", sessionId);
  return { sessionId, sdp };
}

export function attachGetScene(
  roomId: string,
  sessionId: string,
  apiKey: string,
  getScene: GetScene,
): void {
  sidebands.get(roomId)?.close();

  const url = `wss://api.openai.com/v1/live/sessions/${sessionId}/attach`;
  const ws = new WebSocket(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });

  const seenCallIds = new Set<string>();
  const pendingCallIds: string[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const flush = () => {
    flushTimer = undefined;
    if (closed || ws.readyState !== WebSocket.OPEN || pendingCallIds.length === 0) {
      return;
    }
    const callIds = pendingCallIds.splice(0, pendingCallIds.length);
    const scene = getScene();
    const output = JSON.stringify(scene);
    for (const callId of callIds) {
      console.log(
        "get_scene",
        callId,
        "nodes",
        scene.nodes.length,
        "edges",
        scene.edges.length,
        scene.pointing ? `pointing ${scene.pointing.label}` : "",
      );
      ws.send(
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
    }
    const last = callIds[callIds.length - 1];
    ws.send(
      JSON.stringify({
        type: "response.create",
        event_id: `cont_${last}`,
      }),
    );
  };

  const queueGetScene = (callId: string) => {
    if (seenCallIds.has(callId)) return;
    seenCallIds.add(callId);
    pendingCallIds.push(callId);
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 20);
  };

  ws.on("open", () => {
    console.log("sideband open", sessionId);
  });

  ws.on("message", (raw) => {
    let msg: unknown;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const rec = msg && typeof msg === "object" ? (msg as Record<string, unknown>) : null;
    if (rec?.type === "error") {
      console.error("sideband error event", JSON.stringify(msg));
    }
    for (const event of flattenLiveEvents(msg)) {
      const call = extractGetSceneCall(event);
      if (call) queueGetScene(call);
    }
  });

  ws.on("close", (code, reason) => {
    closed = true;
    if (flushTimer) clearTimeout(flushTimer);
    console.log("sideband close", sessionId, code, reason.toString());
  });

  ws.on("error", (err) => {
    console.log("sideband error", sessionId, err.message);
  });

  sidebands.set(roomId, {
    close: () => {
      closed = true;
      if (flushTimer) clearTimeout(flushTimer);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    },
  });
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
