# Voice whiteboard interview

Local MVP: candidate draws on tldraw, talks over GPT-Live-1. Terra looks at the board through one tool, `get_scene`.

## Setup

```bash
npm install
export OPENAI_API_KEY=sk-...
```

The key stays on the server. The browser never sees it.

## Run

```bash
npm start
```

That builds the UI and serves it from the API. Open http://localhost:8787

`/session`, `/scene`, and `/draw-help` are same-origin, so you do not need Vite or a proxy.

**Help me draw** (bottom-right of the board) is a separate `gpt-5.6-luna` Responses call. It is not the live interviewer: Terra is instructed not to complete the design. The helper sends the current board JSON plus a small PNG snapshot and applies new labeled boxes/arrows onto tldraw. Luna is enough for architecture boxes; it will not paint freehand strokes or replace the canvas with a generated image.

## Dev (hot reload)

```bash
npm run dev
```

- UI: http://localhost:5173 (Vite proxies `/session`, `/scene`, and `/draw-help` to 8787)
- API: http://localhost:8787

Set `WEB_ORIGIN=http://localhost:5173` if you change the Vite origin (that is already the default).

## Check types

```bash
npm run typecheck
```

Open Chrome. Headphones recommended (echo).

## Deploy (DigitalOcean App Platform)

One container serves the UI and API on the same host, e.g. `https://your-app.ondigitalocean.app`.

1. Create an App Platform app from this GitHub repo.
2. Choose **Dockerfile** (`Dockerfile` at the repo root). HTTP port **8080**. Health check `/health`.
3. Add a runtime secret: `OPENAI_API_KEY`.
4. Optional: `WEB_ORIGIN=https://your-app.ondigitalocean.app` (no trailing slash). Same-origin requests are allowed automatically via `X-Forwarded-Host`, so this is only needed if the public URL and forwarded host ever differ.

If **Start interview** returns a DigitalOcean 504/`via_upstream`, the app never finished talking to OpenAI in time. Check Runtime Logs for `openai egress` (should be `200`) and `live create`. Confirm `OPENAI_API_KEY` is a runtime secret (not only build-time).

```bash
docker build -t voice-interview .
docker run --rm -p 8080:8080 -e OPENAI_API_KEY=sk-... voice-interview
```
