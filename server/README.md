# VIGIA backend

Zero-dependency Node 24 API (`node:http`, `node:sqlite`, `node:crypto`).
It reuses the exact policy and detection code from the dashboard
(`app/src/lib/fields.ts`, `app/src/lib/siem.ts`) via Node type stripping —
one source of truth for rules, no drift between the UI demo and the server.

## What it enforces

- **Auth** — scrypt password hashing (minimum 12-character passwords),
  session tokens stored hashed, `HttpOnly; SameSite=Strict` cookie (add
  `Secure` behind HTTPS via `VIGIA_SECURE_COOKIES=1`), Bearer token also
  accepted for agents.
- **Roles** — the 9 VIGIA roles: `Super Admin`, `Admin`, `Payroll`, `HR`,
  `Accountant`, `Sales`, `Customer Service`, `Support`, `Developer`.
  The first user bootstraps as *Super Admin* (once only); after that only
  admins create users. No public self-sign-up.
- **Server-side field masking** — `POST /api/documents/evaluate` takes raw
  field values and returns only what the caller's role may see
  (allow / mask / deny / approval, default deny). Forbidden values never
  leave the process, so a downstream AI physically cannot read them.
- **SIEM ingestion** — `POST /api/events` (single or batch ≤ 500),
  detections evaluated over stored events, `GET /api/alerts`, admin
  acknowledge / resolve persisted. The server sets every event id, and the time
  and source of events posted by non-admins. A resolved alert opens again if it
  happens again.
- **Audit** — every login, evaluation, rule change, deposit, question and
  alert action is appended to a SHA-256 hash chain in SQLite/Postgres
  (appends are serialised in-process so concurrent requests cannot reuse a
  `seq`); `GET /api/audit` (admin) returns entries + chain verification.
  Every text is cut to a fixed length.
- **Documents and assistant** — structured documents are stored
  server-side and always returned masked for the caller's role (`GET
  /api/documents/records`). `POST /api/assistant/ask` runs a deterministic,
  local answer engine (`server/assistant.mjs`) over the masked view only:
  unpaid invoices / days late, totals (including per client), margins,
  document listing and draft reminders. It never receives a denied field
  and never calls the network.
- **Hardening** — security headers, 1 MB payload cap, per-IP rate limit
  (300/min default), per-IP+email failed-login throttle on `/api/auth/login`
  (10 failures / 15 min → 429, wrong TOTP codes included), no-store cache,
  non-admin SIEM events cannot spoof another `actorRole` or forge
  `rule_change`/`auth` events.
- **Legacy data migration** — on startup, labels from older French
  databases (user roles, field rules, document types and keys, event roles,
  actions and details) are translated to the English names automatically.
  The default field rules are added only when a database has no rules.

## Run

```bash
# local
node server/server.mjs            # :8787, db data/vigia.sqlite
# docker
docker compose up --build         # from repo root
```

First run (bootstrap works once; password must be at least 12 characters):

```bash
curl -X POST localhost:8787/api/auth/bootstrap \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","name":"Admin","password":"change-me-long-password"}'
curl -X POST localhost:8787/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"change-me-long-password"}'
```

## API

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/api/health` | public | liveness |
| POST | `/api/auth/bootstrap` | once | create first Super Admin |
| POST | `/api/auth/login` / `logout` | public / session | session |
| GET | `/api/auth/me` | session | current user |
| POST/GET | `/api/users` | admin | create/list users |
| GET | `/api/documents` | session | document/field catalogue |
| POST | `/api/documents/evaluate` | session | **masked document for caller's role** |
| GET | `/api/documents/records` | session | deposited documents, masked for caller's role |
| POST | `/api/documents/records` | Super Admin, Admin, Accountant | deposit a structured document (known fields only) |
| POST | `/api/documents/records/seed` | Super Admin, Admin, Accountant | load 6 fake invoices (idempotent) |
| POST | `/api/assistant/ask` | session | **ask a question; answered from the masked view only** |
| GET/PUT | `/api/rules` | session / admin | field rules (audit logs old → new effect) |
| POST | `/api/events` | session | SIEM ingestion |
| GET | `/api/events` | admin | list events |
| GET | `/api/alerts` | session | detections + status (non-admins: their own role only) |
| POST | `/api/alerts/:id/status` | admin | acknowledge / resolve |
| GET | `/api/audit` | admin | hash-chained audit + verification |

MFA endpoints: `POST /api/auth/mfa/enroll`, `POST /api/auth/mfa/confirm`,
`POST /api/auth/mfa/disable`. OIDC endpoints: `GET /api/auth/oidc/login`,
`GET /api/auth/oidc/callback`.

## Dashboard connection

In development the dashboard (`cd app && pnpm dev`) calls `/api` on its own
origin and Vite proxies it to `http://localhost:8787` — no CORS needed and
the session cookie stays same-site. When the dashboard is served from
another origin, set `VITE_VIGIA_API=https://api.example.com` at build time
and `VIGIA_APP_ORIGIN=https://app.example.com` (comma-separated list) on the
server: matching origins receive credentialed CORS headers and `OPTIONS`
preflight is answered.

With the API reachable, `/api/auth/me` guards the dashboard: unauthenticated
visitors are sent to `/sign-in`, which posts to the real `/api/auth/login`
(and shows a TOTP field when the account has MFA). When the API is
unreachable, the dashboard says so and shows no data.

`POST /api/documents/records/seed` loads 6 fake invoices (1 paid, 1 pending,
4 unpaid with various overdue days) so the assistant's unpaid/total/reminder answers
are meaningful. Only Super Admin, Admin and Accountant may deposit documents
or seed.

## Tests

```bash
node --test "server/test/*.test.mjs"   # integration tests
# Postgres smoke test (CI, needs a running Postgres + pg installed in server/):
DATABASE_URL=postgres://vigia:vigia@localhost:5432/vigia node server/test/pg-smoke.mjs
```

## Production notes (honest limits)

- Create the first account before the server can be reached from a network.
- Put behind HTTPS reverse proxy, set `VIGIA_SECURE_COOKIES=1` and
  `VIGIA_TRUST_PROXY=1`. The proxy must add the visitor's address to
  `X-Forwarded-For`.
- Audit chain detects an edit or a deletion in the middle, not that the newest
  entries were cut off; for legal-grade proof add external
  anchoring/WORM export and KMS signing.
- MFA TOTP + SSO OIDC are implemented (see below). Still add password reset,
  recovery codes, group→role mapping and per-tenant isolation before
  selling to multiple clients. GDPR: DPA, retention, data residency.

## MFA TOTP

- `POST /api/auth/mfa/enroll` (session) → secret + `otpauth://` URL for
  authenticator apps. Refused while MFA is on: disable it first, with a code. `POST /api/auth/mfa/confirm {code}` activates it.
  `POST /api/auth/mfa/disable {code}` removes it.
- Login then requires `totp` in the login body; without it:
  `401 {error:"mfa_required"}` (no session issued).
- Set `VIGIA_SECRET_KEY` (64 hex chars) to encrypt MFA secrets at rest
  (AES-256-GCM). Without it, secrets are stored in plain text — dev only.
- No recovery codes yet: an admin must reset a locked-out user in the
  database.

## SSO OIDC (generic)

Set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
`OIDC_REDIRECT_URI`, optional `OIDC_DEFAULT_ROLE` (default
*Customer Service*), `OIDC_ALLOWED_DOMAIN`, `VIGIA_APP_URL`.
Written for any OIDC provider (Entra ID, Google Workspace, Keycloak, Auth0,
Okta…), but tested against a mock only. The first sign-in needs
`email_verified: true` in the token; some providers leave it out unless
configured. After that, the account is tied to the provider's own user id.
Authorization-code flow, state+nonce enforced, id_token RS256 verified
against provider JWKS (iss/aud/exp/nonce checked), first login
auto-provisions the user with the default role (only when
`OIDC_ALLOWED_DOMAIN` is set), session cookie set,
redirect to `VIGIA_APP_URL`. Register redirect URI
`https://<host>/api/auth/oidc/callback` at the provider.
Not yet: PKCE (confidential client secret is used), refresh tokens,
group→role mapping, logout propagation.

## Postgres / HA

SQLite by default. Set `DATABASE_URL=postgres://…` (and `cd server &&
npm install pg`; the Docker image already includes it) to run on Postgres —
same schema/SQL, CI smoke-tests it against Postgres 16.
Locally: `docker compose --profile postgres up --build` (API on :8788).
HA guidance: use managed Postgres (RDS/Cloud SQL/Neon) or Patroni with a
replica + automated failover, PgBouncer if many API replicas,
`pg_dump`/PITR backups tested by restore. Honest limit: the audit hash chain
assumes a single writer — run one API replica for writes, or add a Postgres
advisory lock around audit append before scaling writers. Multi-tenant
isolation is still not implemented.

## CI / Docker

`.github/workflows/ci.yml` runs on GitHub: server tests, Postgres 16 service
smoke test (`server/test/pg-smoke.mjs`: bootstrap, login, seed, assistant
question, audit chain), dashboard job (`pnpm install`, `pnpm test:unit`,
`pnpm build`), and `docker build` + container smoke test (health +
bootstrap) on every push/PR. The dashboard job only runs unit tests and the
build; browser component tests (`pnpm test`) are not part of CI yet. The
image creates `/data` owned by the `node` user so the mounted SQLite database
is writable by the non-root process.
