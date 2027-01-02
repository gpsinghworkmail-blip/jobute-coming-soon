// PGURL=postgres://... node --test _server/book/test/book.test.mjs   (uses and wipes the "booktest" schema of a local database)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { makeBook, feeOf, abnOk } from "../core.js";
const sql = postgres(process.env.PGURL, { prepare: false, max: 5, onnotice() {}, connection: { search_path: "booktest" } });
const ABN = "51824753556", PDF = Buffer.from("%PDF-1.4 test").toString("base64"); // the ATO's own ABN, for testing
const JPG = Buffer.from([255, 216, 255, 224, 1, 2, 3]).toString("base64");
let env, calls, ses, refunds, transfers, accts, reversals, noConnect, down, sent, app, K, S;
const nest = (q) => Object.fromEntries(new URLSearchParams(q));
async function http(url, o) {
  if (url.includes("resend")) { sent.push(JSON.parse(o.body)); return new Response("{}"); }
  const p = new URL(url).pathname.slice(4), b = nest(o.body || ""), key = o.headers["Idempotency-Key"]; calls.push({ p, b, key, m: o.method }); if (down) throw new Error("offline");
  if (p === "checkout/sessions") { const old = Object.values(ses).find((s) => s.key === key); if (old) return Response.json(old); const s = ses["cs_" + calls.length] = { id: "cs_" + calls.length, key, status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/x" + calls.length, amount_total: +b["line_items[0][price_data][unit_amount]"] }; return Response.json(s); }
  if (p.startsWith("checkout/sessions/")) return Response.json(ses[p.split("/")[2]]);
  if (p === "refunds") { if (refunds.no) return Response.json({ error: { code: "nope" } }, { status: 400 }); if (!refunds.some((r) => r.key === key)) refunds.push({ ...b, key }); return Response.json({ id: "re" }); }
  if (p === "accounts") { if (noConnect) return Response.json({ error: { type: "invalid_request_error" } }, { status: 400 }); const a = { id: "acct_" + calls.length, capabilities: { transfers: "inactive" }, b }; accts[a.id] = a; return Response.json(a); }
  if (p.startsWith("accounts/")) return Response.json(accts[p.split("/")[1]]);
  if (p === "account_links") return Response.json({ url: "https://connect.stripe.com/setup/x" });
  if (p.startsWith("payment_intents/")) return Response.json({ id: p.split("/")[1], latest_charge: "ch_1" });
  if (p === "transfers") { if (transfers.no) return Response.json({ error: { code: "balance_insufficient" } }, { status: 400 }); let t = transfers.find((t) => t.key === key); if (!t) transfers.push(t = { ...b, key, id: "tr_" + transfers.length }); if (transfers.lost) throw new Error("timed out"); return Response.json({ id: t.id }); }
  if (p.endsWith("/reversals")) { if (reversals.no) return Response.json({ error: { code: "balance_insufficient" } }, { status: 400 }); if (!reversals.some((r) => r.key === key)) reversals.push({ p, key }); return Response.json({ id: "trr" }); }
  throw new Error(p);
}
before(async () => { await sql.unsafe("drop schema if exists booktest cascade; create schema booktest"); await sql.unsafe(readFileSync(new URL("../schema.sql", import.meta.url), "utf8") + readFileSync(new URL("../stage2.sql", import.meta.url), "utf8")); [{ code: K }] = await sql`select code from settings`; });
after(() => sql.end());
beforeEach(async () => {
  await sql`truncate bookings,photos,waitlist,tradies,checks,admin_keys,outbox,papers,offers`; await sql`update prices set cents=null,sample=false`;
  env = { RESEND_API_KEY: "x" }; calls = []; ses = {}; refunds = []; transfers = []; reversals = []; accts = {}; noConnect = false; sent = []; down = false; S = undefined; app = makeBook({ sql, env: (k) => env[k], http, store: { async put() {}, async url(i) { return "u/" + i; } } });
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
  await Promise.all([call("practice", r), call("practice", r)]); const b = await call("booking", r); assert.equal(b.status, "booked"); assert.equal(b.canCancel, true); assert.equal((await sql`select * from outbox`).length, 3); assert.equal(sent.length, 1); // only the sign-in email left the building
  let d = await call("all"); assert.deepEqual(d.fees, { earned: 0, booked: 800, refunded: 0, tradies: 0, jobs: 0 }); assert.ok(!JSON.stringify(d.bookings).includes(r.b)); assert.equal((await call("photos", { id: d.bookings[0].id })).urls.length, 1);
  assert.equal((await call("cancel", r)).status, "cancelled"); await assert.rejects(call("cancel", r), /can't be cancelled/); d = await call("all"); assert.deepEqual(d.fees, { earned: 0, booked: 0, refunded: 8000, tradies: 0, jobs: 0 });
});
test("no self-cancel inside 24 hours, but admin can refund once", async () => { const b = await booked(); await sql`update bookings set starts_at=now()+interval '23 hours'`; await assert.rejects(call("cancel", { b }), /can't be cancelled/); const [{ id }] = await sql`select id from bookings`; const r = await Promise.allSettled([call("refund", { id }), call("refund", { id })]); assert.ok(r.some((x) => x.status === "fulfilled")); assert.equal((await call("booking", { b })).status, "refunded"); });
test("problem reported, then sorted", async () => { const b = await booked(); await call("problem", { b, text: "Missed the back" }); const [{ id }] = await sql`select id from bookings`; await assert.rejects(call("fixed", { id, note: "" }), /note/); await call("fixed", { id, note: "Called them" }); assert.equal((await call("booking", { b })).problemFixed, true); });
test("admin needs the emailed link, which works once", async () => {
  for (const a of ["all", "photos", "price", "samples", "refund", "fixed", "finished", "skip", "pretend", "paperurl", "check", "approve", "leave"]) await assert.rejects(call(a, { s: crypto.randomUUID() }), /Sign in/);
  const l = await signin(); assert.equal(sent[0].to[0], "info@jobute.com.au"); await assert.rejects(call("enter", { l }), /used or is too old/); await assert.rejects(call("all", { s: l }), /Sign in/); await call("all"); await call("leave"); await assert.rejects(call("all"), /Sign in/);
  await call("login"); const l2 = sent.at(-1).text.match(/#l=([\w-]+)/)[1]; await sql`update admin_keys set expires_at=now()-interval '1 minute'`; await assert.rejects(call("enter", { l: l2 }), /too old/);
});
test("pretend prices never replace real ones and clear away", async () => { await signin(); await call("price", { service: "mowing", size: "small", dollars: "77.50" }); let d = await call("samples", { on: true }); assert.ok(d.prices.every((p) => p.cents)); d = await call("samples", {}); assert.deepEqual(d.prices.filter((p) => p.cents).map((p) => p.cents), [7750]); await assert.rejects(call("price", { service: "mowing", size: "small", dollars: "5" }), /\$10/); });
// A real sign-up, confirmed, checked and approved.
const join = async (over = {}) => ({ business: "Mow Co", name: "Tess", mobile: "0400000001", email: "t@example.com", services: ["mowing"], areas: ["2170"], abn: ABN, insurer: "QBE", cover: "5,000,000", expires: "2030-01-01", terms: true, paper: (await call("paper", { data: PDF })).id, ...over });
const last = async (to) => (await sql`select * from outbox where to_email=${to} order by id desc limit 1`)[0];
async function tradie(over, pays = { practice: true }) {
  const j = await join(over); await call("tjoin", j); await sql`update tradies set ip_hash=null`; const [{ token: t, id }] = await sql`select token,id from tradies where email=${j.email}`; await call("me", { t }); if (!S) await signin();
  for (const c of [{ kind: "abn", ref: ABN }, { kind: "id", ref: "Stripe" }, { kind: "insurance", ref: "QBE", cover: "5000000", expires: "2030-01-01" }]) await call("check", { id, ...c }); await call("approve", { id, on: true }); if (pays) await call("payouts", { t, ...pays }); return { t, id };
}
const only = async () => (await sql`select * from bookings order by created_at desc limit 1`)[0], skip = async (to) => call("skip", { id: (await only()).id, to });

test("the 4 hours only count from 7am to 7pm in Sydney", async () => {
  for (const [at, want] of [["2027-01-05 09:00", "2027-01-05 13:00"], ["2027-01-05 17:30", "2027-01-06 09:30"], ["2027-01-05 22:00", "2027-01-06 11:00"], ["2027-01-05 03:00", "2027-01-05 11:00"], ["2027-01-05 15:00", "2027-01-05 19:00"], ["2027-04-03 18:00", "2027-04-04 10:00"]]) assert.equal((await sql`select (work_until(${at}::timestamp at time zone 'Australia/Sydney','4 hours') at time zone 'Australia/Sydney')::timestamp::text t`)[0].t.slice(0, 16), want);
});
test("tradie sign-up: real ABN, $5 million cover, never StillForm, no peeking at who joined", async () => {
  assert.ok(abnOk(ABN) && !abnOk("51824753557")); const j = await join();
  for (const [o, re] of [[{ abn: "51824753557" }, /Check the ABN/], [{ abn: "90 819 033 079" }, /StillForm/], [{ email: "x@stillformprojects.com.au" }, /StillForm/], [{ cover: "4999999" }, /\$5 million/], [{ expires: "2020-01-01" }, /ended/], [{ services: ["electrical"] }, /job/], [{ areas: ["2000"] }, /area/], [{ terms: false }, /agree/], [{ paper: crypto.randomUUID() }, /certificate/]]) await assert.rejects(call("tjoin", { ...j, ...o }), re);
  await assert.rejects(call("paper", { data: btoa("hello there") }), /photo or a PDF/); assert.deepEqual(await call("tjoin", j), { ok: true }); assert.match((await last("t@example.com")).body, /book-tradie\.html#t=/);
  assert.deepEqual(await call("tjoin", await join({ business: "Other", email: "T@example.com" })), { ok: true }); const t = await sql`select * from tradies`; assert.equal(t.length, 1); assert.equal(t[0].business, "Mow Co"); assert.equal(t[0].confirmed_at, null);
  await signin(); const d = await call("all"); assert.ok(!JSON.stringify(d).includes('"token"')); assert.match((await call("paperurl", { id: d.tradies[0].papers[0].id })).url, /\.pdf$/); assert.equal(sent.length, 1);
});
test("badges need a check, $5 million cover, and go when they expire", async () => {
  await signin(); await call("tjoin", await join()); let d = await call("all"); const id = d.tradies[0].id; await assert.rejects(call("approve", { id, on: true }), /ABN, ID and insurance/); await assert.rejects(call("check", { id, kind: "insurance", ref: "X", cover: "5000000" }), /expiry/); await assert.rejects(call("check", { id, kind: "insurance", cover: "1000000", expires: "2030-01-01" }), /\$5 million/); await assert.rejects(call("check", { id, kind: "insurance", cover: "5000000", expires: "2020-01-01" }), /already expired/); await assert.rejects(call("check", { id, kind: "abn", ref: "90819033079" }), /StillForm/);
  const { t } = await tradie({ email: "two@example.com" }); const b = await booked(); await call("accept", { t, id: (await only()).id }); assert.deepEqual((await call("booking", { b })).tradie.badges.map((x) => x.kind).sort(), ["abn", "id", "insurance"]);
  await sql`update checks set expires_on=current_date-2 where kind='insurance'`; assert.deepEqual((await call("booking", { b })).tradie.badges.map((x) => x.kind).sort(), ["abn", "id"]);
});
test("only ready, matching tradies are asked, and first to accept gets it", async () => {
  const a = await tradie(), b = await tradie({ email: "b@example.com" }), no = [await tradie({ email: "area@example.com", areas: ["2168"] }), await tradie({ email: "job@example.com", services: ["gutters"] }), await tradie({ email: "unpaid@example.com" }, null), await tradie({ email: "off@example.com" }), await tradie({ email: "soon@example.com" })];
  await call("approve", { id: no[3].id, on: false }); await sql`update checks set expires_on=today() where tradie_id=${no[4].id} and kind='insurance'`; await sql`delete from outbox`; await sql`update tradies set emails=false where id=${b.id}`;
  const k = await booked(), x = await only(); assert.deepEqual((await sql`select tradie_id from offers`).map((o) => o.tradie_id).sort(), [a.id, b.id].sort()); const m = await last("t@example.com"); assert.match(m.subject, /you earn \$72/); assert.match(m.body, /fee \$8/); assert.ok(!m.body.includes("1 Test St") && !m.body.includes("Olive")); assert.equal(await last("b@example.com"), undefined);
  for (const n of no) { assert.equal((await call("me", { t: n.t })).open.length, 0); await assert.rejects(call("accept", { t: n.t, id: x.id }), /has gone/); } const o = await call("me", { t: a.t }); assert.equal(o.open[0].earns, 7200); assert.ok(!JSON.stringify(o).includes("1 Test St"));
  const r = await Promise.allSettled([call("accept", { t: a.t, id: x.id }), call("accept", { t: b.t, id: x.id })]); assert.deepEqual(r.map((y) => y.status).sort(), ["fulfilled", "rejected"]); const won = r.find((y) => y.status === "fulfilled").value; assert.equal(won.mine[0].address, "1 Test St"); assert.equal((await call("booking", { b: k })).tradie.business, "Mow Co"); assert.match((await last("olive@example.com")).body, /Insurance checked/);
});
test("nobody accepts: GS is told, customer picks a new time or a full refund", async () => {
  const k = await booked(); assert.match((await last("info@jobute.com.au")).subject, /No tradie/); await skip("answer"); assert.equal((await call("booking", { b: k })).status, "unfilled"); assert.match((await last("info@jobute.com.au")).subject, /Nobody took/); const m = await last("olive@example.com"); assert.match(m.body, /new time/); await call("tick"); assert.equal((await last("olive@example.com")).id, m.id); // told once
  const { t } = await tradie(), { days } = await call("days"), d = Object.keys(days).sort()[6]; await assert.rejects(call("newtime", { b: k, day: new Date().toISOString().slice(0, 10), slot: "08" }), /no longer free/); assert.equal((await call("newtime", { b: k, day: d, slot: "14" })).status, "booked"); await assert.rejects(call("newtime", { b: k, day: d, slot: "14" }), /can't be moved/); assert.equal((await call("me", { t })).open.length, 1);
  await skip("answer"); await assert.rejects(call("accept", { t, id: (await only()).id }), /has gone/); assert.equal((await call("cancel", { b: k })).status, "cancelled");
  const k2 = await booked({ email: "two@example.com" }); await skip("answer"); await call("booking", { b: k2 }); await skip("choose"); assert.equal((await call("booking", { b: k2 })).status, "refunded");
});
test("tradie gives a job back: others are asked, and it isn't offered to them again", async () => {
  const a = await tradie(), b = await tradie({ email: "b@example.com" }), k = await booked(), { id } = await only(); await call("accept", { t: a.t, id }); await assert.rejects(call("drop", { t: b.t, id }), /can't be given back/); const d = await call("drop", { t: a.t, id }); assert.equal(d.open.length + d.mine.length, 0); assert.equal((await call("booking", { b: k })).status, "booked"); await call("accept", { t: b.t, id });
  await sql`update bookings set starts_at=now()+interval '2 hours'`; await call("drop", { t: b.t, id }); assert.equal((await call("booking", { b: k })).status, "unfilled");
});
test("paid 48 hours after it's done, less our fee; a problem stops it", async () => {
  const { t } = await tradie(), k = await booked(), { id } = await only(); await call("accept", { t, id }); await assert.rejects(call("done", { t, id }), /once its time/); await skip("day"); await call("done", { t, id }); await call("tick"); let x = await only(); assert.equal(x.status, "done"); assert.ok(Math.abs(x.pay_after - x.done_at - 48 * 36e5) < 1000);
  await call("problem", { b: k, text: "Missed a bit" }); await skip("pay"); await call("tick"); assert.equal((await only()).status, "done"); assert.equal((await call("me", { t })).mine[0].held, true); await call("fixed", { id, note: "They went back" }); await call("tick"); x = await only(); assert.equal(x.status, "complete"); assert.equal(x.payout_kind, "practice"); assert.match((await last("t@example.com")).body, /\$72/);
  assert.deepEqual((await call("all")).fees, { earned: 800, booked: 0, refunded: 0, tradies: 7200, jobs: 1 });
});
test("Stripe payouts: right amount, tied to the customer's payment, never twice; taken back on refund", async () => {
  stripeOn(); noConnect = true; const { t } = await tradie({}, null); assert.equal((await call("payouts", { t })).practice, true); noConnect = false; assert.match((await call("payouts", { t })).url, /connect\.stripe/); await call("payouts", { t }); assert.equal(Object.keys(accts).length, 1); await assert.rejects(call("payouts", { t, practice: true }), /Stripe's page/);
  assert.equal((await call("me", { t })).payoutsReady, false); const a = Object.values(accts)[0]; assert.equal(a.b["controller[losses][payments]"], "application"); a.capabilities.transfers = "active"; assert.equal((await call("me", { t })).payoutsReady, true);
  const r = await call("book", await want()); Object.assign(Object.values(ses)[0], { status: "complete", payment_status: "paid", payment_intent: "pi_1" }); await call("tick"); const { id } = await only(); await call("accept", { t, id }); await skip("day"); await call("done", { t, id });
  transfers.no = true; await skip("pay"); assert.match((await only()).pay_error, /balance_insufficient/); transfers.no = false; transfers.lost = true; await call("tick"); assert.equal((await only()).status, "paying"); await assert.rejects(call("refund", { id }), /already been/); transfers.lost = false; await Promise.all([call("tick"), call("tick")]); assert.equal((await only()).status, "complete"); assert.equal(transfers.length, 1); const { amount, destination, source_transaction } = transfers[0]; assert.deepEqual({ amount, destination, source_transaction }, { amount: "7200", destination: a.id, source_transaction: "ch_1" });
  reversals.no = true; await assert.rejects(call("refund", { id }), /couldn't take it back/); assert.equal((await only()).status, "complete"); reversals.no = false; refunds.no = true; await assert.rejects(call("refund", { id }), /took the money back/); assert.equal((await only()).status, "refunding"); refunds.no = false; await call("refund", { id }); assert.equal((await call("booking", r)).status, "refunded"); assert.equal(reversals.length, 1); assert.equal(refunds.length, 1);
});
test("pretend tradies are ready to go and clear away", async () => { await signin(); let d = await call("pretend", { on: true }); assert.equal(d.tradies.length, 2); await call("pretend", { on: true }); const t = d.tradies[0].link.split("=")[1]; await booked(); const { id } = await only(); await call("accept", { t, id }); await assert.rejects(call("pretend", {}), /still has a job/); await call("refund", { id }); d = await call("pretend", {}); assert.equal(d.tradies.length, 0); assert.equal((await sql`select 1 from outbox where body like '%Please don''t go%'`).length, 1); });
test("Stripe: paid even if the customer never comes back; refunded once", async () => {
  stripeOn(); const r = await call("book", await want()); assert.match(r.url, /checkout\.stripe/); assert.equal((await call("pay", r)).url, r.url); await assert.rejects(call("practice", r), /Stripe/); const c = calls.find((c) => c.p === "checkout/sessions"); assert.equal(c.b["line_items[0][price_data][unit_amount]"], "8000"); assert.equal(c.b["line_items[0][price_data][currency]"], "aud");
  Object.assign(Object.values(ses)[0], { status: "complete", payment_status: "paid", payment_intent: "pi_1" }); let d = await call("all"); assert.equal(d.bookings[0].status, "booked"); assert.equal((await call("pay", r)).done, true);
  const id = d.bookings[0].id; refunds.no = true; await assert.rejects(call("refund", { id }), /said no/); assert.equal((await call("booking", r)).status, "booked"); refunds.no = false;
  down = true; await assert.rejects(call("refund", { id }), /didn't answer/); down = false; assert.equal((await call("booking", r)).status, "refunding"); await call("refund", { id }); assert.equal((await call("booking", r)).status, "refunded"); assert.equal(refunds.length, 1); assert.equal(refunds[0].payment_intent, "pi_1");
});
test("a live key is never used", async () => { env.STRIPE_TEST_KEY = "sk_live_x"; app = makeBook({ sql, env: (k) => env[k], http, store: { async put() {} } }); assert.equal((await call("book", await want())).practice, true); assert.equal(calls.length, 0); });
