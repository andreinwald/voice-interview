import type { Scene } from "./liveSession.ts";

export const DRAW_HELP_MODEL = "gpt-5.6-luna";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const OPENAI_TIMEOUT_MS = 45_000;
const MAX_PROMPT = 2_000;
const MAX_IMAGE_CHARS = 900_000;

export const DRAW_HELP_INSTRUCTIONS = `You help a system-design interview candidate add a few labeled boxes and arrows on a tldraw whiteboard.
You receive the current board as JSON (ids, kinds, labels, x/y/w/h) and optionally a PNG screenshot.
Return ONLY new shapes to add. Never delete, move, or repeat existing nodes.
Place new boxes in empty space (usually to the right or below existing content). Use the same coordinate space as the JSON.
When connecting to something already on the board, copy that node's id exactly into an edge from/to.
Keep additions small: at most 8 new nodes and 10 edges unless the user asks for more.
Do not solve the whole interview. Add only what they asked for.`;

export const DRAW_HELP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["note", "nodes", "edges"],
  properties: {
    note: {
      type: "string",
      description: "One short sentence describing what you added.",
    },
    nodes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "kind", "label", "x", "y", "w", "h"],
        properties: {
          id: { type: "string" },
          kind: {
            type: "string",
            enum: ["rectangle", "ellipse", "diamond", "text"],
          },
          label: { type: "string" },
          x: { type: "number" },
          y: { type: "number" },
          w: { type: "number" },
          h: { type: "number" },
        },
      },
    },
    edges: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from", "to", "label"],
        properties: {
          from: { type: "string" },
          to: { type: "string" },
          label: { type: "string" },
        },
      },
    },
  },
} as const;

export type DrawHelpNode = {
  id: string;
  kind: "rectangle" | "ellipse" | "diamond" | "text";
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type DrawHelpEdge = { from: string; to: string; label: string };

export type DrawHelpResult = {
  note: string;
  nodes: DrawHelpNode[];
  edges: DrawHelpEdge[];
};

export type DrawHelpRequest = {
  prompt: string;
  question?: string;
  scene?: Scene;
  image?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function parseDrawHelpResult(raw: unknown): DrawHelpResult {
  const rec = asRecord(raw);
  if (!rec) throw new Error("Draw help response was not an object");
  const nodesIn = Array.isArray(rec.nodes) ? rec.nodes : [];
  const edgesIn = Array.isArray(rec.edges) ? rec.edges : [];
  const kinds = new Set(["rectangle", "ellipse", "diamond", "text"]);
  const nodes: DrawHelpNode[] = [];
  for (const item of nodesIn.slice(0, 16)) {
    const n = asRecord(item);
    if (!n || typeof n.id !== "string" || !n.id.trim()) continue;
    const kind = typeof n.kind === "string" && kinds.has(n.kind) ? n.kind : "rectangle";
    nodes.push({
      id: n.id.trim(),
      kind: kind as DrawHelpNode["kind"],
      label: typeof n.label === "string" ? n.label.trim() : "",
      x: asNumber(n.x),
      y: asNumber(n.y),
      w: Math.max(40, asNumber(n.w, 160)),
      h: Math.max(32, asNumber(n.h, 72)),
    });
  }
  const edges: DrawHelpEdge[] = [];
  for (const item of edgesIn.slice(0, 20)) {
    const e = asRecord(item);
    if (!e || typeof e.from !== "string" || typeof e.to !== "string") continue;
    if (!e.from.trim() || !e.to.trim()) continue;
    edges.push({
      from: e.from.trim(),
      to: e.to.trim(),
      label: typeof e.label === "string" ? e.label.trim() : "",
    });
  }
  return {
    note: typeof rec.note === "string" ? rec.note.trim() : "",
    nodes,
    edges,
  };
}

export function extractOutputText(json: unknown): string {
  const rec = asRecord(json);
  if (!rec) return "";
  if (typeof rec.output_text === "string" && rec.output_text.trim()) {
    return rec.output_text;
  }
  const output = Array.isArray(rec.output) ? rec.output : [];
  const parts: string[] = [];
  for (const item of output) {
    const it = asRecord(item);
    const content = Array.isArray(it?.content) ? it.content : [];
    for (const c of content) {
      const part = asRecord(c);
      if (part?.type === "output_text" && typeof part.text === "string") {
        parts.push(part.text);
      }
    }
  }
  return parts.join("");
}

export async function requestDrawHelp(
  apiKey: string,
  req: DrawHelpRequest,
): Promise<DrawHelpResult> {
  const prompt = req.prompt.trim().slice(0, MAX_PROMPT);
  if (!prompt) {
    throw Object.assign(new Error("prompt is required"), { status: 400 });
  }

  const scene = req.scene ?? { nodes: [], edges: [] };
  const payload = {
    question: typeof req.question === "string" ? req.question.slice(0, 400) : "",
    help: prompt,
    scene,
  };

  const content: Array<Record<string, unknown>> = [
    {
      type: "input_text",
      text: `Interview question: ${payload.question || "(none)"}\n\nUser asked: ${payload.help}\n\nCurrent board JSON:\n${JSON.stringify(payload.scene)}`,
    },
  ];

  const image = typeof req.image === "string" ? req.image.trim() : "";
  if (image.startsWith("data:image/") && image.length <= MAX_IMAGE_CHARS) {
    content.push({ type: "input_image", image_url: image, detail: "low" });
  }

  const body = {
    model: DRAW_HELP_MODEL,
    instructions: DRAW_HELP_INSTRUCTIONS,
    reasoning: { effort: "low" },
    input: [{ role: "user", content }],
    text: {
      format: {
        type: "json_schema",
        name: "draw_help",
        strict: true,
        schema: DRAW_HELP_SCHEMA,
      },
    },
  };

  const started = Date.now();
  console.log("draw-help start", DRAW_HELP_MODEL);
  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    const message = timedOut
      ? `OpenAI draw-help timed out after ${OPENAI_TIMEOUT_MS}ms`
      : err instanceof Error
        ? err.message
        : "OpenAI draw-help failed";
    throw Object.assign(new Error(message), { status: timedOut ? 504 : 502, body: message });
  }

  const text = await res.text();
  console.log("draw-help http", res.status, `${Date.now() - started}ms`);
  if (!res.ok) {
    throw Object.assign(new Error(text || `OpenAI draw-help failed (${res.status})`), {
      status: res.status,
      body: text,
    });
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw Object.assign(new Error("OpenAI draw-help returned non-JSON"), { status: 502 });
  }

  const outputText = extractOutputText(json);
  if (!outputText) {
    throw Object.assign(new Error("OpenAI draw-help returned empty output"), { status: 502 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(outputText);
  } catch {
    throw Object.assign(new Error("OpenAI draw-help output was not JSON"), { status: 502 });
  }

  const result = parseDrawHelpResult(parsed);
  if (result.nodes.length === 0 && result.edges.length === 0) {
    throw Object.assign(new Error(result.note || "Nothing to add to the board"), { status: 422 });
  }
  return result;
}
