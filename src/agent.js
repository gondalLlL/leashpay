'use strict';

// LeashPay agent CLI.
//
//   node src/agent.js status
//   node src/agent.js convert --usdt 1000000            (base units, 6 dp)
//   node src/agent.js deposit --idrx 1500000            (base units, 2 dp)
//   node src/agent.js payout --to 0x… --idrx 500000     (base units, 2 dp)
//   node src/agent.js verify-log
//
// Every action is decided by the policy engine first and written to the
// hash-chained audit log — including refusals. Denied actions are never
// signed. All transactions go through the single tagged send path.

const fs = require('node:fs');
const path = require('node:path');
const { encodeFunctionData, erc20Abi, parseEventLogs } = require('viem');
const { loadKeys, publicClient, sendTagged } = require('./chain');
const { decide } = require('./policy');
const textile = require('./textile');
const { AuditLog } = require('./audit');
const { TOKENS, POLICY } = require('./config');

const ROOT = path.join(__dirname, '..');
const LOG_FILE = path.join(ROOT, 'audit-log.jsonl');
const STOP_FILE = path.join(ROOT, 'STOP');
const DEPLOYMENT_FILE = path.join(ROOT, 'deployment.json');

const leashArtifact = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'AgentLeash.json'), 'utf8'));

function deployment() {
  if (!fs.existsSync(DEPLOYMENT_FILE)) return {};
  return JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, 'utf8'));
}

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function erc20Balance(token, who) {
  return publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });
}

async function leashState() {
  const { leash } = deployment();
  if (!leash) return null;
  const [stopped, agent] = await Promise.all([
    publicClient.readContract({ address: leash, abi: leashArtifact.abi, functionName: 'stopped' }),
    publicClient.readContract({ address: leash, abi: leashArtifact.abi, functionName: 'agent' }),
  ]);
  return { address: leash, stopped, agent };
}

async function buildState() {
  const ls = await leashState();
  const today = new Date().toISOString().slice(0, 10);
  const log = new AuditLog(LOG_FILE);
  return {
    killSwitchFile: fs.existsSync(STOP_FILE),
    leashStopped: ls ? ls.stopped : true, // no leash deployed = treat as stopped
    spentTodayByToken: log.spentOnDay(today),
    nowSeconds: Math.floor(Date.now() / 1000),
  };
}

async function cmdStatus() {
  const { owner, agent } = loadKeys();
  const dep = deployment();
  const rows = [];
  for (const [label, who] of [['owner', owner.address], ['agent', agent.address]]) {
    const celo = await publicClient.getBalance({ address: who });
    const usdt = await erc20Balance(TOKENS.USDT.address, who);
    const idrx = await erc20Balance(TOKENS.IDRX.address, who);
    rows.push({ label, who, CELO: String(celo), USDT: String(usdt), IDRX: String(idrx) });
  }
  if (dep.leash) {
    const usdt = await erc20Balance(TOKENS.USDT.address, dep.leash);
    const idrx = await erc20Balance(TOKENS.IDRX.address, dep.leash);
    const ls = await leashState();
    rows.push({ label: 'leash', who: dep.leash, USDT: String(usdt), IDRX: String(idrx), stopped: ls.stopped });
  }
  console.log(JSON.stringify({ deployment: dep, wallets: rows }, null, 2));
}

async function cmdConvert() {
  const { agent } = loadKeys();
  const log = new AuditLog(LOG_FILE);
  const sellAmount = BigInt(arg('usdt'));
  const state = await buildState();

  const pv = await textile.preview({ sellToken: TOKENS.USDT.address, buyToken: TOKENS.IDRX.address, sellAmount });
  if (pv.status === 'no_quote') {
    log.append('CONVERT_REFUSED', { stage: 'preview', reason: 'NO_QUOTE', sellAmount: String(sellAmount) });
    throw new Error('Textile preview: no_quote');
  }

  const decision = decide(
    { type: 'CONVERT', token: TOKENS.USDT.address, amount: sellAmount, reactor: 'pending', previewRateRay: pv.rateRay },
    state,
    POLICY,
  );
  if (!decision.allow) {
    log.append('CONVERT_REFUSED', { stage: 'policy', reasons: decision.reasons, sellAmount: String(sellAmount) });
    throw new Error('policy denied CONVERT: ' + decision.reasons.join(','));
  }

  const data = await textile.requestQuote(agent, {
    sellToken: TOKENS.USDT.address,
    buyToken: TOKENS.IDRX.address,
    sellAmount,
  });
  if (data.status === 'no_quote') {
    log.append('CONVERT_REFUSED', { stage: 'request', reason: data.reason || 'NO_QUOTE' });
    throw new Error('Textile request: no_quote ' + (data.reason || ''));
  }
  const { rfqId, claimToken, quote, transactions } = data;

  // Re-decide with the firm quote bound in: reactor, expiry, rate deviation.
  const firm = decide(
    {
      type: 'CONVERT',
      token: TOKENS.USDT.address,
      amount: sellAmount,
      reactor: quote.reactor,
      quoteExpiresAt: Math.floor(new Date(quote.expiresAt).getTime() / 1000),
      quoteRateRay: quote.rateRay,
      previewRateRay: pv.rateRay,
    },
    await buildState(),
    POLICY,
  );
  if (!firm.allow) {
    log.append('CONVERT_REFUSED', { stage: 'firm-quote', reasons: firm.reasons, rfqId });
    throw new Error('policy denied firm quote: ' + firm.reasons.join(','));
  }

  // Approve takerPays to the reactor if needed (USDT-style: reset first).
  const required = BigInt(quote.takerPays);
  const allowance = await publicClient.readContract({
    address: TOKENS.USDT.address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [agent.address, quote.reactor],
  });
  if (allowance < required) {
    if (allowance > 0n) {
      await sendTagged(agent, {
        to: TOKENS.USDT.address,
        data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [quote.reactor, 0n] }),
      });
    }
    const ap = await sendTagged(agent, {
      to: TOKENS.USDT.address,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [quote.reactor, required] }),
    });
    log.append('APPROVAL_SENT', { spender: quote.reactor, amount: String(required), tx: ap.hash });
  }

  // Broadcast the swap exactly as returned, plus our attribution suffix.
  const swap = await sendTagged(agent, { to: transactions.swap.to, data: transactions.swap.data });
  log.append('CONVERT_EXECUTED', {
    rfqId,
    sellAmount: String(sellAmount),
    buyAmount: quote.buyAmount,
    takerPays: quote.takerPays,
    rateRay: quote.rateRay,
    tx: swap.hash,
  });
  await textile.submitHash(rfqId, claimToken, swap.hash);
  const final = await textile.getStatus(rfqId, claimToken);
  log.append('CONVERT_SETTLED', { rfqId, status: final.status, settled: final.settled || final });
  console.log(JSON.stringify({ rfqId, tx: swap.hash, buyAmount: quote.buyAmount, status: final.status }, null, 2));
}

async function cmdDeposit() {
  const { agent } = loadKeys();
  const log = new AuditLog(LOG_FILE);
  const { leash } = deployment();
  if (!leash) throw new Error('leash not deployed');
  const amount = BigInt(arg('idrx'));
  const { hash, receipt } = await sendTagged(agent, {
    to: TOKENS.IDRX.address,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [leash, amount] }),
  });
  if (receipt.status !== 'success') throw new Error('deposit reverted');
  log.append('LEASH_FUNDED', { token: TOKENS.IDRX.address, amount: String(amount), tx: hash });
  console.log(JSON.stringify({ tx: hash, amount: String(amount) }));
}

async function cmdPayout() {
  const { agent } = loadKeys();
  const log = new AuditLog(LOG_FILE);
  const { leash } = deployment();
  if (!leash) throw new Error('leash not deployed');
  const to = arg('to');
  const amount = BigInt(arg('idrx'));
  const state = await buildState();

  const decision = decide({ type: 'PAY', token: TOKENS.IDRX.address, to, amount }, state, POLICY);
  log.append('PAY_DECISION', { to, amount: String(amount), allow: decision.allow, reasons: decision.reasons });
  if (!decision.allow) throw new Error('policy denied PAY: ' + decision.reasons.join(','));

  // On-chain preflight: the leash itself must agree.
  const [ok, reason] = await publicClient.readContract({
    address: leash,
    abi: leashArtifact.abi,
    functionName: 'checkPay',
    args: [TOKENS.IDRX.address, to, amount],
  });
  if (!ok) {
    log.append('PAY_REFUSED', { stage: 'leash-checkPay', reason, to, amount: String(amount) });
    throw new Error('leash checkPay refused: ' + reason);
  }

  const { hash, receipt } = await sendTagged(agent, {
    to: leash,
    data: encodeFunctionData({
      abi: leashArtifact.abi,
      functionName: 'pay',
      args: [TOKENS.IDRX.address, to, amount],
    }),
  });
  if (receipt.status !== 'success') throw new Error('payout reverted on-chain');
  const events = parseEventLogs({ abi: leashArtifact.abi, logs: receipt.logs, eventName: 'Paid' });
  log.append('PAY_EXECUTED', { token: TOKENS.IDRX.address, to, amount: String(amount), tx: hash, events: events.length });
  console.log(JSON.stringify({ tx: hash, to, amount: String(amount) }));
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'status') return cmdStatus();
  if (cmd === 'convert') return cmdConvert();
  if (cmd === 'deposit') return cmdDeposit();
  if (cmd === 'payout') return cmdPayout();
  if (cmd === 'verify-log') {
    console.log(JSON.stringify(AuditLog.verify(LOG_FILE)));
    return;
  }
  console.error('usage: agent.js <status|convert|deposit|payout|verify-log>');
  process.exit(2);
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
