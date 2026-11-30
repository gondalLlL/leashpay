'use strict';

// Textile FX RFQ client (keyless, wallet-signature auth).
// Flow: preview -> request (TakerControl EIP-712 proof on first call)
//       -> approve takerPays to the reactor -> broadcast transactions.swap
//          (with OUR ERC-8021 attribution suffix appended, per the hackathon
//           FAQ for wallet-signed quotes) -> submit hash -> poll status.

const crypto = require('node:crypto');
const { toHex } = require('viem');
const { TEXTILE, CHAIN_ID } = require('./config');

async function postJson(url, body, headers = {}, timeoutMs = 80_000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function preview({ sellToken, buyToken, sellAmount }) {
  const { status, json } = await postJson(`${TEXTILE.api}/rfq/preview`, {
    chainId: CHAIN_ID,
    sellToken,
    buyToken,
    sellAmount: String(sellAmount),
  });
  if (status !== 200) throw new Error(`preview failed: HTTP ${status} ${JSON.stringify(json)}`);
  return json.data;
}

async function signTakerControl(account) {
  const nonce = toHex(crypto.randomBytes(32));
  const issuedAt = Date.now();
  const signature = await account.signTypedData({
    domain: { name: 'Textile Taker Control', version: '1', chainId: CHAIN_ID },
    types: {
      TakerControl: [
        { name: 'taker', type: 'address' },
        { name: 'chainId', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'issuedAt', type: 'uint256' },
      ],
    },
    primaryType: 'TakerControl',
    message: {
      taker: account.address,
      chainId: BigInt(CHAIN_ID),
      nonce,
      issuedAt: BigInt(issuedAt),
    },
  });
  return { nonce, issuedAt, signature };
}

/** Request a firm quote; signs the proof of control when the venue asks. */
async function requestQuote(account, { sellToken, buyToken, sellAmount }) {
  const body = {
    chainId: CHAIN_ID,
    sellToken,
    buyToken,
    sellAmount: String(sellAmount),
    taker: account.address,
  };
  let { status, json } = await postJson(`${TEXTILE.api}/rfq/request`, body);
  if (status === 401 && json?.error?.details?.reason === 'proof_of_control_required') {
    const takerProof = await signTakerControl(account);
    ({ status, json } = await postJson(`${TEXTILE.api}/rfq/request`, { ...body, takerProof }));
  }
  if (status !== 200) throw new Error(`rfq/request failed: HTTP ${status} ${JSON.stringify(json)}`);
  return json.data; // { rfqId, claimToken, status, quote, transactions, routing }
}

async function submitHash(rfqId, claimToken, txHash) {
  const { status, json } = await postJson(
    `${TEXTILE.api}/rfq/${rfqId}/submit`,
    { txHash },
    { 'X-Rfq-Claim': claimToken },
    30_000,
  );
  if (status !== 200) throw new Error(`rfq submit failed: HTTP ${status} ${JSON.stringify(json)}`);
  return json.data;
}

async function getStatus(rfqId, claimToken) {
  const res = await fetch(`${TEXTILE.api}/rfq/${rfqId}`, {
    headers: { 'X-Rfq-Claim': claimToken },
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status !== 200) throw new Error(`rfq status failed: HTTP ${res.status} ${JSON.stringify(json)}`);
  return json.data;
}

module.exports = { preview, requestQuote, submitHash, getStatus, signTakerControl };
