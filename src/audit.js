'use strict';

// Hash-chained append-only audit log (JSONL).
// Every entry carries the SHA-256 of the previous entry, so any later edit
// or deletion breaks the chain and is detectable by `verify`.

const fs = require('node:fs');
const crypto = require('node:crypto');

function hashOf(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

class AuditLog {
  constructor(filePath) {
    this.filePath = filePath;
    this.lastHash = 'GENESIS';
    this.seq = 0;
    if (fs.existsSync(filePath)) {
      const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean);
      if (lines.length > 0) {
        const last = JSON.parse(lines[lines.length - 1]);
        this.lastHash = last.hash;
        this.seq = last.seq;
      }
    }
  }

  append(kind, data) {
    const entry = {
      seq: this.seq + 1,
      ts: new Date().toISOString(),
      kind,
      data,
      prev: this.lastHash,
    };
    entry.hash = hashOf(JSON.stringify({ ...entry, hash: undefined }));
    fs.appendFileSync(this.filePath, JSON.stringify(entry) + '\n');
    this.lastHash = entry.hash;
    this.seq = entry.seq;
    return entry;
  }

  static verify(filePath) {
    const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean);
    let prev = 'GENESIS';
    for (let i = 0; i < lines.length; i++) {
      const entry = JSON.parse(lines[i]);
      if (entry.prev !== prev) return { ok: false, at: i + 1, why: 'prev mismatch' };
      const expect = hashOf(JSON.stringify({ ...entry, hash: undefined }));
      if (entry.hash !== expect) return { ok: false, at: i + 1, why: 'hash mismatch' };
      prev = entry.hash;
    }
    return { ok: true, entries: lines.length };
  }

  /** Sum of PAY amounts per token for a given UTC day (YYYY-MM-DD), from DECISION entries. */
  spentOnDay(dayIso, logFile) {
    const file = logFile || this.filePath;
    if (!fs.existsSync(file)) return new Map();
    const totals = new Map();
    for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const e = JSON.parse(line);
      if (e.kind === 'PAY_EXECUTED' && e.ts.startsWith(dayIso)) {
        const token = String(e.data.token).toLowerCase();
        totals.set(token, (totals.get(token) || 0n) + BigInt(e.data.amount));
      }
    }
    return totals;
  }
}

module.exports = { AuditLog };
