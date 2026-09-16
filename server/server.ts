import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  attachGetScene,
  createLiveSession,
  emptyScene,
  type Scene,
} from "./liveSession.ts";

const PORT = Number(process.env.PORT ?? 8787);
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? "http://localhost:5173";
const scenes = new Map<string, Scene>();

function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (WEB_ORIGIN === "*") return true;
  if (origin === WEB_ORIGIN) return true;
  try {
    const url = new URL(origin);
    const local =
      url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return local && url.port === String(PORT);
  } catch {
    return false;
  }
}

const app = express();
app.use(cors({ origin: WEB_ORIGIN === "*" ? true : originAllowed }));
app.use(express.json({ limit: "1mb" }));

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
  const scene: Scene = { nodes: body.nodes, edges: body.edges };
  scenes.set(roomId, scene);
  res.json({ ok: true, nodes: scene.nodes.length, edges: scene.edges.length });
});

app.post("/session", async (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "Set OPENAI_API_KEY on the server" });
    return;
  }

  const origin = req.headers.origin;
  if (!originAllowed(origin)) {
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

  try {
    const live = await createLiveSession(apiKey, sdp);
    attachGetScene(roomId, live.sessionId, apiKey, () => scenes.get(roomId) ?? emptyScene());
    res.status(201).json({ sessionId: live.sessionId, sdp: live.sdp });
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502;
    const body = (err as { body?: string }).body ?? (err instanceof Error ? err.message : "live create failed");
    console.error("live create failed", status);
    res.status(status === 201 ? 502 : status).send(body);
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
});
