'use strict';

// Chain helpers: viem clients for Celo mainnet, keys loaded from the sealed
// key file (never from the repo), and ONE send path that appends the
// ERC-8021 attribution suffix to every transaction — no untagged code path.

const fs = require('node:fs');
const path = require('node:path');
const { createPublicClient, createWalletClient, http } = require('viem');
const { celo } = require('viem/chains');
const { privateKeyToAccount } = require('viem/accounts');
const { toDataSuffix } = require('@celo/attribution-tags');
const { CELO_RPC, ATTRIBUTION_CODE } = require('./config');

const KEYS_FILE =
  process.env.LEASHPAY_KEYS || path.join(process.env.HOME, 'workspace/celo-agents/keys/wallets.json');

function loadKeys() {
  const raw = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8'));
  return {
    owner: privateKeyToAccount(raw.owner.privateKey),
    agent: privateKeyToAccount(raw.agent.privateKey),
  };
}

const publicClient = createPublicClient({ chain: celo, transport: http(CELO_RPC) });

function walletClient(account) {
  return createWalletClient({ account, chain: celo, transport: http(CELO_RPC) });
}

const SUFFIX = toDataSuffix(ATTRIBUTION_CODE); // hex suffix, e.g. 0x…

function tagData(data) {
  const d = data || '0x';
  return d + SUFFIX.slice(2);
}

/** Send a transaction with the attribution suffix appended to its calldata. */
async function sendTagged(account, { to, data, value = 0n, gas }) {
  const wallet = walletClient(account);
  const hash = await wallet.sendTransaction({
    to,
    data: tagData(data),
    value,
    ...(gas ? { gas } : {}),
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, receipt };
}

module.exports = { loadKeys, publicClient, walletClient, sendTagged, tagData, SUFFIX };
