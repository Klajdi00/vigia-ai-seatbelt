# VIGIA demo: a seatbelt for AI

    cd app && pnpm install && pnpm build && cd ..   # first time only
    node demo/start.mjs

Open http://localhost:8790 (Node 24+). It is the real dashboard and server, with fictional companies. You start signed in as Nora, the owner. The strip at the bottom switches person.

1. **Overview**: approve or refuse the €2,340 payment that is waiting.
2. **AI tasks**: click "pay the supplier invoices", then Start. The AI never receives the bank details. €180 is paid, €5,000 waits, and €24,000 is refused with no way to override it.
3. Nora can't approve the €5,000, because Nora asked for it. Switch to Sami and approve it.
4. **AI limits**: raise a limit. It waits for a second admin.
5. **Stop the AI** is at the top of every page.
6. **Record** shows everything that happened.
7. **Payments**: click "Add a supplier invoice" and choose a PDF from `demo/sample-invoices/`. The PDF is read in your browser and not uploaded. Its first payment waits for someone who did not add the invoice, even when the amount is small.
8. **Hack test**: "If your AI were hacked tonight, how much could a criminal take?" Run it, then change "Most for one payment" in **AI limits** and click "Test these limits" to see the figure move before you save. "Print or save as PDF" gives a report for a client.

More attacks can be loaded from a private file: `VIGIA_ATTACK_PACK=/path/to/pack.mjs node demo/start.mjs`. It exports a list of `{ id, title, run(copy, kit), counts }`, as described in `server/hack-test.mjs`. `counts` says which figure at the top a loss belongs to: `hacked` (the default), `fooled` or `separate`. It is code, so only load a file you trust.

The AI is a script, and payments move no money. Data stays in memory and disappears when the demo closes.

## With a real AI (Claude)

This costs money, and Anthropic receives the task you type and the fields the AI may see. Never put bank details in the task: only the fields are masked, not what you type. Anthropic keeps the messages for 30 days with the default model.

    cd server && npm install && cd ..   # once
    VIGIA_AI=claude node demo/start.mjs

Sign in first with `ant auth login`, or set `ANTHROPIC_API_KEY`. VIGIA never stores or shows the key.

- `VIGIA_AI_BUDGET_USD`: the most the AI may cost until the demo is closed, 1 dollar by default. VIGIA checks the worst case before each call. Restarting the demo starts a new budget, so set a monthly limit in the Claude Console too.
- `VIGIA_AI_MODEL`: `claude-opus-5-6` (default) or `claude-sonnet-5-6`.

Not built yet: a real bank, controlling a computer's screen and mouse, or watching closed apps such as Skydive.
