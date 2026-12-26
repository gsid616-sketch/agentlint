// Consent before third-party contact (MVP profile, section 5).
// A decision is scoped to one destination origin. Without a decision, the gate
// says no: fail closed.

export function originOf(value) {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function isSameOrigin(a, b) {
  const left = originOf(a);
  const right = originOf(b);
  return left !== null && left === right;
}

export class ConsentGate {
  /**
   * @param {{ confirm?: (request:{origin:string,purpose:string,url:string}) => Promise<boolean>|boolean, decisions?: Map<string,'allow'|'deny'> }} options
   */
  constructor(options = {}) {
    this.confirm = typeof options.confirm === 'function' ? options.confirm : null;
    this.decisions = options.decisions instanceof Map ? options.decisions : new Map();
  }

  /**
   * Ask the visitor, or reuse a decision for this origin in this session.
   * @returns {Promise<{allowed:boolean, reason:string, origin:string}>}
   */
  async request({ origin, purpose, url }) {
    if (!origin) return { allowed: false, reason: 'no-origin', origin: null };
    const remembered = this.decisions.get(origin);
    if (remembered === 'allow') return { allowed: true, reason: 'remembered', origin };
    if (remembered === 'deny') return { allowed: false, reason: 'remembered', origin };
    if (!this.confirm) return { allowed: false, reason: 'no-consent-handler', origin };

    const answer = await this.confirm({ origin, purpose, url });
    const allowed = answer === true;
    this.decisions.set(origin, allowed ? 'allow' : 'deny');
    return { allowed, reason: allowed ? 'visitor-allowed' : 'visitor-denied', origin };
  }

  decisionFor(origin) {
    return this.decisions.get(origin) ?? null;
  }

  forget(origin) {
    this.decisions.delete(origin);
  }

  clear() {
    this.decisions.clear();
  }

  entries() {
    return [...this.decisions.entries()].map(([origin, decision]) => ({ origin, decision }));
  }
}
