# Hosting guide

How to deploy this app so it keeps working — and keeps its data — after you
deploy it. Read this before putting the site on a public URL.

## The short version

- **One instance only**, behind HTTPS, with `TOKEN_SECRET` and
  `TICKET_TOKEN_SECRET` set, a **persistent disk** for the SQLite file, and
  a recent Node 22.x. Start it with `npm start` (which refuses to boot
  without the two secrets). Nothing else is required; there are no
  dependencies to install.

## Runtime

| Requirement | Value | Why |
|---|---|---|
| Node | 22.x (latest patch) or 23.x | Uses `node:sqlite` (experimental). The start script passes `--experimental-sqlite`, which early 22.13 builds need; pin a current 22.x to be safe. |
| Start command | `npm start` | Loads `.env` if present (`--env-file-if-exists`), then runs `src/server.js`. |
| Port | `$PORT` (default 3000) | Already wired for PaaS-style hosts. |
| Instances | **exactly 1** | SQLite file + in-memory rate limiter + the `setInterval` maintenance job assume a single process. |
| Health check | `GET /health` | Use it as the platform health endpoint. |

## Environment variables (see `.env.example`)

| Variable | Required | Notes |
|---|---|---|
| `TOKEN_SECRET` | **yes** | Signs login tokens. No default — the server will not start without it. Long random value, unique per deployment. |
| `TICKET_TOKEN_SECRET` | **yes for `npm start`** | Signs QR ticket codes. Different value from `TOKEN_SECRET`. Without it the server refuses to boot rather than silently issuing no QR codes. |
| `DATABASE_PATH` | in production | Path to the SQLite file **on persistent storage**. Default `data/ticketing.db` is fine locally, fatal on an ephemeral host filesystem (data lost on every redeploy/restart). `:memory:` warns at startup for a reason. |
| `STAFF_CREATION_SECRET` | recommended | When set, staff accounts can only be created by presenting this secret at signup. When unset, only the first-ever staff signup succeeds (bootstrap) so a stranger who finds the URL first can't become staff after you. Set it before sharing a production URL. |
| `TRUST_PROXY` | behind a proxy | Set `true` only if your proxy overwrites `X-Forwarded-For`. Then rate limiting keys on the real client IP. Leave unset if the proxy doesn't strip client-supplied headers (otherwise anyone can spoof an IP to dodge limits) — but know that all clients then share the proxy's bucket. |
| `PORT` | host-dependent | Most PaaS inject this. |

Local development: `cp .env.example .env`, fill in the two secrets (the
first staff bootstrap works without `STAFF_CREATION_SECRET`), `npm start`.

## Data and persistence

- The database is one SQLite file (+ `-wal`/`-shm` side files while running).
  Back it up by copying those files while the server is stopped, or use
  your host's volume snapshots. There is no built-in backup.
- Schema migrations run automatically on boot (columns are added to older
  databases), so deploys don't need a migration step.
- Scaling past one instance means leaving SQLite for a client-server
  database — not a config change.

## HTTPS

- Terminate TLS at your host/reverse proxy and forward plain HTTP only to
  the app. Required for: login tokens travelling safely, and camera-based
  check-in (browsers refuse camera access on insecure origins; pasting a
  code still works over HTTP, but don't rely on that).
- The app sends `Strict-Transport-Security` (honoured only over HTTPS, so
  it's harmless in local development), the CSP, `nosniff`, and
  `Referrer-Policy` on every response.

## Vercel specifically

**Why you might see `500 FUNCTION_INVOCATION_FAILED`:** Vercel does not run
`npm start`; it invokes a serverless function per request. Without a
function entry point, without the secrets set in the Vercel dashboard
(your local `.env` is git-ignored and is *never uploaded* — Vercel builds
from git), or with the default `data/ticketing.db` path on its read-only
filesystem, that function crashes on its first request and Vercel reports
exactly this error (the `lhr1::…` suffix is just the region/request id).

The repo now ships the adapter for this:

- `api/index.js` — builds the ticketing app once per warm instance and
  hands each request to it. It deliberately uses the **in-memory**
  repository and never imports `node:sqlite`: if the project's Node
  version (Project → Settings → Node.js Version — use 22.x) lacks
  `node:sqlite`, or needs the `--experimental-sqlite` flag that serverless
  runtimes don't apply, a static import fails at *load* time and every
  invocation returns `FUNCTION_INVOCATION_FAILED` before any `try/catch`
  can run. Avoiding the import removes that failure class entirely.
- `vercel.json` — `cleanUrls` for extensionless pages, `buildCommand: null`
  (there is no build step; this stops a framework preset from looking for a
  missing `npm run build`), plus a catch-all rewrite to the function for
  everything that isn't a static file in `public/`.
- If the secrets below are missing, requests now return a readable
  `500 SERVER_NOT_CONFIGURED` JSON naming the problem (check
  Vercel → Deployments → function logs) instead of crashing the invocation.

**You must do this in the Vercel dashboard** (Project → Settings →
Environment Variables), then redeploy:

| Variable | Value |
|---|---|
| `TOKEN_SECRET` | long random string (required, or the function fails to initialise) |
| `TICKET_TOKEN_SECRET` | a *different* long random string (required for QR codes) |
| `STAFF_CREATION_SECRET` | long random string (recommended — gates staff signup) |
| `TRUST_PROXY` | `true` (Vercel's edge sets `X-Forwarded-For` itself) |

**Persistence caveat:** on Vercel the data lives in memory inside the warm
function instance, which can vanish on a cold start and can differ between
concurrent instances — signups/bookings can disappear mid-demo if Vercel
moves you to a fresh instance. That's acceptable for a class demo shared
around a classroom exercise. For data that must survive, use the
long-running single-instance deployment described above (or move the
repository to an external database). `DATABASE_PATH` is ignored by the
Vercel adapter.

## Known limitations (accepted for a capstone demo)

- Organizer self-signup is open (anyone can become an organizer and publish
  events) — fine for a class demo, needs an approval step for a real public
  service. Staff signup is gated as described above.
- Login tokens live in `localStorage`; secure httpOnly cookies would be the
  production step.
- Rate limiting is in-memory (resets on restart, per process).
- Payments are simulated by the mock gateway; no real money moves.
- No email verification, password reset, or account deletion flows.

See `docs/security-checklist.md` for the full protections/gaps list.
