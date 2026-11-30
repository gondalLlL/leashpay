'use strict';

// DEMO-ONLY tool: call leash.pay() directly from the agent key, BYPASSING
// the agent-side policy engine. Used once in the demo to prove the on-chain
// leash refuses a payout while STOP is set — the transaction is broadcast
// and reverts on-chain, leaving a permanent failed-tx receipt as evidence.
// Never used in the normal agent flow (src/agent.js always decides first).
//
//   node scripts/raw-pay.js --to 0x… --idrx 100000

const fs = require('node:fs');
const path = require('node:path');
const { encodeFunctionData } = require('viem');
const { loadKeys, walletClient, publicClient } = require('../src/chain');
const { TOKENS } = require('../src/config');
const { tagData } = require('../src/chain');

const ROOT = path.join(__dirname, '..');
const leashArtifact = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'AgentLeash.json'), 'utf8'));
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployment.json'), 'utf8'));

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const { agent } = loadKeys();
  const to = arg('to');
  const amount = BigInt(arg('idrx'));
  const wallet = walletClient(agent);
  const hash = await wallet.sendTransaction({
    to: dep.leash,
    data: tagData(
      encodeFunctionData({ abi: leashArtifact.abi, functionName: 'pay', args: [TOKENS.IDRX.address, to, amount] }),
    ),
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(JSON.stringify({ tx: hash, status: receipt.status }));
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
