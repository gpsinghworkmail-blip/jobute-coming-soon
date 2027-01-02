// The few Stripe calls JobUte needs. Card numbers never reach us: tradies type them on Stripe's own page.
const flat = (o, pre = "", out = new URLSearchParams()) => { for (const [k, v] of Object.entries(o)) { const n = pre ? `${pre}[${k}]` : k; if (v === undefined || v === null) continue; if (typeof v === "object") flat(v, n, out); else out.append(n, String(v)); } return out; };

// `sure` means Stripe definitely did not take money. Timeouts and server errors leave that open.
export class StripeError extends Error { constructor(msg, { sure, card, code, status }) { super(msg); Object.assign(this, { sure, card, code, status }); } }

export function stripe(key, http) {
  async function call(method, path, body, idem) {
    let r, d;
    try {
      const v2 = path.startsWith("v2/"), q = body && method === "GET" ? "?" + flat(body) : "";
      r = await http("https://api.stripe.com/" + (v2 ? "" : "v1/") + path + q, { method, signal: AbortSignal.timeout(20000), headers: { Authorization: "Bearer " + key, "Stripe-Version": "2026-12-16.endive", ...(method === "POST" ? { "Content-Type": v2 ? "application/json" : "application/x-www-form-urlencoded" } : {}), ...(idem ? { "Idempotency-Key": idem } : {}) }, body: method === "POST" ? (v2 ? JSON.stringify(body || {}) : flat(body || {}).toString()) : undefined });
      d = await r.json();
    } catch { throw new StripeError("no answer from Stripe", { sure: false }); }
    if (!r.ok) { const e = d?.error || {}; throw new StripeError(`Stripe ${r.status} ${e.code || e.type || ""}`.trim(), { status: r.status, code: e.code, card: e.type === "card_error", sure: r.status < 500 && r.status !== 409 && r.status !== 429 }); }
    return d;
  }
  return { get: (p, b) => call("GET", p, b), post: (p, b, idem) => call("POST", p, b, idem) };
}
export const cardLabel = (pm) => pm?.card ? `${({ visa: "Visa", mastercard: "Mastercard", american_express: "Amex", eftpos_australia: "eftpos" })[pm.card.display_brand] || "Card"} ending ${pm.card.last4}` : "Your card";
