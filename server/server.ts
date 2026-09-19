import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requestJudgement } from "./judgement.ts";
import { requestDrawHelp } from "./drawHelp.ts";
import {
  attachGetScene,
  createLiveSession,
  emptyScene,
  type Scene,
} from "./liveSession.ts";

const PORT = Number(process.env.PORT ?? 8787);
const WEB_ORIGIN = stripTrailingSlash(process.env.WEB_ORIGIN ?? "http://localhost:5173");
const scenes = new Map<string, Scene>();

function stripTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  return raw.split(",")[0]?.trim();
}

function requestPublicOrigin(req: express.Request): string | null {
  const host = firstHeader(req.headers["x-forwarded-host"]) ?? firstHeader(req.headers.host);
  if (!host) return null;
  const proto =
    firstHeader(req.headers["x-forwarded-proto"]) ?? (req.secure ? "https" : "http");
  return `${proto}://${host}`;
}

function originAllowed(origin: string | undefined, req: express.Request): boolean {
  if (!origin) return true;
  const incoming = stripTrailingSlash(origin);
  if (WEB_ORIGIN === "*") return true;
  if (incoming === WEB_ORIGIN) return true;
  const pub = requestPublicOrigin(req);
  if (pub && incoming === stripTrailingSlash(pub)) return true;
  try {
    const url = new URL(incoming);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return local && url.port === String(PORT);
  } catch {
    return false;
  }
}

const app = express();
app.set("trust proxy", 1);
app.use((req, res, next) => {
  cors({ origin: originAllowed(req.headers.origin, req) })(req, res, next);
});
app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.put("/scene/:roomId", (req, res) => {
  const { roomId } = req.params;
  const body = req.body as Partial<Scene>;
  if (!Array.isArray(body?.nodes) || !Array.isArray(body?.edges)) {
    res.status(400).json({ error: "nodes and edges must be arrays" });
    return;
  }
  const pointingBody = (body as { pointing?: { id?: unknown; kind?: unknown; label?: unknown } })
    .pointing;
  const pointing =
    pointingBody &&
    typeof pointingBody.id === "string" &&
    typeof pointingBody.kind === "string" &&
    typeof pointingBody.label === "string"
      ? { id: pointingBody.id, kind: pointingBody.kind, label: pointingBody.label }
      : undefined;
  const scene: Scene = {
    nodes: body.nodes,
    edges: body.edges,
    ...(pointing ? { pointing } : {}),
  };
  scenes.set(roomId, scene);
  res.json({ ok: true, nodes: scene.nodes.length, edges: scene.edges.length });
});

app.post("/draw-help", async (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "Set OPENAI_API_KEY on the server" });
    return;
  }

  const origin = req.headers.origin;
  if (!originAllowed(origin, req)) {
    res.status(403).json({ error: "Unexpected request origin" });
    return;
  }

  const prompt = req.body?.prompt;
  if (typeof prompt !== "string" || !prompt.trim()) {
    res.status(400).json({ error: "prompt is required" });
    return;
  }

  const sceneBody = req.body?.scene as Partial<Scene> | undefined;
  const scene: Scene | undefined =
    sceneBody && Array.isArray(sceneBody.nodes) && Array.isArray(sceneBody.edges)
      ? { nodes: sceneBody.nodes, edges: sceneBody.edges }
      : undefined;

  try {
    const help = await requestDrawHelp(apiKey, {
      prompt,
      question: typeof req.body?.question === "string" ? req.body.question : undefined,
      scene,
      image: typeof req.body?.image === "string" ? req.body.image : undefined,
    });
    res.json(help);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502;
    const body =
      (err as { body?: string }).body ??
      (err instanceof Error ? err.message : "draw-help failed");
    console.error(
      "draw-help failed",
      status,
      typeof body === "string" ? body.slice(0, 300) : body,
    );
    if (status === 400 || status === 422) {
      res.status(status).json({ error: err instanceof Error ? err.message : "draw-help failed" });
      return;
    }
    res.status(status === 201 ? 502 : status).type("text/plain").send(body);
  }
});

app.post("/judgement", async (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "Set OPENAI_API_KEY on the server" });
    return;
  }

  const origin = req.headers.origin;
  if (!originAllowed(origin, req)) {
    res.status(403).json({ error: "Unexpected request origin" });
    return;
  }

  const sceneBody = req.body?.scene as Partial<Scene> | undefined;
  const scene: Scene | undefined =
    sceneBody && Array.isArray(sceneBody.nodes) && Array.isArray(sceneBody.edges)
      ? { nodes: sceneBody.nodes, edges: sceneBody.edges }
      : undefined;

  try {
    const judgement = await requestJudgement(apiKey, {
      question: typeof req.body?.question === "string" ? req.body.question : undefined,
      transcript: typeof req.body?.transcript === "string" ? req.body.transcript : undefined,
      scene,
      elapsedSec:
        typeof req.body?.elapsedSec === "number" ? req.body.elapsedSec : undefined,
    });
    res.json(judgement);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502;
    const body =
      (err as { body?: string }).body ??
      (err instanceof Error ? err.message : "judgement failed");
    console.error(
      "judgement failed",
      status,
      typeof body === "string" ? body.slice(0, 300) : body,
    );
    if (status === 400 || status === 422) {
      res.status(status).json({ error: err instanceof Error ? err.message : "judgement failed" });
      return;
    }
    res.status(status === 201 ? 502 : status).type("text/plain").send(body);
  }
});

app.post("/session", async (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "Set OPENAI_API_KEY on the server" });
    return;
  }

  const origin = req.headers.origin;
  if (!originAllowed(origin, req)) {
    res.status(403).json({ error: "Unexpected request origin" });
    return;
  }

  const roomId = req.body?.id;
  const sdp = req.body?.sdp;
  if (typeof roomId !== "string" || !roomId.trim()) {
    res.status(400).json({ error: "id (roomId) is required" });
    return;
  }
  if (typeof sdp !== "string" || !sdp.trim()) {
    res.status(400).json({ error: "sdp offer is required" });
    return;
  }

  const resume = typeof req.body?.resume === "string" ? req.body.resume : undefined;

  try {
    const live = await createLiveSession(apiKey, sdp, resume);
    attachGetScene(roomId, live.sessionId, apiKey, () => scenes.get(roomId) ?? emptyScene());
    res.status(201).json({ sessionId: live.sessionId, sdp: live.sdp });
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502;
    const body = (err as { body?: string }).body ?? (err instanceof Error ? err.message : "live create failed");
    console.error("live create failed", status, typeof body === "string" ? body.slice(0, 300) : body);
    res.status(status === 201 ? 502 : status).type("text/plain").send(body);
  }
});

const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web/dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    res.sendFile(path.join(distDir, "index.html"), (err) => {
      if (err) next(err);
    });
  });
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`server listening on http://0.0.0.0:${PORT}`);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.warn("OPENAI_API_KEY is not set");
    return;
  }
  void fetch("https://api.openai.com/v1/models", {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(8_000),
  })
    .then((r) => {
      console.log("openai egress", r.status);
    })
    .catch((err: unknown) => {
      console.error("openai egress failed", err instanceof Error ? err.message : err);
    });
});
