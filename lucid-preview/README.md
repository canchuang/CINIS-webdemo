# LUCID React Mobile Prototype

## Run

```bash
cd repo/lucid-preview
pnpm install
pnpm build
pnpm local
```

`pnpm local` starts a same-origin Node server at `http://127.0.0.1:5180/` serving `dist/` and proxying `/api/lucid/*`.

For UI-only work:

```bash
pnpm dev
```

## Cloud clarification (server-side only)

Copy `.env.example` to `.env.local` and fill these server-side values:

```env
LUCID_BACKEND_URL=https://your-backend.example
LUCID_ACCESS_TOKEN=replace-with-32-plus-random-characters
AI_PROVIDER_NAME=DeepSeek
AI_MODEL=deepseek-flash
PORT=5180
```

- The browser calls `/api/lucid/config` and `/api/lucid/clarifications` only.
- `LUCID_ACCESS_TOKEN` and the model key stay in the local/proxy server environment; they are never bundled with Vite, stored in localStorage, or logged.
- If `LUCID_BACKEND_URL` or `LUCID_ACCESS_TOKEN` is absent, the UI reports the cloud feature as unconfigured, disables sending, and keeps the full local/manual path available.
- The browser request contains only the five public fields: `requestID`, `original`, `phase`, `question`, `reply`. The proxy adds the bearer token server-side.
- The backend contract is `POST /v1/clarifications` and returns `{ requestID, provider, model, result: { parts, known, interpretation, unknown, question, summary, suggestedAction } }`.
- Initial and followup use separate request IDs; only a same-payload retry reuses an ID.
- Local development does not call a real model. `pnpm mock` starts a clearly marked mock backend for UI state testing only; it does not represent model quality.

## Test

```bash
pnpm test
```

`pnpm test` runs the local proxy contract tests without a real model. The React UI is tested separately in the browser against `pnpm mock`; that evidence is UI/state evidence, not semantic model acceptance.
