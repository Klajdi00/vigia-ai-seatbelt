# VIGIA

**A seatbelt for AI agents: it controls what they see, what they spend, and when they stop.**

[![CI](https://github.com/Klajdi00/vigia-ai-seatbelt/actions/workflows/ci.yml/badge.svg)](https://github.com/Klajdi00/vigia-ai-seatbelt/actions/workflows/ci.yml)
[![Node.js 24](https://img.shields.io/badge/Node.js-%E2%89%A524-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![pnpm 12](https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white)](https://pnpm.io)
[![External AI calls](https://img.shields.io/badge/external%20AI%20calls-off%20by%20default-success)](#what-is-real-and-what-is-demo)
[![Status](https://img.shields.io/badge/status-MVP-orange)](#known-limitations)

AI agents are starting to open invoices, read files and make payments. VIGIA
sits between the agent and the company. It hides sensitive fields before the AI
receives anything, lets small payments through, asks a person for the others,
refuses the rest, and stops everything with one button. It is a working
prototype: the AI is simulated by default, and payments move no money.

## Try it in two minutes

You need Node 24 or later and pnpm. No account, no key, no cost.

```bash
cd app && pnpm install && pnpm build && cd ..
node demo/start.mjs   # then open http://localhost:8790
```

Start with **Hack test**. It answers one question: *if your AI were hacked
tonight, how much could a criminal take?* See [`demo/README.md`](demo/README.md)
for a short tour.

![Hack test: €0 if the AI is hacked, €10,000 if a person is also fooled once, and the result of each attack](docs/screenshots/hack-test.png)

![VIGIA overview: a payment waiting for a decision, today's spending and the latest activity](docs/screenshots/overview.png)

## Highlights

- **Field-level partial access** — not all-or-nothing. A role can see a
  document while specific fields are masked (`••••`), hidden entirely, or
  held for approval. Everything else stays usable.
- **Server-side enforcement** — the browser never decides what is allowed.
  Forbidden values never leave the Node process, and a mask is always the same
  eight dots, so it shows neither the length nor any letter.
- **Editable rules** — administrators change field rules from the dashboard
  or `PUT /api/rules`; changes apply immediately and are logged (old value →
  new value).
- **Spending limits for AI agents** — small payments go through, larger ones
  wait for a person, and nothing passes the fixed limits. The first payment to
  any bank account always waits, even a small one, and small payments to the same
  account add up over 24 hours, so a big one can't be cut into slices. Loosening a limit
  needs a second admin. One button stops the AI.
- **Default deny** — any role / document / field combination without an
  explicit rule is refused.
- **Audit trail** — every login, deposit, evaluation, rule change, question
  and alert action is appended to a SHA-256 hash chain with live
  verification. Answers and document names are left out, because the reader of
  the record may not be allowed to see them.
- **Agent SIEM** — events are ingested, detections run over stored events,
  and alerts are queued with acknowledge / resolve status.
- **Honest failures** — when the assistant cannot answer because a required
  field is hidden, it says so and names the missing field instead of
  guessing or leaking.
- **Local & zero-cost by default** — Node 24 built-ins only
  (`node:http`, `node:sqlite`, `node:crypto`), SQLite file database,
  no external API calls, no per-token costs. Postgres is optional.

## What is real and what is demo

| Capability | Status |
|---|---|
| Sign-in (email + password, scrypt), roles, sessions, MFA TOTP, SSO OIDC | **Real** — server-side |
| Structured invoice deposit (known fields only) | **Real** — server-side |
| Per-role field masking / denial / approval hold | **Real** — server-side |
| Assistant: overdue invoices, totals by client, margins, reminder drafts | **Real, deterministic** — local engine, no LLM, no network, no cost |
| Hash-chained audit log + chain verification | **Real** — server-side |
| SIEM ingestion, detections, alert queue | **Real** — server-side |
| AI agent guard: masked reads, spending limits, approvals, stop button | **Real** — server-side, tested. Only on when a model is connected, as in `demo/` |
| The AI model used by the agent guard | **Simulated by default** — a scripted model. Claude can be connected in the demo (`demo/README.md`); tested against a stand-in, not yet with the paid service |
| The bank used by the agent guard | **Simulated** — payments move no money |
| Dashboard | **Real** — every page shows server data; with no server it says so and shows nothing |
| Hack test: attacks a private copy of the company's own rules, assuming the AI is already hacked, and answers in euros | **Real** — runs the same guard code in memory. It covers ten known attacks, not every possible one, and VIGIA tests itself: it is not an outside audit. More attacks can be loaded from a private file (`demo/README.md`) |
| Reading a supplier invoice from a PDF | **Real** — text PDFs in English or French, read inside the browser and never uploaded. A person checks the fields before they are saved |
| Scanned PDFs (OCR), multi-tenancy, client-side encryption | **Not yet** |

The local assistant is **not** a language model. It recognises a handful of
accounting intents in English (unpaid invoices, days overdue, totals by
client, margins, listing documents, reminder drafts) and answers strictly
from the masked view produced by the server. A real LLM can be plugged in
later behind the same interface, receiving exactly the same masked view.

## Architecture

```mermaid
flowchart LR
  U[User browser] -->|session cookie| D[VIGIA dashboard<br/>React · Vite · TanStack Router]
  D -->|/api| A[VIGIA API<br/>Node 24 · zero dependencies]
  A -->|caller role + field rules| P[Field policy engine<br/>app/src/lib/fields.ts]
  P -->|allow / mask / deny / approval| A
  A -->|masked view only| Q[Local answer engine<br/>server/assistant.mjs]
  A --> DB[(SQLite or Postgres<br/>users · documents · rules · audit · SIEM)]
  Q -->|answer + sources| A
```

The server imports the exact same rule code and field catalogue as the
dashboard (`app/src/lib/fields.ts`, `app/src/lib/siem.ts`) through Node's
built-in type stripping, so there is one source of truth and no drift
between what the dashboard shows and what the server enforces.

### Repository layout

| Path | Purpose |
|---|---|
| `server/` | Zero-dependency Node 24 API: auth, MFA, OIDC, masking, deposits, local assistant, SIEM, hash-chained audit. See [`server/README.md`](server/README.md). |
| `app/` | React dashboard (Vite, TanStack Router, shadcn/ui). See [`app/README.md`](app/README.md). |
| `demo/` | The dashboard and API with fictional data and a scripted AI. See [`demo/README.md`](demo/README.md). |
| `docs/screenshots/` | Screenshots used in this README. |
| `.github/workflows/ci.yml` | Server tests, Postgres 16 smoke test, dashboard unit tests + build, Docker build and container smoke test. |

## Quick start without the demo

This starts an empty server with your own account. The AI agent pages stay off,
because no AI is connected: use the demo above to see them.

Prerequisites: **Node ≥ 24**, **pnpm** (for the dashboard), and `curl`
(or any HTTP client).

```bash
# 1. Start the API (port 8787, SQLite database in data/vigia.sqlite)
node server/server.mjs

# 2. Create the first account (Super Admin). Works once only: do it before the
#    server can be reached from a network. Password: min 12 chars.
curl -X POST http://localhost:8787/api/auth/bootstrap \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","name":"Admin","password":"change-me-long-password"}'

# 3. Start the dashboard (second terminal)
cd app
pnpm install
pnpm dev
```

Open <http://localhost:5173> and sign in with the account you created.
In development, Vite proxies `/api` to `http://localhost:8787`, so the
session cookie stays same-origin and no CORS setup is needed.

### Five-minute walkthrough

The quickest look is the demo: [`demo/README.md`](demo/README.md).

With your own server:

1. Sign in as the **Super Admin** and open **Documents**. Add an invoice.
2. Ask a question about it, for example **“What is the total by client?”**.
   The answer is computed from the masked view.
3. Under **People**, add someone with the role `Sales`, then sign in as them.
   The same page now shows masked and hidden fields.
4. As the Super Admin, change a cell under **Access by role**. The assistant
   obeys at once, and **Record** shows the change.

Create additional users (Admin only):

```bash
curl -X POST http://localhost:8787/api/users \
  -H 'content-type: application/json' \
  -H "authorization: Bearer <admin-token>" \
  -d '{"email":"accountant@example.com","name":"Camille Laurent","role":"Accountant","password":"another-long-password"}'
```

Without a reachable API the dashboard says so and shows no data. Nobody can
sign in without the server.

## Default masking rules (Client Invoices)

| Role | Sees | Masked (`••••`) | Hidden |
|---|---|---|---|
| Super Admin, Accountant | all fields | — | — |
| Admin | nothing until a rule is added | — | all fields |
| Sales | Client, Amount | Margin | Client IBAN, Number, Issue Date, Due Date, Status |
| Customer Service | Client, Amount | Client IBAN | Margin, Number, Issue Date, Due Date, Status |

Any field without an explicit rule is **denied by default**. Rules can be
changed with `PUT /api/rules`; every change is written to the audit log with
its previous value and takes effect immediately, including for the
assistant.

The same field-level model covers **all ten document types**: Payslips,
Client Invoices, Employee Records, CRM Clients, Contracts, Health / HR
Records, Support Tickets, Code / Secrets, Finance / Treasury and Emails.
For example, on Payslips: Admin sees identity fields with salaries masked
and IBAN masked; HR sees identity with salaries masked and IBAN hidden;
Accountant gets Net Salary held for approval and everything else hidden;
Payroll and Super Admin see everything; Customer Service is denied the
whole document.

### Roles

`Super Admin`, `Admin`, `Payroll`, `HR`, `Accountant`, `Sales`,
`Customer Service`, `Support`, `Developer`.

The first bootstrapped account is `Super Admin`. Admins create all other
accounts; there is no public self-sign-up. Only Super Admin, Admin and
Accountant may deposit documents or load demo invoices.

## Screenshots

| A payment waiting for a person | What the AI saw and asked for |
|---|---|
| ![Payment review](docs/screenshots/payment-review.png) | ![AI task](docs/screenshots/ai-task.png) |

| AI limits | Access by role |
|---|---|
| ![AI limits](docs/screenshots/ai-limits.png) | ![Access by role](docs/screenshots/access-by-role.png) |

| The sealed record | Dark theme |
|---|---|
| ![Record](docs/screenshots/record.png) | ![Dark theme](docs/screenshots/dark.png) |

## Configuration

Server environment variables (see [`.env.example`](.env.example)):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8787` | API port |
| `VIGIA_DB` | `data/vigia.sqlite` | SQLite database file path |
| `VIGIA_SECURE_COOKIES` | `0` | Set to `1` behind HTTPS to add the `Secure` cookie flag |
| `VIGIA_TRUST_PROXY` | `0` | Set to `1` only behind a reverse proxy that adds the visitor's address to `X-Forwarded-For`. Without it, all visitors behind the proxy share one rate limit |
| `VIGIA_SECRET_KEY` | unset | 64 hex chars (32 bytes); encrypts MFA secrets at rest with AES-256-GCM |
| `DATABASE_URL` | unset | Postgres connection string (`cd server && npm install pg`); SQLite is used when unset |
| `VIGIA_APP_ORIGIN` | unset | Comma-separated browser origins allowed credentialed CORS calls |
| `VIGIA_APP_URL` | `/` | Where to redirect after SSO OIDC login |
| `OIDC_*` | unset | Generic OIDC SSO (issuer, client id/secret, redirect URI, default role, allowed domain). New accounts are created only for the allowed domain |

Dashboard build/dev variables (see [`app/.env.example`](app/.env.example)):

| Variable | Default | Purpose |
|---|---|---|
| `VITE_VIGIA_API` | same origin (`/api`) | API origin when the dashboard is served elsewhere; also set `VIGIA_APP_ORIGIN` on the server |
| `VIGIA_API_PROXY` | `http://localhost:8787` | Target of the Vite dev proxy for `/api` |

In production, serve `app/dist` and the API under the same HTTPS domain
behind a reverse proxy, with `VIGIA_SECURE_COOKIES=1` and
`VIGIA_TRUST_PROXY=1`.

## Docker

```bash
# SQLite
docker compose up --build          # API on :8787

# Postgres profile (API + Postgres)
docker compose --profile postgres up --build   # API on :8788
```

The image is based on `node:24-alpine`, runs as the non-root `node` user,
stores data in the `/data` volume and exposes a health check on
`/api/health`.

## Testing

```bash
# Server: integration tests (auth, MFA, OIDC, masking, assistant, agent guard,
# CORS, audit concurrency, login throttling, role spoofing, …)
node --test "server/test/*.test.mjs"

# Dashboard: unit tests (field rules, policy engine, audit chain, SIEM, storage)
cd app
pnpm test:unit
pnpm typecheck
pnpm build

# Browser component tests (requires Playwright Chromium)
pnpm test:browser:install   # once
pnpm test
```

The Postgres smoke test (`server/test/pg-smoke.mjs`) runs in CI against a
Postgres 16 service. The GitHub Actions workflow also runs the dashboard
unit tests + build and a Docker build + container smoke test.

## Known limitations

- **Deterministic assistant** — no LLM and no free-form understanding, only
  a few predefined English intents. No data is sent to any third party.
- **Structured deposits** — invoice fields are entered through a form or
  loaded from the fictional seed set. A supplier invoice can also be read
  from a text PDF; amounts must be in euros. Scans (OCR) are not read yet.
- **No multi-tenant isolation** — one organisation per instance.
- **Audit chain** — the SHA-256 chain detects an edit or a deletion in the
  middle. It does not detect that the newest entries were cut off, or that
  someone with access to the database rebuilt the whole chain. It assumes a
  single application writer (SQLite or one API replica on Postgres). No external
  anchoring / WORM storage or KMS signing yet.
- **Admins trust each other** — a second admin must confirm looser AI limits,
  but an admin can create another admin account. It is recorded, not blocked.
- **People** — an account can't be disabled or given another role yet, and an
  admin can't end someone's sessions.
- **SSO and MFA** — signing in through SSO relies on your provider's MFA. VIGIA
  doesn't ask for its own code again.
- **Failed payments** — if a bank reported an error, the payment would stay
  "failed" and count against the limit for 24 hours, and nobody could retry it
  from VIGIA. To be built before any real bank is connected.
- **A supplier you already pay** — its new invoices are paid without a person up
  to the automatic limit in 24 hours, even if one of them is fake.
- **What the AI can guess** — when an amount is hidden, the AI gets no reason for
  a refusal, but it still learns that a payment was paid, held or refused.
- **MFA** — no recovery codes and no self-service password reset yet.
  Without `VIGIA_SECRET_KEY`, MFA secrets are stored unencrypted (dev only).
- **Production security** — HTTPS is mandatory, `VIGIA_SECURE_COOKIES=1`
  must be set, backups must be tested, and DPA/GDPR and data residency
  must be handled before any sale.
- **Project status** — working MVP / reference implementation, not a
  certified product.
- **Not independently audited** — the security review so far was done by AI
  tools, not by an outside firm. SSO was tested against a mock provider only.

## License and attribution

VIGIA's own code, including its code under `app/`, is under the
[GNU AGPL v3](LICENSE): you may use, change and share it, and if you offer a
changed version to others, including over a network, you must publish your
changes under the same license. For other terms, open an issue.

The dashboard started from
[shadcn-admin](https://github.com/satnaing/shadcn-admin) by Sat Naing. The
parts that come from it stay under the MIT license: see
[`app/LICENSE`](app/LICENSE) and [`app/NOTICE.md`](app/NOTICE.md).
