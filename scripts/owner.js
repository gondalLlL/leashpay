'use strict';

// Owner operations for LeashPay.
//
//   node scripts/owner.js deploy-leash
//   node scripts/owner.js configure
//   node scripts/owner.js register-agent          (ERC-8004, from owner)
//   node scripts/owner.js set-agent-wallet        (point identity at the agent EOA)
//   node scripts/owner.js stop | unstop
//   node scripts/owner.js fund-agent-celo <amountWei>
//
// Every transaction goes through the tagged send path.

const fs = require('node:fs');
const path = require('node:path');
const { encodeFunctionData, encodeDeployData, parseEventLogs } = require('viem');
const { loadKeys, publicClient, sendTagged } = require('../src/chain');
const { TOKENS, ERC8004, NAMED_USER } = require('../src/config');

const ROOT = path.join(__dirname, '..');
const DEPLOYMENT_FILE = path.join(ROOT, 'deployment.json');
const leashArtifact = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'AgentLeash.json'), 'utf8'));

const IDENTITY_ABI = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable', inputs: [{ name: 'agentURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  { type: 'function', name: 'setAgentURI', stateMutability: 'nonpayable', inputs: [{ name: 'agentId', type: 'uint256' }, { name: 'newURI', type: 'string' }], outputs: [] },
  { type: 'function', name: 'setAgentWallet', stateMutability: 'nonpayable', inputs: [{ name: 'agentId', type: 'uint256' }, { name: 'newWallet', type: 'address' }, { name: 'deadline', type: 'uint256' }, { name: 'signature', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'getAgentWallet', stateMutability: 'view', inputs: [{ name: 'agentId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }] },
  { type: 'event', name: 'Registered', inputs: [{ name: 'agentId', type: 'uint256', indexed: true }, { name: 'agentURI', type: 'string' }, { name: 'owner', type: 'address', indexed: true }] },
];

function saveDeployment(patch) {
  const cur = fs.existsSync(DEPLOYMENT_FILE) ? JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, 'utf8')) : {};
  const next = { ...cur, ...patch };
  fs.writeFileSync(DEPLOYMENT_FILE, JSON.stringify(next, null, 2));
  return next;
}

function deployment() {
  return fs.existsSync(DEPLOYMENT_FILE) ? JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, 'utf8')) : {};
}

async function deployLeash() {
  const { owner, agent } = loadKeys();
  const data = encodeDeployData({ abi: leashArtifact.abi, bytecode: leashArtifact.bytecode, args: [agent.address] });
  const { hash, receipt } = await sendTagged(owner, { data });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('deploy failed');
  saveDeployment({ leash: receipt.contractAddress, leashDeployTx: hash, chainId: 42220 });
  console.log(JSON.stringify({ leash: receipt.contractAddress, tx: hash }));
}

async function configure() {
  const { owner } = loadKeys();
  const { leash } = deployment();
  if (!leash) throw new Error('deploy first');
  const calls = [
    { fn: 'setTokenAllowed', args: [TOKENS.IDRX.address, true] },
    { fn: 'setRecipientAllowed', args: [NAMED_USER.payoutWallet, true] },
    // per-tx 10,000.00 IDRX, daily 25,000.00 IDRX (2 dp base units)
    { fn: 'setCaps', args: [TOKENS.IDRX.address, 1_000_000n, 2_500_000n] },
  ];
  const txs = [];
  for (const c of calls) {
    const { hash } = await sendTagged(owner, {
      to: leash,
      data: encodeFunctionData({ abi: leashArtifact.abi, functionName: c.fn, args: c.args }),
    });
    txs.push({ fn: c.fn, tx: hash });
  }
  saveDeployment({ configureTxs: txs });
  console.log(JSON.stringify(txs, null, 2));
}

async function registerAgent() {
  const { owner } = loadKeys();
  const uri = process.env.AGENT_URI;
  if (!uri) throw new Error('set AGENT_URI (URL of agent-registration.json)');
  const { hash, receipt } = await sendTagged(owner, {
    to: ERC8004.identityRegistry,
    data: encodeFunctionData({ abi: IDENTITY_ABI, functionName: 'register', args: [uri] }),
  });
  if (receipt.status !== 'success') throw new Error('register reverted');
  const events = parseEventLogs({ abi: IDENTITY_ABI, logs: receipt.logs, eventName: 'Registered' });
  const agentId = events[0]?.args?.agentId;
  saveDeployment({ erc8004AgentId: agentId !== undefined ? String(agentId) : null, erc8004RegisterTx: hash });
  console.log(JSON.stringify({ agentId: agentId !== undefined ? String(agentId) : null, tx: hash }));
}

async function setAgentWallet() {
  const { owner, agent } = loadKeys();
  const dep = deployment();
  const agentId = BigInt(dep.erc8004AgentId);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 240); // < 5 min max
  const signature = await agent.signTypedData({
    domain: { name: 'ERC8004IdentityRegistry', version: '1', chainId: 42220, verifyingContract: ERC8004.identityRegistry },
    types: {
      AgentWalletSet: [
        { name: 'agentId', type: 'uint256' },
        { name: 'newWallet', type: 'address' },
        { name: 'owner', type: 'address' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'AgentWalletSet',
    message: { agentId, newWallet: agent.address, owner: owner.address, deadline },
  });
  const { hash } = await sendTagged(owner, {
    to: ERC8004.identityRegistry,
    data: encodeFunctionData({
      abi: IDENTITY_ABI,
      functionName: 'setAgentWallet',
      args: [agentId, agent.address, deadline, signature],
    }),
  });
  const w = await publicClient.readContract({
    address: ERC8004.identityRegistry, abi: IDENTITY_ABI, functionName: 'getAgentWallet', args: [agentId],
  });
  saveDeployment({ erc8004SetWalletTx: hash, erc8004AgentWallet: w });
  console.log(JSON.stringify({ tx: hash, agentWallet: w }));
}

async function setStopped(flag) {
  const { owner } = loadKeys();
  const { leash } = deployment();
  const { hash } = await sendTagged(owner, {
    to: leash,
    data: encodeFunctionData({ abi: leashArtifact.abi, functionName: 'setStopped', args: [flag] }),
  });
  console.log(JSON.stringify({ stopped: flag, tx: hash }));
  return hash;
}

async function setAgent() {
  const { owner } = loadKeys();
  const { leash } = deployment();
  const target = process.argv[3];
  const { hash } = await sendTagged(owner, {
    to: leash,
    data: encodeFunctionData({ abi: leashArtifact.abi, functionName: 'setAgent', args: [target] }),
  });
  saveDeployment({ leashAgent: target, leashAgentTx: hash });
  console.log(JSON.stringify({ agent: target, tx: hash }));
}

async function fundAgentCelo() {
  const { owner, agent } = loadKeys();
  const amount = BigInt(process.argv[3]);
  const { hash } = await sendTagged(owner, { to: agent.address, data: '0x', value: amount });
  console.log(JSON.stringify({ tx: hash, to: agent.address, amount: String(amount) }));
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'deploy-leash') return deployLeash();
  if (cmd === 'configure') return configure();
  if (cmd === 'register-agent') return registerAgent();
  if (cmd === 'set-agent-wallet') return setAgentWallet();
  if (cmd === 'stop') return setStopped(true);
  if (cmd === 'unstop') return setStopped(false);
  if (cmd === 'fund-agent-celo') return fundAgentCelo();
  if (cmd === 'set-agent') return setAgent();
  console.error('usage: owner.js <deploy-leash|configure|register-agent|set-agent-wallet|stop|unstop|fund-agent-celo|set-agent>');
  process.exit(2);
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
