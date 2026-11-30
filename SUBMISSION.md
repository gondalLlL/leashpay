# LeashPay — submission draft (loops.house)

**Project name:** LeashPay
**Repo:** https://github.com/gondalLlL/leashpay
**Tracks:** 1 · Stablecoin Corridors (primary) — 4 · Smart Agentic Wallets (Altana)
**Payout wallet:** 0x6d535f61Ee15132815293dD63CefB2f94f5073e8
**PayTo (x402) address:** 0x578ECcBAA9F7ce591Ee904EcA6b979d38637b189 (agent wallet)
**Attribution code:** celo_d70324083c36 (derived from this repo; asserted in code at startup)

## One-liner
Don't trust the agent. Read its leash. An autonomous payout agent converts a
freelancer's USD₮ income to IDRX on Textile FX and pays it out — inside
limits enforced on-chain, twice over.

## The job and the named user
Muhammad Farhan is a freelancer in Indonesia. Clients pay him in USD₮; he
spends locally in rupiah. LeashPay is his payout agent: it takes a firm
Textile FX quote (USD₮ → IDRX, wallet-signed proof of control), settles the
swap, funds a payout vault, and pays IDRX into his personal wallet
(0xeEbc…D6FF — outside the operating set of owner/agent/leash). Every step is
a tagged mainnet transaction; see demo/EVIDENCE.md.

## Why a leash
An agent with a wallet key is one prompt-injection away from an empty
wallet. LeashPay's answer is enforcement the agent cannot edit:

1. **AgentLeash contract** (ours, on Celo mainnet) holds the payout funds.
   The agent moves them only through `pay()`, which enforces a STOP flag,
   token + recipient allowlists, and per-transaction and daily caps — all
   on-chain. The owner can stop, reconfigure, and withdraw at any time; the
   agent can do none of those.
2. **Altana session key** (Track 4): payouts are executed from the owner's
   Altana smart agentic wallet by a session key whose on-chain permissions
   allow calls to the leash contract only, with its own spend cap and
   expiry, recorded in the Keystore. Revoking the session halts payouts at
   the wallet layer even while the leash is live.
3. **Agent-side policy + audit**: a unit-tested policy engine refuses bad
   actions before signing (kill-switch file, quote expiry, >1% rate
   deviation vs preview), and every decision lands in a hash-chained audit
   log anyone can verify.

## Proof, not promises (all on Celo mainnet, all tagged)
- Leash deployment + configuration — see deployment.json
- ERC-8004 registration of the agent, agentWallet set by EIP-712 signature
- A real Textile FX conversion: 1.00 USD₮ → ≈18,386 IDRX (RFQ v2, settled)
- Payouts through the leash to the user's wallet
- A payout broadcast while STOP was set — **reverted on-chain** (failed tx
  in EVIDENCE.md); payouts resume after the owner clears STOP
- An Altana session grant (Keystore-registered), a payout executed through
  it, a revocation, and a post-revocation execute that fails

## Traction
Tagged onchain activity from the agent wallet + leash (Celoscan links in
demo/EVIDENCE.md); the user is real, the job is real, the amounts are small
because the caps are the point.

## What's next
Per-corridor payout schedules (cNGN, wBRL, wARS are one config change away),
x402 service purchases from inside the same leash, and a Prezenti Frontier
application to harden this into infrastructure other agents can rent.
