'use strict';

// LeashPay policy engine — the agent-side leash (defense in depth).
//
// The on-chain AgentLeash contract is the enforcement of last resort; this
// engine is the agent's own preflight. EVERY action the agent attempts is
// decided here first, and every decision (allow or deny, with reasons) is
// written to the audit log. A deny here means the transaction is never
// signed, let alone broadcast.
//
// Pure functions only: state is injected, so the whole engine is unit
// testable without a chain.

/**
 * @param {object} action - { type: 'PAY'|'CONVERT', token, to?, amount (bigint, base units),
 *                            reactor?, quoteExpiresAt?, quoteRateRay?, previewRateRay? }
 * @param {object} state  - { killSwitchFile: boolean, leashStopped: boolean,
 *                            spentTodayByToken: Map<string,bigint> (lowercased token -> base units),
 *                            nowSeconds: number }
 * @param {object} policy - POLICY from config.js
 * @returns {{ allow: boolean, reasons: string[] }}
 */
function decide(action, state, policy) {
  const reasons = [];
  const token = String(action.token || '').toLowerCase();
  const amount = BigInt(action.amount ?? 0);

  if (state.killSwitchFile) reasons.push('KILL_SWITCH_FILE_PRESENT');
  if (state.leashStopped) reasons.push('LEASH_STOPPED_ONCHAIN');
  if (!policy.allowedTokens.includes(token)) reasons.push('TOKEN_NOT_IN_LOCAL_ALLOWLIST');
  if (amount <= 0n) reasons.push('AMOUNT_NOT_POSITIVE');

  if (action.type === 'PAY') {
    const to = String(action.to || '').toLowerCase();
    if (!policy.allowedRecipients.includes(to)) reasons.push('RECIPIENT_NOT_IN_LOCAL_ALLOWLIST');
    if (amount > policy.payPerTxCap) reasons.push('OVER_LOCAL_PER_TX_CAP');
    const spent = state.spentTodayByToken.get(token) || 0n;
    if (spent + amount > policy.payDailyCap) reasons.push('OVER_LOCAL_DAILY_CAP');
  }

  if (action.type === 'CONVERT') {
    if (amount > policy.convertPerTxCap) reasons.push('OVER_LOCAL_CONVERT_CAP');
    if (!action.reactor) {
      reasons.push('MISSING_REACTOR');
    }
    if (action.quoteExpiresAt !== undefined && action.quoteExpiresAt !== null) {
      if (state.nowSeconds > Number(action.quoteExpiresAt)) reasons.push('QUOTE_EXPIRED');
    }
    if (action.quoteRateRay && action.previewRateRay) {
      const quoteRate = BigInt(action.quoteRateRay);
      const previewRate = BigInt(action.previewRateRay);
      if (previewRate > 0n && quoteRate > 0n) {
        // rateRay = sell/buy scaled 1e27; a HIGHER rateRay means FEWER buy
        // tokens per sell token = a worse price for us.
        const worseBps = ((quoteRate - previewRate) * 10_000n) / previewRate;
        if (worseBps > policy.maxRateDeviationBps) reasons.push('RATE_DEVIATED_TOO_FAR');
      }
    }
  }

  return { allow: reasons.length === 0, reasons };
}

module.exports = { decide };
