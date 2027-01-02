// A pretend Stripe that remembers what happened, and a pretend email service. No real money or network.
import { randomUUID } from "node:crypto";
const nest = (qs) => { const o = {}; for (const [k, v] of new URLSearchParams(qs)) { const p = k.replace(/\]/g, "").split("["); let c = o; p.forEach((x, i) => (i === p.length - 1 ? (c[x] = v) : (c = c[x] ||= {}))); } return o; };
export const CARDS = { ok: { last4: "4242", brand: "visa" }, broke: { last4: "9995", brand: "visa", decline: "insufficient_funds" } };
export function fake({ page = "https://checkout.stripe.test/", mock } = {}) {
  const S = { mail: [], calls: [], cus: {}, ses: {}, pi: {}, pm: {}, refunds: [], idem: {}, down: null };
  const nid = (p) => p + "_" + randomUUID().slice(0, 8), err = (status, e) => ({ status, d: { error: e } });
  const cardOf = (kind) => { const id = nid("pm"); return (S.pm[id] = { id, kind, card: { ...CARDS[kind], display_brand: CARDS[kind].brand } }); };
  const view = (c) => ({ ...c, setup_intent: c.setup_intent && { id: "seti_1", payment_method: S.pm[c.setup_intent] }, payment_intent: c.payment_intent && { ...S.pi[c.payment_intent], payment_method: S.pm[S.pi[c.payment_intent].payment_method] } });
  function stripe(method, path, b) {
    let m;
    if (path === "customers") { const id = nid("cus"); return { status: 200, d: (S.cus[id] = { id, ...b }) }; }
    if (path === "checkout/sessions") { const id = nid("cs_test"); return { status: 200, d: (S.ses[id] = { id, ...b, url: page + id, status: "open", payment_status: "unpaid" }) }; }
    if ((m = path.match(/^checkout\/sessions\/(\w+)(\/expire)?$/))) { const c = S.ses[m[1]]; if (!c) return err(404, { code: "resource_missing" }); if (m[2]) { if (c.status !== "open") return err(400, { type: "invalid_request_error" }); c.status = "expired"; } return { status: 200, d: view(c) }; }
    if (path === "payment_intents" && method === "GET") return { status: 200, d: { data: Object.values(S.pi).filter((p) => p.customer === b.customer) } };
    if (path === "payment_intents") { const c = S.pm[b.payment_method].card, id = nid("pi"); S.pi[id] = { id, ...b, status: c.decline ? "requires_payment_method" : "succeeded", last_payment_error: c.decline && { decline_code: c.decline } }; return c.decline ? err(402, { type: "card_error", code: "card_declined", decline_code: c.decline }) : { status: 200, d: S.pi[id] }; }
    if (path === "refunds") { if (S.refunds.some((r) => r.payment_intent === b.payment_intent)) return err(400, { code: "charge_already_refunded" }); const r = { id: nid("re"), ...b }; S.refunds.push(r); return { status: 200, d: r }; }
    return err(404, { code: "unknown " + path });
  }
  async function http(url, o) {
    if (url.startsWith("https://api.resend.com")) { S.mail.push(JSON.parse(o.body)); return new Response("{}"); }
    const u = new URL(url), path = u.pathname.slice(4), b = nest(o.method === "GET" ? u.search : o.body), key = o.headers["Idempotency-Key"];
    S.calls.push({ method: o.method, path, b, key, auth: o.headers.Authorization });
    // Check the request against Stripe's published rules when stripe-mock is running.
    if (mock) { const r = await fetch(mock + u.pathname + u.search, { method: o.method, headers: { ...o.headers, Authorization: "Bearer sk_test_123" }, body: o.body }); if (!r.ok) throw Object.assign(new Error(S.bad = `stripe-mock refused ${o.method} ${path}: ${await r.text()}`)); }
    if (S.down === "before") throw new Error("offline");
    if (key && S.idem[key]) return Response.json(S.idem[key].d, { status: S.idem[key].status });
    const r = stripe(o.method, path, b); if (key) S.idem[key] = r;
    if (S.down === "after") throw new Error("timed out"); // Stripe did the work but we never heard back
    return Response.json(r.d, { status: r.status });
  }
  // What the tradie does on Stripe's page.
  S.finish = (id, kind) => { const c = S.ses[id]; if (c.status !== "open") throw new Error("page closed"); const pm = cardOf(kind); c.status = "complete"; if (c.mode === "setup") c.setup_intent = pm.id; else { const p = nid("pi"); S.pi[p] = { id: p, customer: c.customer, amount: +c.line_items[0].price_data.unit_amount, status: "succeeded", payment_method: pm.id, metadata: c.payment_intent_data.metadata }; c.payment_intent = p; c.payment_status = "paid"; } };
  S.took = () => Object.values(S.pi).filter((p) => p.status === "succeeded").map((p) => +p.amount);
  return { S, http };
}
