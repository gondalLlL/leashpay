'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decide } = require('../src/policy');
const { AuditLog } = require('../src/audit');
const { POLICY, TOKENS, NAMED_USER } = require('../src/config');

const IDRX = TOKENS.IDRX.address;
const USDT = TOKENS.USDT.address;
const GOOD = NAMED_USER.payoutWallet;
const STRANGER = '0x000000000000000000000000000000000000dEaD';

function state(over = {}) {
  return {
    killSwitchFile: false,
    leashStopped: false,
    spentTodayByToken: new Map(),
    nowSeconds: 1_800_000_000,
    ...over,
  };
}

test('PAY: a normal payout inside every limit is allowed', () => {
  const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount: 500_000n }, state(), POLICY);
  assert.equal(d.allow, true, d.reasons.join(','));
});

test('PAY: kill-switch file denies everything', () => {
  const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount: 100n }, state({ killSwitchFile: true }), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('KILL_SWITCH_FILE_PRESENT'));
});

test('PAY: on-chain STOP denies even a tiny payout', () => {
  const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount: 100n }, state({ leashStopped: true }), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('LEASH_STOPPED_ONCHAIN'));
});

test('PAY: stranger recipient is denied', () => {
  const d = decide({ type: 'PAY', token: IDRX, to: STRANGER, amount: 100n }, state(), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('RECIPIENT_NOT_IN_LOCAL_ALLOWLIST'));
});

test('PAY: one base unit over the per-tx cap is denied', () => {
  const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount: POLICY.payPerTxCap + 1n }, state(), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('OVER_LOCAL_PER_TX_CAP'));
});

test('PAY: exactly at the per-tx cap is allowed', () => {
  const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount: POLICY.payPerTxCap }, state(), POLICY);
  assert.equal(d.allow, true, d.reasons.join(','));
});

test('PAY: daily cap is cumulative across payouts', () => {
  const spent = new Map([[IDRX.toLowerCase(), POLICY.payDailyCap - 100n]]);
  const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount: 101n }, state({ spentTodayByToken: spent }), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('OVER_LOCAL_DAILY_CAP'));
});

test('PAY: zero and negative amounts are denied', () => {
  for (const amount of [0n, -5n]) {
    const d = decide({ type: 'PAY', token: IDRX, to: GOOD, amount }, state(), POLICY);
    assert.equal(d.allow, false);
    assert.ok(d.reasons.includes('AMOUNT_NOT_POSITIVE'));
  }
});

test('PAY: a token outside the allowlist is denied', () => {
  const d = decide({ type: 'PAY', token: STRANGER, to: GOOD, amount: 100n }, state(), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('TOKEN_NOT_IN_LOCAL_ALLOWLIST'));
});

test('PAY: multiple violations are all reported at once', () => {
  const d = decide(
    { type: 'PAY', token: IDRX, to: STRANGER, amount: POLICY.payPerTxCap + 1n },
    state({ leashStopped: true }),
    POLICY,
  );
  assert.equal(d.allow, false);
  assert.ok(d.reasons.length >= 3);
});

test('CONVERT: a normal conversion is allowed', () => {
  const d = decide({ type: 'CONVERT', token: USDT, amount: 1_000_000n, reactor: '0xabc' }, state(), POLICY);
  assert.equal(d.allow, true, d.reasons.join(','));
});

test('CONVERT: over the convert cap is denied', () => {
  const d = decide({ type: 'CONVERT', token: USDT, amount: POLICY.convertPerTxCap + 1n, reactor: '0xabc' }, state(), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('OVER_LOCAL_CONVERT_CAP'));
});

test('CONVERT: expired quote is denied', () => {
  const d = decide(
    { type: 'CONVERT', token: USDT, amount: 1_000_000n, reactor: '0xabc', quoteExpiresAt: 1_700_000_000 },
    state(),
    POLICY,
  );
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('QUOTE_EXPIRED'));
});

test('CONVERT: rate that moved 2% against us is denied; 0.5% is allowed', () => {
  const preview = 1_000_000_000n; // arbitrary ray-scale number
  const worse2pct = preview + (preview * 200n) / 10_000n;
  const worseHalf = preview + (preview * 50n) / 10_000n;
  const bad = decide(
    { type: 'CONVERT', token: USDT, amount: 1_000_000n, reactor: '0xabc', quoteRateRay: worse2pct, previewRateRay: preview },
    state(), POLICY,
  );
  assert.equal(bad.allow, false);
  assert.ok(bad.reasons.includes('RATE_DEVIATED_TOO_FAR'));
  const ok = decide(
    { type: 'CONVERT', token: USDT, amount: 1_000_000n, reactor: '0xabc', quoteRateRay: worseHalf, previewRateRay: preview },
    state(), POLICY,
  );
  assert.equal(ok.allow, true, ok.reasons.join(','));
});

test('CONVERT: missing reactor is denied', () => {
  const d = decide({ type: 'CONVERT', token: USDT, amount: 1_000_000n }, state(), POLICY);
  assert.equal(d.allow, false);
  assert.ok(d.reasons.includes('MISSING_REACTOR'));
});

test('audit log: hash chain verifies and tampering is detected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leashpay-test-'));
  const file = path.join(dir, 'log.jsonl');
  const log = new AuditLog(file);
  log.append('PAY_DECISION', { allow: true });
  log.append('PAY_EXECUTED', { token: IDRX, amount: '500000', tx: '0xabc' });
  assert.deepEqual(AuditLog.verify(file), { ok: true, entries: 2 });
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const tampered = JSON.parse(lines[0]);
  tampered.data.allow = false;
  lines[0] = JSON.stringify(tampered);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  assert.equal(AuditLog.verify(file).ok, false);
});

test('audit log: spentOnDay sums only PAY_EXECUTED of that UTC day', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leashpay-test-'));
  const file = path.join(dir, 'log.jsonl');
  const log = new AuditLog(file);
  log.append('PAY_EXECUTED', { token: IDRX, amount: '700' });
  log.append('PAY_DECISION', { token: IDRX, amount: '999999' });
  const totals = log.spentOnDay(new Date().toISOString().slice(0, 10));
  assert.equal(totals.get(IDRX.toLowerCase()), 700n);
});
