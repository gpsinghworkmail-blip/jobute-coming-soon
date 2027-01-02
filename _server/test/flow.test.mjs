import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { makeApp, feeCents, gstCents } from "../jobs/core.js";
import { fake } from "./fake.mjs";
const file = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const sql = postgres(process.env.PGURL, { prepare: false, max: 5, onnotice() {} });
let S, http, app, env, n = 0;
before(async () => { await sql.unsafe("drop schema public cascade; create schema public; create role anon; create role authenticated").catch(() => sql.unsafe("drop schema if exists public cascade; create schema public")); await sql.unsafe(file("./schema.sql")); await sql.unsafe(file("../migrations/20270102_card_fees.sql")); });
after(() => sql.end());
beforeEach(async () => {
  await sql`truncate tradies,jobs,quotes,sends,fees`; await sql`update settings set is_open=true,card_fees=true`;
  ({ S, http } = fake({ mock: process.env.STRIPE_MOCK })); env = { RESEND_API_KEY: "x", STRIPE_KEY: "sk_live_x", STRIPE_TEST_KEY: "sk_test_x" }; app = makeApp({ sql, env: (k) => env[k], http });
});
const call = async (action, b = {}) => { const r = await app(new Request("http://x/", { method: "POST", body: JSON.stringify({ action, ...b }) })), d = await r.json(); assert.equal(S.bad, undefined); if (!r.ok) throw new Error(d.error); return d; };
const to = (who) => S.mail.filter((m) => m.to[0] === who), tok = (m, k) => m.text.match(new RegExp(`[#&]${k}=([0-9a-f-]{36})`))[1];
const OWNER = "olive@test.au", ADMIN = "info@jobute.com.au";
async function tradie(email, preview) { await call("join", { name: "Tom", business: "Tom's " + ++n, mobile: "0400000001", email, trades: ["Fencing"], regions: ["Western Sydney"], agree: true, terms: true, preview }); const t = tok(to(email).at(-1), "a"); await call("activate", { t }); return { t, email }; }
async function job(preview) { await call("post", { trade: "Fencing", region: "Western Sydney", suburb: "Penrith", details: "20m fence", name: "Olive", mobile: "0400000002", email: OWNER, terms: true, preview }); return (await call("confirm", { c: tok(to(OWNER).at(-1), "c") })).owner; }
async function setup({ card = "ok", price = 3000, preview } = {}) {
  const a = await tradie("tom@test.au", preview), h = await job(preview), j = tok(to(a.email).at(-1), "j"), x = { ...a, h, j };
  if (card) { const r = await call("card", { ...x, agree: true }); S.finish(r.url.split("/").pop(), card); }
  if (card) await call("quote", { ...x, price, start: "Monday" });
  const q = (await call("owner", { h })).quotes[0]?.id; S.mail.length = 0; return { ...x, q };
}
const sid = (r) => r.url.split("/").pop();

test("fee is 10%, at most $650, plus GST", () => { assert.deepEqual([3000, 6500, 6501, 20000, 1234.56].map(feeCents), [33000, 71500, 71500, 71500, 13581]); assert.deepEqual([33000, 71500, 13581].map(gstCents), [3000, 6500, 1235]); for (let p = 1; p < 7000; p += 0.37) { const c = feeCents(p), f = Math.min(Math.round(p * 10), 65000); assert.equal(c - gstCents(c), f); } });

test("tax invoice when charged, adjustment note when refunded", async () => {
  const x = await setup(); await sql`update tradies set abn='51824753556'`; await call("accept", x); await call("owner", x);
  const inv = to(x.email).filter((m) => /^Tax invoice/.test(m.subject)); assert.equal(inv.length, 1);
  for (const s of [/TAX INVOICE [0-9A-F]{8}/, /Date: \d+ \w+ \d{4}/, /ABN 90 819 033 079/, /To: Tom's \d+, ABN 51824753556/, /before GST: \$300\.00/, /GST: \$30\.00/, /Total including GST: \$330\.00/]) assert.match(inv[0].text, s);
  assert.ok(!/Olive|0400000002|TEST/.test(inv[0].text)); // safe to pass on
  await call("fell", { ...x, reason: "off" }); await call("refund", { r: tok(to(ADMIN).at(-1), "r") });
  const adj = to(x.email).filter((m) => /^Adjustment note/.test(m.subject)); assert.equal(adj.length, 1); assert.match(adj[0].text, /tax invoice [0-9A-F]{8}, dated/); assert.match(adj[0].text, /GST refunded: \$30\.00/);
});

test("card needed before quoting, and only with consent", async () => {
  const x = await setup({ card: null }); const v = await call("view", x); assert.deepEqual(v.card, { label: null });
  await assert.rejects(call("quote", { ...x, price: 100, start: "Mon" }), /Add a card/); await assert.rejects(call("card", x), /Tick the box/);
  const r = await call("card", { ...x, agree: true }); assert.equal((await call("view", x)).card.label, null); // came back without finishing
  S.finish(sid(r), "ok"); assert.equal((await call("view", x)).card.label, "Visa ending 4242"); assert.deepEqual(S.took(), []);
});

test("winning charges the fee once and swaps details", async () => {
  const x = await setup(); const o = await call("accept", x);
  assert.equal(o.waiting, false); assert.equal(o.quotes[0].contact.email, x.email); assert.deepEqual(S.took(), [33000]);
  const pi = S.calls.find((c) => c.path === "payment_intents"); assert.equal(pi.auth, "Bearer sk_live_x"); assert.equal(pi.b.off_session, "true");
  const v = await call("view", x); assert.equal(v.contact.email, OWNER); assert.deepEqual(v.fee, { status: "paid", amount: 330 });
  assert.equal(to(x.email).length, 2); assert.match(to(x.email)[0].text, /charged \$330 to your card \(Visa ending 4242\)/); assert.match(to(ADMIN)[0].text, /don't need to do anything/);
  await assert.rejects(call("accept", x), /already has/); assert.deepEqual(S.took(), [33000]);
});

test("declined card: details hidden until paid, then shared with both", async () => {
  const x = await setup({ card: "broke" }); const o = await call("accept", x);
  assert.equal(o.waiting, true); assert.equal(o.quotes[0].contact, null);
  const v = await call("view", x); assert.equal(v.contact, null); assert.equal(v.fee.status, "due");
  assert.ok(!JSON.stringify(S.mail.filter((m) => m.to[0] === x.email)).includes(OWNER)); assert.match(to(x.email)[0].subject, /Payment needed/); assert.match(to(ADMIN)[0].subject, /Card declined/);
  const [a, b] = await Promise.all([call("pay", x), call("pay", x)]); assert.equal(a.url, b.url); // double tap gives one page
  S.finish(sid(a), "ok"); const [v2, o2] = await Promise.all([call("view", x), call("owner", x)]);
  assert.equal((await call("view", x)).contact.email, OWNER); assert.equal((await call("owner", x)).waiting, false); assert.ok(v2 && o2);
  assert.deepEqual(S.took(), [33000]); assert.equal(to(x.email).filter((m) => /You won/.test(m.subject)).length, 1); assert.equal(to(OWNER).filter((m) => /ready to go/.test(m.subject)).length, 1);
  const [t] = await sql`select card_label from tradies`; assert.equal(t.card_label, "Visa ending 4242"); assert.ok((await call("pay", x)).ok);
});

test("homeowner picks someone else instead of waiting", async () => {
  const x = await setup({ card: "broke" }); await call("accept", x); const p = await call("pay", x);
  const o = await call("repick", x); assert.equal(o.job.status, "open"); assert.throws(() => S.finish(sid(p), "ok"), /closed/);
  await assert.rejects(call("pay", x), /nothing to pay/); assert.match(to(x.email).at(-1).text, /haven't been charged/);
  await call("accept", x); assert.equal((await sql`select * from fees`).length, 2); // can still be picked again
});

test("tradie pays just before the homeowner changes their mind: the payment wins", async () => {
  const x = await setup({ card: "broke" }); await call("accept", x); const p = await call("pay", x); S.finish(sid(p), "ok");
  const o = await call("repick", x); assert.equal(o.waiting, false); assert.equal(o.job.status, "accepted"); assert.ok(o.quotes[0].contact);
});

test("expired payment page is replaced with a new one", async () => {
  const x = await setup({ card: "broke" }); await call("accept", x); const p = await call("pay", x); S.ses[sid(p)].status = "expired";
  const p2 = await call("pay", x); assert.notEqual(p.url, p2.url);
});

for (const down of ["before", "after"]) test(`Stripe goes quiet ${down} charging: never charged twice`, async () => {
  const x = await setup(); S.down = down; const o = await call("accept", x); assert.equal(o.waiting, true); assert.ok(!JSON.stringify(S.mail).includes("Call them on"));
  await assert.rejects(call("repick", x), /still checking/); S.down = null;
  await sql`update fees set created_at=now()-interval '2 days'`; S.idem = {}; // Stripe forgets repeat keys after a day
  await Promise.all([call("view", x), call("owner", x)]).catch(() => {}); assert.equal((await call("view", x)).fee.status, "paid");
  assert.deepEqual(S.took(), [33000]); assert.equal(to(x.email).filter((m) => /You won/.test(m.subject)).length, 1);
});

test("job falls through: tradie asks, GS refunds once", async () => {
  const x = await setup(); await call("accept", x); await call("fell", { ...x, reason: "Owner sold the house" });
  const m = to(ADMIN).at(-1), r = tok(m, "r"); assert.match(m.text, /sold the house/); assert.match(to(OWNER).at(-1).subject, /still going ahead/);
  await assert.rejects(call("fell", { ...x, reason: "again" }), /no fee/); assert.equal((await call("refund_view", { r })).amount, 330);
  assert.equal((await call("refund", { r })).status, "refunded"); await assert.rejects(call("refund", { r }), /already been refunded/); assert.equal(S.refunds.length, 1); assert.equal((await call("view", x)).fee.status, "refunded");
});
test("GS can keep the fee, and a refund made in Stripe itself is fine", async () => {
  const x = await setup(); await call("accept", x); await call("fell", { ...x, reason: "a" }); const r = tok(to(ADMIN).at(-1), "r");
  assert.equal((await call("keep", { r })).status, "paid"); await call("fell", { ...x, reason: "b" }); S.refunds.push({ payment_intent: S.calls && Object.keys(S.pi)[0] }); assert.equal((await call("refund", { r })).status, "refunded");
});

test("switched off: works as before, GS invoices", async () => {
  await sql`update settings set card_fees=false`; const x = await setup({ card: null }); assert.equal((await call("view", x)).card, null);
  await call("quote", { ...x, price: 3000, start: "Mon" }); const q = (await call("owner", x)).quotes[0].id; S.mail.length = 0; const o = await call("accept", { ...x, q });
  assert.ok(o.quotes[0].contact); assert.match(to(ADMIN)[0].text, /fee to invoice: \$330/); assert.equal(S.calls.length, 0);
});
test("test jobs use the test key only, even when real card fees are off", async () => {
  await sql`update settings set card_fees=false`; const [{ preview_code }] = await sql`select preview_code from settings`; const x = await setup({ preview: preview_code }); await call("accept", x);
  assert.ok(S.calls.length && S.calls.every((c) => c.auth === "Bearer sk_test_x")); assert.match(to(ADMIN)[0].subject, /^TEST/);
});
test("a live key in the test slot, or a missing key, is never used", async () => {
  env.STRIPE_KEY = "sk_test_oops"; const x = await setup({ card: null }); assert.equal((await call("view", x)).card, null);
});
test("quote sent before cards were on, then picked: asks for payment", async () => {
  await sql`update settings set card_fees=false`; const x = await setup({ card: null }); await call("quote", { ...x, price: 800, start: "Mon" }); const q = (await call("owner", x)).quotes[0].id;
  await sql`update settings set card_fees=true`; assert.equal((await call("accept", { ...x, q })).waiting, true); const p = await call("pay", x); S.finish(sid(p), "ok"); assert.equal((await call("view", x)).contact.email, OWNER); assert.deepEqual(S.took(), [8800]);
});
