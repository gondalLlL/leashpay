# LeashPay

**Don't trust the agent. Read its leash.**

LeashPay is an autonomous payout agent for Celo mainnet. It does one real job:
a freelancer in Indonesia receives client income in USD₮, and the agent
converts it to IDRX on **Textile FX** and pays it out to the freelancer's
personal wallet — but only inside limits that are enforced **on-chain**, by a
leash contract the agent cannot change, bypass, or talk its way around.

Built for Celo's *Agents Open for Business* hackathon (Nov–Dec 2026):
Track 1 · Stablecoin Corridors, with the leash pattern aimed at
Track 4 · Smart Agentic Wallets.

## The job

- **Named user:** Muhammad Farhan, a freelancer in Indonesia. Clients pay him
  in USD₮; he spends locally in rupiah.
- **Flow:** agent wallet holds USD₮ → firm quote on Textile FX (RFQ v2,
  wallet-signed proof of control) → swap settles IDRX to the agent → agent
  funds the leash → the leash pays IDRX to the user's personal wallet
  (`0xeEbc…D6FF`, a wallet outside the operating set of owner/agent/leash).
- Every transaction carries the ERC-8021 attribution tag `celo_d70324083c36`
  (the code the Celo Builders platform derives from this repo). There is no
  untagged code path: all sends go through one helper that appends the suffix.

## The leash (two layers)

**Layer 1 — on-chain, `contracts/AgentLeash.sol`.** The leash holds the
payout funds. The agent can move them only through `pay()`, which enforces:

- a global **STOP flag** (the kill switch — set by the owner, the agent halts
  immediately and provably),
- a **token allowlist** and a **recipient allowlist**,
- a **per-transaction cap** and a **per-UTC-day cap** per token.

The owner can reconfigure and withdraw at any time, including while stopped.
The agent can never withdraw, reconfigure, or clear the STOP flag.
`checkPay()` mirrors every rule as a view, so anyone can preflight what the
agent is allowed to do right now.

**Layer 2 — agent-side policy, `src/policy.js`.** A pure, unit-tested policy
engine decides every action before anything is signed: a local kill-switch
file, a mirror of the caps and allowlists, quote-expiry and rate-deviation
bounds for Textile quotes (a firm quote worse than the preview by >1% is
refused). Every decision — allow or deny, with reasons — is written to a
**hash-chained audit log** (`audit-log.jsonl`); tampering breaks the chain
and is detectable with `node src/agent.js verify-log`.

Defense in depth: if the agent's code is compromised or the model goes
rogue, layer 1 still holds. If the agent's key leaks, the blast radius is
the leash balance inside the caps — never the owner's wallet.

## Identity

The agent is registered on **ERC-8004** (Celo mainnet Identity Registry
`0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`); its `agentWallet` is set to
the agent EOA with an EIP-712 `AgentWalletSet` signature. Registration file:
[`agent-registration.json`](./agent-registration.json). See
[`deployment.json`](./deployment.json) for the agent ID and links.

## Run it

```bash
npm install
node scripts/compile.js          # compile AgentLeash (solc-js)
npm test                         # policy + audit-log test suite

node src/agent.js status         # balances + leash state
node src/agent.js convert --usdt 1000000     # convert 1.00 USD₮ -> IDRX (Textile FX)
node src/agent.js deposit --idrx 1500000     # fund the leash with 15,000.00 IDRX
node src/agent.js payout --to 0xeEbc13356FC73911b8389201F379dAb3eA06D6FF --idrx 500000
touch STOP                       # local kill switch: the agent now refuses everything
node src/agent.js verify-log     # verify the audit chain
```

Owner operations (deploy, configure, ERC-8004 registration, STOP on-chain)
live in `scripts/owner.js`. Keys are read from a sealed file outside the
repo (`LEASHPAY_KEYS` env, mode 0600) — never committed.

## On-chain evidence

Filled in by the demo run — see [`deployment.json`](./deployment.json) and
[`demo/EVIDENCE.md`](./demo/EVIDENCE.md): leash deployment, ERC-8004
registration, the tagged Textile conversion, a payout through the leash, and
three provable refusals (over-cap, non-allowlisted recipient, and a payout
attempt while STOP is set on-chain).

## Layout

- `contracts/AgentLeash.sol` — the leash
- `src/policy.js` — agent-side policy engine (pure, tested)
- `src/textile.js` — Textile FX RFQ client (TakerControl EIP-712 auth)
- `src/chain.js` — the single tagged send path
- `src/audit.js` — hash-chained audit log
- `src/agent.js` — agent CLI · `scripts/owner.js` — owner CLI
- `test/policy.test.js` — 17 tests incl. hostile cases

MIT license.
