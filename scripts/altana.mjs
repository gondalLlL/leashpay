// LeashPay × Altana (Track 4 — Smart Agentic Wallets).
//
// The owner EOA becomes an Altana smart agentic wallet. The owner grants a
// session key scoped ON-CHAIN to a single contract (the AgentLeash), with a
// spend cap and an expiry. The payout process holds only the session; the
// admin key never enters it. Revoking the session halts the agent at the
// Altana layer even while the leash itself is live — a second, independent
// kill switch.
//
//   node scripts/altana.mjs quote     # price the grant, sends nothing
//   node scripts/altana.mjs grant     # create wallet + grant the session
//   node scripts/altana.mjs exec-pay --idrx 100000   # leash.pay via session
//   node scripts/altana.mjs revoke    # revoke, then prove exec now fails
//
// Session key + serialized session live in ~/workspace/celo-agents/keys/
// (mode 0600), never in the repo.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { encodeFunctionData } from 'viem';
import {
  createClient, CELO, signerFromPrivateKey, createPrivateKeySigner,
  serializeSession, deserializeSession,
} from '@altananetwork/sdk';

const require = createRequire(import.meta.url);
const { TOKENS, NAMED_USER } = require('../src/config.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEYS_DIR = path.join(process.env.HOME, 'workspace/celo-agents/keys');
const SESSION_KEY_FILE = path.join(KEYS_DIR, 'altana-session-key.txt');
const SESSION_FILE = path.join(KEYS_DIR, 'altana-session.json');
const leashArtifact = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'AgentLeash.json'), 'utf8'));
const depPath = path.join(ROOT, 'deployment.json');
const dep = fs.existsSync(depPath) ? JSON.parse(fs.readFileSync(depPath, 'utf8')) : {};
const wallets = JSON.parse(fs.readFileSync(path.join(KEYS_DIR, 'wallets.json'), 'utf8'));

const admin = signerFromPrivateKey(wallets.owner.privateKey);
const client = createClient({ chains: [CELO] });

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function getWallet() {
  return client.createWallet({ signer: admin });
}

function intendedPermissions() {
  return {
    // the session may call ONLY the leash (stand-in address before deployment, for quoting)
    calls: [{ to: dep.leash || NAMED_USER.payoutWallet }],
    spend: [{ token: TOKENS.IDRX.address, limit: 2_500_000n, period: 'day' }], // 25,000.00 IDRX/day
  };
}

const jsonOut = (x) => JSON.stringify(x, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

function loadSessionSigner() {
  let sessionKey;
  if (fs.existsSync(SESSION_KEY_FILE)) {
    sessionKey = fs.readFileSync(SESSION_KEY_FILE, 'utf8').trim();
  } else {
    sessionKey = generatePrivateKey();
    fs.writeFileSync(SESSION_KEY_FILE, sessionKey, { mode: 0o600 });
  }
  return signerFromPrivateKey(sessionKey);
}

async function cmdQuote() {
  const wallet = await getWallet();
  const quote = await client.quoteGrantSession({
    wallet,
    signer: admin,
    sessionSigner: loadSessionSigner(),
    permissions: intendedPermissions(),
    expiry: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
  });
  console.log(jsonOut(quote));
}

async function cmdGrant() {
  const wallet = await getWallet();
  const session = await client.grantSession({
    wallet,
    signer: admin,
    sessionSigner: loadSessionSigner(),
    permissions: intendedPermissions(),
    expiry: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
  });
  fs.writeFileSync(SESSION_FILE, serializeSession(session), { mode: 0o600 });
  const out = {
    walletAddress: session.walletAddress,
    sessionPublicKey: session.publicKey,
    keyId: session.keyId,
    transactionHash: session.transactionHash,
    status: session.status,
    expiry: session.expiry,
  };
  const depOut = { ...dep, altana: out };
  fs.writeFileSync(path.join(ROOT, 'deployment.json'), JSON.stringify(depOut, null, 2));
  console.log(jsonOut(out));
}

async function loadSession() {
  const sessionKey = fs.readFileSync(SESSION_KEY_FILE, 'utf8').trim();
  const serialized = fs.readFileSync(SESSION_FILE, 'utf8');
  return deserializeSession(serialized, signerFromPrivateKey(sessionKey));
}

async function cmdExecPay() {
  const session = await loadSession();
  const amount = BigInt(arg('idrx'));
  const data = encodeFunctionData({
    abi: leashArtifact.abi,
    functionName: 'pay',
    args: [TOKENS.IDRX.address, NAMED_USER.payoutWallet, amount],
  });
  const result = await client.execute({ session, calls: [{ to: dep.leash, data, value: 0n }] });
  console.log(jsonOut(result));
}

async function cmdRevoke() {
  const wallet = await getWallet();
  const session = await loadSession();
  const out = await client.revokeSession({ wallet, signer: admin, session });
  console.log("revoked:", jsonOut(out));
  try {
    await cmdExecPay();
    console.log('UNEXPECTED: execute after revoke succeeded — investigate');
  } catch (e) {
    console.log('PROOF: execute after revoke failed as expected:', e.message.slice(0, 300));
  }
}

const cmd = process.argv[2];
if (cmd === 'quote') await cmdQuote();
else if (cmd === 'grant') await cmdGrant();
else if (cmd === 'exec-pay') await cmdExecPay();
else if (cmd === 'revoke') await cmdRevoke();
else {
  console.error('usage: altana.mjs <quote|grant|exec-pay|revoke>');
  process.exit(2);
}
