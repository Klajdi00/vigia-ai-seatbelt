# VIGIA dashboard

**Your AI only sees what it is allowed to see.**

A React dashboard for field-level partial access and agent SIEM, built with
Vite, TanStack Router, Tailwind CSS and shadcn/ui. For the full project
overview, architecture, API and setup instructions, see the
[root README](../README.md).

## What is in the dashboard

Every page shows data from the VIGIA server, and each role sees only the pages
it can use. The server checks every request again.

- **Overview** — payments waiting for a decision, today's spending, activity.
- **Payments** — approve or refuse what the AI asked for.
- **AI tasks** — give a task and follow what the AI saw and asked for.
- **Documents** — the masked view for your role, and the local assistant.
- **AI limits** — spending limits and the fields the AI may see. Loosening one
  needs a second admin.
- **Access by role**, **Alerts**, **Record**, **People**.

The pages are in `src/features/console`. The rules shared with the server are
in `src/lib/fields.ts` and `src/lib/siem.ts`.

## Run

```bash
pnpm install
pnpm dev             # http://localhost:5173, proxies /api to http://localhost:8787
pnpm test:unit       # unit tests (policy, audit chain, SIEM, fields, storage)
pnpm typecheck
pnpm build
pnpm lint
```

If the API is unreachable, the dashboard says so and shows no data.

## Open-source base

Built on [shadcn-admin](https://github.com/satnaing/shadcn-admin) by Sat
Naing, MIT license (commercial use permitted). Attribution is kept in
[`LICENSE`](LICENSE) and [`NOTICE.md`](NOTICE.md).
