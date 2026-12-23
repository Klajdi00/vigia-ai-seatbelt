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

The AI is a script, and payments move no money. Data stays in memory and disappears when the demo closes.

Not built yet: a real AI model, a real bank, controlling a computer's screen and mouse, or watching closed apps such as Skydive.
