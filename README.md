# Voice whiteboard interview

Local MVP: candidate draws on tldraw, talks over GPT-Live-1. Terra looks at the board through one tool, `get_scene`.

## Setup

```bash
npm install
cp .env.example .env   # then set OPENAI_API_KEY
```

Load `OPENAI_API_KEY` into the server process. The key stays on the server.

## Run both

```bash
export OPENAI_API_KEY=sk-...
npm run dev
```

- API: http://localhost:8787
- UI: http://localhost:5173 (proxies `/session` and `/scene`)

## Run separately

```bash
# server
cd server && OPENAI_API_KEY=sk-... npx tsx server.ts

# web
cd web && npm run dev
```

Open Chrome. Headphones recommended (echo). Start interview needs a microphone; if Chrome reports “Requested device not found”, the app falls back to silent input so Live can still speak.

## Check types

```bash
npm run typecheck
```
