import { createHash } from 'node:crypto';

export const PLACEHOLDER_THOUGHT_SIGNATURE = 'c2tpcF90aG91Z2h0X3NpZ25hdHVyZV92YWxpZGF0b3I=';

export function stableHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export class ReplayCache {
  #entries = new Map();

  constructor({ maxEntries = 256, ttlMs = 30 * 60 * 1000, now = Date.now } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  set(turnId, callId, items) {
    const key = stableHash([turnId, callId]);
    const expires = this.now() + this.ttlMs;
    const reasoning = items.filter(item => item.type === 'reasoning' && item.encrypted_content)
      .map(({ id, encrypted_content, summary }) => ({ type: 'reasoning', id, encrypted_content, summary }));
    if (!reasoning.length || this.maxEntries < 1) return;
    this.#entries.delete(key);
    this.#entries.set(key, { reasoning, expires });
    while (this.#entries.size > this.maxEntries) {
      this.#entries.delete(this.#entries.keys().next().value);
    }
  }

  get(turnId, callId) {
    const key = stableHash([turnId, callId]);
    const entry = this.#entries.get(key);
    if (!entry) return [];
    this.#entries.delete(key);
    if (entry.expires <= this.now()) return [];
    this.#entries.set(key, entry);
    return entry.reasoning;
  }
}
