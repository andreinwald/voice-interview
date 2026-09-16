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

`/session` and `/scene` are same-origin (`fetch("/session")`), so you do not need Vite or a proxy.

## Dev (hot reload)

```bash
npm run dev
```

- UI: http://localhost:5173 (Vite proxies `/session` and `/scene` to 8787)
- API: http://localhost:8787

Set `WEB_ORIGIN=http://localhost:5173` if you change the Vite origin (that is already the default).

## Check types

```bash
npm run typecheck
```

Open Chrome. Headphones recommended (echo).
