'use strict';

// LeashPay — shared configuration. All addresses are Celo mainnet (42220).

const CELO_RPC = process.env.CELO_RPC || 'https://celo.drpc.org'; // forno.celo.org times out from our sandbox; 1rpc.io/celo also works
const CHAIN_ID = 42220;

const TOKENS = {
  USDT: { address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', decimals: 6, symbol: 'USD₮' },
  IDRX: { address: '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22', decimals: 2, symbol: 'IDRX' },
};

const TEXTILE = {
  api: 'https://api.textilecredit.com/v2',
  reactor: '0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3', // LimitOrderReactor (from quote; asserted at runtime)
};

const ERC8004 = {
  identityRegistry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
  reputationRegistry: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
};

// ERC-8021 attribution code assigned by the Celo Builders platform,
// derived from the GitHub repo slug (see @celo/attribution-tags codeFromRepo).
const REPO_SLUG = 'gondalLlL/leashpay';
const ATTRIBUTION_CODE = 'celo_d70324083c36';

// The named user: Muhammad Farhan (Indonesia). Client income arrives in USD₮;
// the agent converts to IDRX and pays it into the user's personal wallet —
// a wallet outside the operating set (owner / agent / leash).
const NAMED_USER = {
  name: 'Muhammad Farhan',
  role: 'Freelancer (Indonesia) — receives client income in USD₮, spends locally in IDR',
  payoutWallet: '0xeEbc13356FC73911b8389201F379dAb3eA06D6FF',
};

// Agent-side policy (defense in depth; the on-chain leash enforces its own).
const POLICY = {
  // per-transaction cap for payouts, in IDRX base units (2 dp): 10,000.00 IDRX
  payPerTxCap: 1_000_000n,
  // daily cap for payouts, in IDRX base units: 25,000.00 IDRX
  payDailyCap: 2_500_000n,
  // max size of a single Textile conversion, in USD₮ base units (6 dp): 5.00 USD₮
  convertPerTxCap: 5_000_000n,
  // reject a firm quote whose rate is worse than the preview by more than this (bps)
  maxRateDeviationBps: 100n, // 1%
  allowedTokens: [TOKENS.USDT.address.toLowerCase(), TOKENS.IDRX.address.toLowerCase()],
  allowedRecipients: [NAMED_USER.payoutWallet.toLowerCase()],
};

module.exports = { CELO_RPC, CHAIN_ID, TOKENS, TEXTILE, ERC8004, REPO_SLUG, ATTRIBUTION_CODE, NAMED_USER, POLICY };
