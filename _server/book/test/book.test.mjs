// PGURL=postgres://... node --test _server/book/test/book.test.mjs   (uses and wipes the "booktest" schema of a local database)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { makeBook, feeOf } from "../core.js";
const sql = postgres(process.env.PGURL, { prepare: false, max: 5, onnotice() {}, connection: { search_path: "booktest" } });
const JPG = Buffer.from([255, 216, 255, 224, 1, 2, 3]).toString("base64");
let env, calls, ses, refunds, down, sent, app, K, S;
const nest = (q) => Object.fromEntries(new URLSearchParams(q));
async function http(url, o) {
  if (url.includes("resend")) { sent.push(JSON.parse(o.body)); return new Response("{}"); }
  const p = new URL(url).pathname.slice(4), b = nest(o.body || ""), key = o.headers["Idempotency-Key"]; calls.push({ p, b, key, m: o.method }); if (down) throw new Error("offline");
  if (p === "checkout/sessions") { const old = Object.values(ses).find((s) => s.key === key); if (old) return Response.json(old); const s = ses["cs_" + calls.length] = { id: "cs_" + calls.length, key, status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/x" + calls.length, amount_total: +b["line_items[0][price_data][unit_amount]"] }; return Response.json(s); }
  if (p.startsWith("checkout/sessions/")) return Response.json(ses[p.split("/")[2]]);
  if (p === "refunds") { if (refunds.no) return Response.json({ error: { code: "nope" } }, { status: 400 }); if (!refunds.some((r) => r.key === key)) refunds.push({ ...b, key }); return Response.json({ id: "re" }); }
  throw new Error(p);
}
before(async () => { await sql.unsafe("drop schema if exists booktest cascade; create schema booktest"); await sql.unsafe(readFileSync(new URL("../schema.sql", import.meta.url), "utf8")); [{ code: K }] = await sql`select code from settings`; });
after(() => sql.end());
beforeEach(async () => {
  await sql`truncate bookings,photos,waitlist,tradies,checks,admin_keys,outbox`; await sql`update prices set cents=null,sample=false`;
  env = { RESEND_API_KEY: "x" }; calls = []; ses = {}; refunds = []; sent = []; down = false; S = undefined; app = makeBook({ sql, env: (k) => env[k], http, store: { async put() {}, async url(i) { return "u/" + i; } } });
});
const call = async (action, b = {}) => { const r = await app(new Request("http://x/", { method: "POST", body: JSON.stringify({ action, k: K, s: S, ...b }) })), d = await r.json(); if (!r.ok) throw new Error(d.error); return d; };
const signin = async () => { await call("login"); const l = sent.at(-1).text.match(/#l=([\w-]+)/)[1]; S = (await call("enter", { l })).s; return l; };
const stripeOn = () => { env.STRIPE_TEST_KEY = "sk_test_x"; app = makeBook({ sql, env: (k) => env[k], http, store: { async put() {}, async url() {} } }); };
async function want(over = {}) { await signin(); await call("price", { service: "mowing", size: "small", dollars: "80" }); const { days } = await call("days"), d = Object.keys(days).sort()[3]; return { service: "mowing", size: "small", postcode: "2170", suburb: "Casula", day: d, slot: days[d][0], price: 8000, safe: true, terms: true, photos: [(await call("photo", { data: JPG })).id], address: "1 Test St", name: "Olive", mobile: "0400 000 000", email: "olive@example.com", ...over }; }
const booked = async (o) => { const r = await call("book", await want(o)); return (await call("practice", r), r.b); };

test("fee is 10%, at most $650", () => assert.deepEqual([8000, 650000, 650001, 2000000, 8005].map(feeOf), [800, 65000, 65000, 65000, 801]));
test("closed without the private code", async () => { for (const a of ["start", "area", "wait", "days", "photo", "book"]) await assert.rejects(call(a, { k: "x", postcode: "2170" }), /isn't open/); });
test("area, suburbs and waitlist", async () => {
  assert.ok((await call("area", { postcode: "2170" })).suburbs.includes("Liverpool")); assert.equal((await call("area", { postcode: "2000" })).suburbs, null); await assert.rejects(call("area", { postcode: "21" }), /4 digit/);
  await call("wait", { postcode: "2000", email: "a@b.co" }); await call("wait", { postcode: "2000", email: "A@b.co" }); assert.equal((await sql`select * from waitlist`).length, 1);
});
test("every price starts as TBC and can't be booked", async () => { assert.ok((await call("start")).prices.every((p) => p.cents === null)); const w = await want(); await call("price", { service: "mowing", size: "small", dollars: "" }); await assert.rejects(call("book", w), /doesn't have a price/); });
test("times are in Sydney, at least 24 hours away, at most 30 days", async () => {
  const { days } = await call("days"); const all = Object.entries(days).flatMap(([d, s]) => s.map((x) => [d, x])); const ts = await Promise.all(all.map(async ([d, s]) => (await sql`select (${d}::date+(${s}||':00')::time) at time zone 'Australia/Sydney' t`)[0].t - Date.now()));
  assert.ok(Math.min(...ts) >= 864e5 - 5000 && Math.max(...ts) < 31 * 864e5); assert.ok(all.length > 80);
  await assert.rejects(call("book", await want({ day: new Date().toISOString().slice(0, 10) })), /no longer free/); await assert.rejects(call("book", await want({ day: "2027-02-31" })), /Choose a day/);
});
test("only the three jobs, with photos, the right price and the safety questions", async () => {
  const w = await want(); for (const [o, re] of [[{ service: "electrical" }, /Choose a job/], [{ size: "huge" }, /size/], [{ price: 1 }, /now \$80/], [{ safe: false }, /questions/], [{ photos: [] }, /photos/], [{ suburb: "Penrith" }, /suburb/], [{ postcode: "2000" }, /area/], [{ terms: false }, /agree/], [{ mobile: "1" }, /mobile/]]) await assert.rejects(call("book", { ...w, ...o }), re);
  await assert.rejects(sql`insert into prices(service,size) values('electrical','small')`);
  await call("book", w); await assert.rejects(call("book", w), /photos again/); await assert.rejects(call("photo", { data: btoa("<svg>") }), /didn't work/);
});
test("practice payment, then cancel with a refund", async () => {
  const r = await call("book", await want()); assert.equal(r.practice, true); await assert.rejects(call("practice", { ...r, declined: true }), /declined/); assert.equal((await call("booking", r)).status, "unpaid");
  await Promise.all([call("practice", r), call("practice", r)]); const b = await call("booking", r); assert.equal(b.status, "booked"); assert.equal(b.canCancel, true); assert.equal((await sql`select * from outbox`).length, 2); assert.equal(sent.length, 1); // only the sign-in email left the building
  let d = await call("all"); assert.deepEqual(d.fees, { booked: 800, refunded: 0, jobs: 1 }); assert.ok(!JSON.stringify(d.bookings).includes(r.b)); assert.equal((await call("photos", { id: d.bookings[0].id })).urls.length, 1);
  assert.equal((await call("cancel", r)).status, "cancelled"); await assert.rejects(call("cancel", r), /can't be cancelled/); d = await call("all"); assert.deepEqual(d.fees, { booked: 0, refunded: 8000, jobs: 0 });
});
test("no self-cancel inside 24 hours, but admin can refund once", async () => { const b = await booked(); await sql`update bookings set starts_at=now()+interval '23 hours'`; await assert.rejects(call("cancel", { b }), /can't be cancelled/); const [{ id }] = await sql`select id from bookings`; const r = await Promise.allSettled([call("refund", { id }), call("refund", { id })]); assert.ok(r.some((x) => x.status === "fulfilled")); assert.equal((await call("booking", { b })).status, "refunded"); });
test("problem reported, then sorted", async () => { const b = await booked(); await call("problem", { b, text: "Missed the back" }); const [{ id }] = await sql`select id from bookings`; await assert.rejects(call("fixed", { id, note: "" }), /note/); await call("fixed", { id, note: "Called them" }); assert.equal((await call("booking", { b })).problemFixed, true); });
test("admin needs the emailed link, which works once", async () => {
  for (const a of ["all", "photos", "price", "samples", "refund", "fixed", "tradie", "check", "approve", "leave"]) await assert.rejects(call(a, { s: crypto.randomUUID() }), /Sign in/);
  const l = await signin(); assert.equal(sent[0].to[0], "info@jobute.com.au"); await assert.rejects(call("enter", { l }), /used or is too old/); await assert.rejects(call("all", { s: l }), /Sign in/); await call("all"); await call("leave"); await assert.rejects(call("all"), /Sign in/);
  await call("login"); const l2 = sent.at(-1).text.match(/#l=([\w-]+)/)[1]; await sql`update admin_keys set expires_at=now()-interval '1 minute'`; await assert.rejects(call("enter", { l: l2 }), /too old/);
});
test("pretend prices never replace real ones and clear away", async () => { await signin(); await call("price", { service: "mowing", size: "small", dollars: "77.50" }); let d = await call("samples", { on: true }); assert.ok(d.prices.every((p) => p.cents)); d = await call("samples", {}); assert.deepEqual(d.prices.filter((p) => p.cents).map((p) => p.cents), [7750]); await assert.rejects(call("price", { service: "mowing", size: "small", dollars: "5" }), /\$10/); });
test("badges need a check and go when it expires", async () => {
  await signin(); let d = await call("tradie", { business: "Test Mowing", name: "T", mobile: "0400000000", email: "t@example.com", services: ["mowing"] }); const id = d.tradies[0].id; await assert.rejects(call("approve", { id, on: true }), /ABN and insurance/); await assert.rejects(call("check", { id, kind: "insurance", ref: "X" }), /expiry/); await assert.rejects(call("check", { id, kind: "insurance", expires: "2020-01-01" }), /already expired/);
  await call("check", { id, kind: "abn", ref: "90 819 033 079" }); await call("check", { id, kind: "insurance", ref: "X", expires: "2030-01-01" }); d = await call("approve", { id, on: true }); assert.equal(d.tradies[0].approved, true); assert.ok(d.tradies[0].checks.every((c) => c.current));
  await sql`update checks set expires_on=current_date-2 where kind='insurance'`; d = await call("all"); assert.equal(d.tradies[0].checks.find((c) => c.kind === "insurance").current, false);
});
test("Stripe: paid even if the customer never comes back; refunded once", async () => {
  stripeOn(); const r = await call("book", await want()); assert.match(r.url, /checkout\.stripe/); assert.equal((await call("pay", r)).url, r.url); await assert.rejects(call("practice", r), /Stripe/); const c = calls.find((c) => c.p === "checkout/sessions"); assert.equal(c.b["line_items[0][price_data][unit_amount]"], "8000"); assert.equal(c.b["line_items[0][price_data][currency]"], "aud");
  Object.assign(Object.values(ses)[0], { status: "complete", payment_status: "paid", payment_intent: "pi_1" }); let d = await call("all"); assert.equal(d.bookings[0].status, "booked"); assert.equal((await call("pay", r)).done, true);
  const id = d.bookings[0].id; refunds.no = true; await assert.rejects(call("refund", { id }), /said no/); assert.equal((await call("booking", r)).status, "booked"); refunds.no = false;
  down = true; await assert.rejects(call("refund", { id }), /didn't answer/); down = false; assert.equal((await call("booking", r)).status, "refunding"); await call("refund", { id }); assert.equal((await call("booking", r)).status, "refunded"); assert.equal(refunds.length, 1); assert.equal(refunds[0].payment_intent, "pi_1");
});
test("a live key is never used", async () => { env.STRIPE_TEST_KEY = "sk_live_x"; app = makeBook({ sql, env: (k) => env[k], http, store: { async put() {} } }); assert.equal((await call("book", await want())).practice, true); assert.equal(calls.length, 0); });
