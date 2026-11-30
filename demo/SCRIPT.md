# Demo video script — LeashPay (target 100–115 s)

House style: real-terminal screencast, dark background, monospace, hard
cuts, minimal lower-thirds, one soft-pink accent (#f5a3c0). No gradients,
no sparkles, no badges. Narration: female TTS (Aria via edge-tts if
reachable, else Piper en_US-amy-medium — record which one shipped).

## Shots

1. **Title (0:00–0:06)** — terminal types `leashpay`. Lower-third: "LeashPay — don't trust the agent. Read its leash."
   Narration: "This is LeashPay: a payout agent on Celo that works inside limits enforced by the chain itself."
2. **The job (0:06–0:20)** — `node src/agent.js status` shows the wallets; lower-third names the user.
   Narration: "Farhan, a freelancer in Indonesia, is paid in Tether dollars. He spends in rupiah. The agent converts and pays him — that's the whole job."
3. **The conversion (0:20–0:40)** — `convert --usdt 1000000` runs; preview, firm quote, swap hash; cut to Celoscan tx with the attribution tag visible.
   Narration: "It takes a firm quote on Textile FX, signs proof it controls the wallet, and settles. One dollar becomes about eighteen thousand IDRX, in one tagged mainnet transaction."
4. **The payout (0:40–0:55)** — `deposit`, then `payout` through the leash; Celoscan `Paid` event.
   Narration: "The money moves into the leash — a contract that holds payout funds. The agent can pay only through it: allowlisted token, allowlisted recipient, per-payment and daily caps."
5. **The refusals (0:55–1:15)** — over-cap attempt and stranger-recipient attempt refused by the policy engine; audit log entries on screen.
   Narration: "Ask for too much, or pay a stranger, and the agent refuses before it ever signs. Every refusal is written to a hash-chained audit log."
6. **The kill switch (1:15–1:40)** — owner sets STOP; raw pay broadcast → failed tx on Celoscan; owner clears STOP; payout succeeds.
   Narration: "And if the owner pulls the leash — one transaction sets STOP on-chain. Even a raw broadcast that skips the agent's own policy reverts. Clear the flag, and work resumes."
7. **Second leash + close (1:40–1:55)** — Altana Keystore page for the session key (calls = leash only, cap, expiry); revoke; execute fails.
   Narration: "Payouts run through an Altana session key that can call nothing but the leash. Revoke it, and the agent stops at the wallet layer too. Two leashes, both on-chain. Don't trust the agent — read its leash."
