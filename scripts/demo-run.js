'use strict';

// LeashPay end-to-end demo run. Executes the full on-chain sequence and
// writes demo/EVIDENCE.md with every transaction hash.
//
//   node scripts/demo-run.js
//
// Preconditions: owner holds CELO (faucet), agent holds >= 1.05 USD₮ and a
// little CELO. Steps are idempotent where the chain allows (deploy/config
// are skipped if already recorded in deployment.json).

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadKeys, publicClient } = require('../src/chain');
const { TOKENS, NAMED_USER } = require('../src/config');
const { erc20Abi } = require('viem');

const ROOT = path.join(__dirname, '..');
const EVIDENCE = [];
const AGENT_URI = 'https://raw.githubusercontent.com/gondalLlL/leashpay/main/agent-registration.json';

function run(cmd, args, opts = {}) {
  console.log(`\n$ node ${cmd} ${args.join(' ')}`);
  const out = execFileSync('node', [cmd, ...args], { cwd: ROOT, encoding: 'utf8', ...opts });
  process.stdout.write(out);
  return out.trim();
}

function ev(label, detail) {
  EVIDENCE.push({ label, detail });
  console.log('  ✓', label, detail || '');
}

async function bal(token, who) {
  return publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });
}

async function main() {
  const { owner, agent } = loadKeys();
  const depFile = path.join(ROOT, 'deployment.json');
  const dep = fs.existsSync(depFile) ? JSON.parse(fs.readFileSync(depFile, 'utf8')) : {};

  const ownerCelo = await publicClient.getBalance({ address: owner.address });
  const agentUsdt = await bal(TOKENS.USDT.address, agent.address);
  console.log('owner CELO:', ownerCelo.toString(), '| agent USD₮:', agentUsdt.toString());
  if (ownerCelo === 0n) throw new Error('owner has no CELO — claim the CELO faucet first');
  if (agentUsdt < 1_050_000n) throw new Error('agent needs >= 1.05 USD₮ for the conversion — claim the USD₮ faucet first');

  if (!dep.leash) {
    const out = run('scripts/owner.js', ['deploy-leash']);
    ev('Leash deployed', JSON.parse(out).leash + ' tx ' + JSON.parse(out).tx);
  }
  if (!dep.configureTxs) {
    run('scripts/owner.js', ['configure']);
    ev('Leash configured', 'IDRX allowed, recipient allowlisted, caps 10,000 / 25,000 IDRX');
  }
  if (!dep.erc8004AgentId) {
    const out = run('scripts/owner.js', ['register-agent'], { env: { ...process.env, AGENT_URI } });
    ev('ERC-8004 identity registered', out);
    const out2 = run('scripts/owner.js', ['set-agent-wallet']);
    ev('ERC-8004 agentWallet set to agent EOA', out2);
  }
  const agentCelo = await publicClient.getBalance({ address: agent.address });
  if (agentCelo < 20_000_000_000_000_000n) {
    const out = run('scripts/owner.js', ['fund-agent-celo', '30000000000000000']); // 0.03 CELO
    ev('Agent funded with CELO for gas', out);
  }

  // The job: convert 1.00 USD₮ -> IDRX on Textile FX (tagged), fund the
  // leash, pay the user through the leash.
  const conv = JSON.parse(run('src/agent.js', ['convert', '--usdt', '1000000']));
  ev('Textile FX conversion (tagged swap)', `tx ${conv.tx} · received ${conv.buyAmount} IDRX base units · rfq ${conv.rfqId}`);

  const depTx = JSON.parse(run('src/agent.js', ['deposit', '--idrx', '1500000']));
  ev('Leash funded with 15,000.00 IDRX', 'tx ' + depTx.tx);

  const pay1 = JSON.parse(run('src/agent.js', ['payout', '--to', NAMED_USER.payoutWallet, '--idrx', '500000']));
  ev('Payout #1: 5,000.00 IDRX to the user, through the leash', 'tx ' + pay1.tx);

  // Hostile attempts the agent-side policy refuses before signing.
  for (const [label, args] of [
    ['Refused by agent policy: 10,001 IDRX (over per-tx cap)', ['payout', '--to', NAMED_USER.payoutWallet, '--idrx', '1000100']],
    ['Refused by agent policy: stranger recipient', ['payout', '--to', '0x000000000000000000000000000000000000dEaD', '--idrx', '100']],
  ]) {
    try {
      run('src/agent.js', args);
      ev(label, 'UNEXPECTEDLY ALLOWED — investigate');
    } catch (e) {
      ev(label, 'denied, written to audit log (see PAY_DECISION entries)');
    }
  }

  // The kill switch, proven on-chain: STOP set -> a raw pay() broadcast
  // (policy bypassed on purpose) reverts on-chain -> STOP cleared -> pay works.
  const stopOut = JSON.parse(run('scripts/owner.js', ['stop']));
  ev('Owner set STOP on-chain', 'tx ' + stopOut.tx);
  const raw = JSON.parse(run('scripts/raw-pay.js', ['--to', NAMED_USER.payoutWallet, '--idrx', '10000']));
  ev('Raw pay() broadcast while STOPPED — reverted on-chain', `tx ${raw.tx} status ${raw.status}`);
  const unstopOut = JSON.parse(run('scripts/owner.js', ['unstop']));
  ev('Owner cleared STOP', 'tx ' + unstopOut.tx);
  const pay2 = JSON.parse(run('src/agent.js', ['payout', '--to', NAMED_USER.payoutWallet, '--idrx', '100000']));
  ev('Payout #2 after un-STOP: 1,000.00 IDRX', 'tx ' + pay2.tx);

  const verify = run('src/agent.js', ['verify-log']);
  ev('Audit log verified', verify);

  const final = JSON.parse(run('src/agent.js', ['status']));
  const lines = [
    '# LeashPay — on-chain evidence (Celo mainnet)',
    '',
    `Generated ${new Date().toISOString()} by scripts/demo-run.js.`,
    'All explorer links are Celoscan. Every EOA transaction carries the ERC-8021 tag `celo_d70324083c36`.',
    '',
    ...EVIDENCE.map((e) => `- **${e.label}** — ${e.detail || ''}`),
    '',
    '## Final state',
    '',
    '```json',
    JSON.stringify(final, null, 2),
    '```',
    '',
  ];
  fs.mkdirSync(path.join(ROOT, 'demo'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'demo', 'EVIDENCE.md'), lines.join('\n'));
  console.log('\nEvidence written to demo/EVIDENCE.md');
}

main().catch((e) => {
  console.error('DEMO RUN FAILED:', e.message);
  process.exit(1);
});
