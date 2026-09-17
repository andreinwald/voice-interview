import { extractOutputText } from "./drawHelp.ts";
import type { Scene } from "./liveSession.ts";

const MODEL = "gpt-5.6-luna";
const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const OPENAI_TIMEOUT_MS = 45_000;
const MAX_TRANSCRIPT = 8_000;

export const JUDGEMENT_INSTRUCTIONS = `You are a terse staff interviewer writing a debrief after a system-design whiteboard.
Judge only what you were given: the question, the board JSON, and the transcript snippets.
Two to four sentences. Name what was strong and what was missing (bottlenecks, SPOFs, numbers, tradeoffs).
Do not complete the design. Do not invent boxes that were not on the board.`;

const JUDGEMENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["score", "verdict"],
  properties: {
    score: {
      type: "integer",
      description: "Overall interview quality from 1 (poor) to 10 (hire).",
    },
    verdict: {
      type: "string",
      description: "Short debrief, two to four sentences.",
    },
  },
} as const;

export type JudgementResult = {
  score: number;
  verdict: string;
};

export type JudgementRequest = {
  question?: string;
  transcript?: string;
  scene?: Scene;
  elapsedSec?: number;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export function parseJudgement(raw: unknown): JudgementResult {
  const rec = asRecord(raw);
  if (!rec) throw new Error("Judgement response was not an object");
  const scoreRaw = rec.score;
  const score =
    typeof scoreRaw === "number" && Number.isFinite(scoreRaw)
      ? Math.min(10, Math.max(1, Math.round(scoreRaw)))
      : 5;
  const verdict = typeof rec.verdict === "string" ? rec.verdict.trim() : "";
  if (!verdict) throw new Error("Judgement was empty");
  return { score, verdict };
}

export async function requestJudgement(
  apiKey: string,
  req: JudgementRequest,
): Promise<JudgementResult> {
  const question = typeof req.question === "string" ? req.question.slice(0, 400) : "";
  const transcript = typeof req.transcript === "string" ? req.transcript.slice(0, MAX_TRANSCRIPT) : "";
  const scene = req.scene ?? { nodes: [], edges: [] };
  const elapsedSec =
    typeof req.elapsedSec === "number" && Number.isFinite(req.elapsedSec)
      ? Math.max(0, Math.round(req.elapsedSec))
      : 0;

  const body = {
    model: MODEL,
    instructions: JUDGEMENT_INSTRUCTIONS,
    reasoning: { effort: "low" },
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: `Question: ${question || "(none)"}\nElapsed seconds: ${elapsedSec}\n\nTranscript:\n${transcript || "(none)"}\n\nBoard JSON:\n${JSON.stringify(scene)}`,
          },
        ],
      },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "interview_judgement",
        strict: true,
        schema: JUDGEMENT_SCHEMA,
      },
    },
  };

  const started = Date.now();
  console.log("judgement start", MODEL);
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
      ? `OpenAI judgement timed out after ${OPENAI_TIMEOUT_MS}ms`
      : err instanceof Error
        ? err.message
        : "OpenAI judgement failed";
    throw Object.assign(new Error(message), { status: timedOut ? 504 : 502, body: message });
  }

  const text = await res.text();
  console.log("judgement http", res.status, `${Date.now() - started}ms`);
  if (!res.ok) {
    throw Object.assign(new Error(text || `OpenAI judgement failed (${res.status})`), {
      status: res.status,
      body: text,
    });
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw Object.assign(new Error("OpenAI judgement returned non-JSON"), { status: 502 });
  }

  const outputText = extractOutputText(json);
  if (!outputText) {
    throw Object.assign(new Error("OpenAI judgement returned empty output"), { status: 502 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(outputText);
  } catch {
    throw Object.assign(new Error("OpenAI judgement output was not JSON"), { status: 502 });
  }

  return parseJudgement(parsed);
}
