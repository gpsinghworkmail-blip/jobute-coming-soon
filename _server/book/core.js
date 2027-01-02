// Book now: fixed-price bookings. No secrets here: they come from the function's environment.
// TEST BUILD: customer and tradie emails go to the outbox table, and only a Stripe test key is ever used.
import { stripe } from "../jobs/stripe.js";
export const SERVICES = { mowing: "Lawn mowing", gutters: "Gutter cleaning", rubbish: "Rubbish removal" };
const SIZES = ["small", "medium", "large"], SLOTS = { "08": "8am to 11am", "11": "11am to 2pm", "14": "2pm to 5pm" };
const KINDS = ["abn", "id", "insurance", "licence"], SAMPLE = { mowing: [6000, 9000, 13000], gutters: [15000, 19000, 24000], rubbish: [12000, 28000, 48000] };
const TERMS = "book-test", UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, DAY = /^\d{4}-\d{2}-\d{2}$/;
class Bad extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const txt = (v, max, name) => { const s = String(v ?? "").trim(); if (!s && name) throw new Bad(`Add your ${name}.`); if (s.length > max) throw new Bad(`${name ? "Your " + name : "That answer"} is too long.`); return s; };
const id = (v) => { if (!UUID.test(String(v))) throw new Bad("That link isn't valid."); return String(v); };
const mail = (v) => { const s = txt(v, 200, "email"); if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(s)) throw new Bad("Check your email address."); return s; };
const mob = (v) => { let s = txt(v, 20, "mobile").replace(/[\s()-]/g, ""); if (s.startsWith("+61")) s = "0" + s.slice(3); if (!/^04\d{8}$/.test(s)) throw new Bad("Enter an Australian mobile, such as 0400 000 000."); return s; };
const one = (v, list, name) => { if (!list.includes(v)) throw new Bad(`Choose ${name}.`); return v; };
const day = (v, name) => { const s = String(v ?? ""); if (!DAY.test(s) || isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw new Bad(`Choose ${name}.`); return s; };
export const money = (c) => "$" + (c / 100).toLocaleString("en-AU", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19], OURS = "90819033079", COVER = 5000000; // StillForm's ABN, and the lowest public liability cover
export const abnOk = (v) => /^\d{11}$/.test(v) && [...v].reduce((t, x, i) => t + (x - (i ? 0 : 1)) * WEIGHTS[i], 0) % 89 === 0;
// StillForm Projects runs JobUte and sees every booking, so it can never take one.
const abnFrom = (v) => { const s = String(v ?? "").replace(/\s/g, ""); if (!abnOk(s)) throw new Bad("Check the ABN. It has 11 digits."); if (s === OURS) throw new Bad("StillForm Projects can't take Book now jobs."); return s; };
const several = (v, ok, name) => { const s = [...new Set(Array.isArray(v) ? v : [])]; if (!s.length || s.some((x) => !ok.includes(x))) throw new Bad(`Choose at least one ${name}.`); return s; };
const clock = (d) => new Date(d).toLocaleString("en-AU", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" });
export const feeOf = (cents) => Math.min(Math.round(cents / 10), 65000); // 10%, never more than $650
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const when = (b) => `${new Date(b.day + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}, ${SLOTS[b.slot]}`;

export function makeBook({ sql, env, http = fetch, store }) {
  const SITE = env("BOOK_SITE") || "https://jobute.com.au", ADMIN = env("NOTIFY_EMAIL") || "info@jobute.com.au";
  const key = env("BOOK_STRIPE_TEST_KEY") || env("STRIPE_TEST_KEY") || "", pay = /^[sr]k_test_/.test(key) ? stripe(key, http) : null;
  const outbox = (b, to, subject, lines) => sql`insert into outbox(booking_id,to_email,subject,body) values(${b.id},${to},${subject},${lines.join("\n\n")})`;
  async function gate(b) { const [s] = await sql`select is_open,code from settings`; if (!s.is_open && b.k !== s.code) throw new Bad("Book now isn't open yet.", 403); }
  const limit = async (rows, n) => { if (rows[0].n >= n) throw new Bad("That's a lot of tries. Wait an hour and try again.", 429); };
  const BOOKING = sql`id,ref,token,service,size,postcode,suburb,address,notes,day::text as day,slot,starts_at,price,fee,name,mobile,email,status,pay_kind,stripe_session,stripe_payment,paid_at,refunded_at,refund_reason,problem,problem_at,problem_fixed_at,problem_note,created_at,tradie_id,offer_until,unfilled_at,accepted_at,done_at,pay_after,paid_out_at,payout_kind,transfer_id,reversed_at,pay_error,pay_tries,was`;
  const find = async (t) => { const [b] = await sql`select ${BOOKING} from bookings where token=${id(t)}`; if (!b) throw new Bad("That link isn't valid."); return b; };
  const TRADIE = sql`id,token,business,name,mobile,email,services,areas,approved,confirmed_at,emails,sample,abn,insurer,cover,insured_to::text as insured_to,licence,stripe_account,payouts,payouts_ready,created_at`;
  const byId = async (i) => (i ? (await sql`select ${TRADIE} from tradies where id=${i}`)[0] : null);
  const who = async (t) => { const [x] = await sql`select ${TRADIE} from tradies where token=${id(t)}`; if (!x) throw new Bad("That link isn't valid."); return x; };
  const CHECKS = (t) => sql`select kind,ref,cover,checked_on::text as checked_on,expires_on::text as expires_on,(expires_on is null or expires_on>=today()) as current from checks where tradie_id=${t}`;
  const badges = async (t) => (await CHECKS(t)).filter((c) => c.current && (c.kind !== "insurance" || c.cover >= COVER)).map((c) => ({ kind: c.kind, on: c.checked_on }));
  const held = (b) => !!b.problem && !b.problem_fixed_at, earns = (b) => b.price - b.fee, job = (b) => SERVICES[b.service].toLowerCase(), page = (b) => `${SITE}/book.html#b=${b.token}`, tpage = (t) => `${SITE}/book-tradie.html#t=${t.token}`;
  const canCancel = (b) => b.status === "unfilled" || (["booked", "taken"].includes(b.status) && new Date(b.starts_at) - Date.now() > 864e5);
  const canReport = (b) => ["booked", "taken", "done", "paying", "complete"].includes(b.status) && !held(b);
  async function view(b) {
    const t = ["taken", "done", "paying", "complete"].includes(b.status) ? await byId(b.tradie_id) : null;
    return { ref: b.ref, service: b.service, serviceName: SERVICES[b.service], size: b.size, suburb: b.suburb, postcode: b.postcode, address: b.address, notes: b.notes, when: when(b), price: b.price, status: b.status === "paying" ? "done" : b.status, email: b.email, practice: b.pay_kind === "practice", canCancel: canCancel(b), canReport: canReport(b), problem: b.problem, problemFixed: !!b.problem_fixed_at, answerBy: b.offer_until && clock(b.offer_until), reportBy: b.pay_after && clock(b.pay_after), tradie: t && { business: t.business, name: t.name, mobile: t.mobile, badges: await badges(t.id) } };
  }
  async function slotAt(date, slot) { const [t] = await sql`select ((${date}::date+(${slot}||':00')::time) at time zone 'Australia/Sydney') as at, ((${date}::date+(${slot}||':00')::time) at time zone 'Australia/Sydney') between now()+interval '24 hours' and now()+interval '31 days' as ok`; if (!t.ok) throw new Bad("That time is no longer free. Choose another."); return t.at; }

  // Email every approved tradie who does this job in this postcode.
  async function offer(b) {
    const list = await sql`select ${TRADIE} from tradies where can_take(id,${b.id})`;
    for (const t of list) {
      await sql`insert into offers(booking_id,tradie_id) values(${b.id},${t.id}) on conflict(booking_id,tradie_id) do update set sent_at=now()`;
      if (t.emails) await outbox(b, t.email, `${SERVICES[b.service]} in ${b.suburb}: you earn ${money(earns(b))}`, [`Hi ${t.name},`, `${SERVICES[b.service]}, ${b.size}, in ${b.suburb} ${b.postcode}. ${when(b)}.`, `Price ${money(b.price)}. JobUte's 10% fee ${money(b.fee)}. You earn ${money(earns(b))}.`, `First to accept gets it. Open until ${clock(b.offer_until)}.`, `See the photos and accept: ${tpage(t)}`, `Stop these emails: ${tpage(t)}&stop=1`]);
    }
    return list.length;
  }
  const tellNone = (b) => outbox(b, ADMIN, `No tradie for ${b.ref} yet`, [`No approved tradie covers ${job(b)} in ${b.suburb} right now. The customer will be asked to pick a new time or take a refund at ${clock(b.offer_until)}.`]);

  async function paid(b, kind, payment) {
    const [x] = await sql`update bookings set status='booked',paid_at=now(),pay_kind=${kind},stripe_payment=${payment},offer_until=least(work_until(now(),interval '4 hours'),starts_at-interval '2 hours') where id=${b.id} and status='unpaid' returning ${BOOKING}`; if (!x) return find(b.token);
    await outbox(x, x.email, `Booking ${x.ref} confirmed`, [`Hi ${x.name},`, `Your ${SERVICES[x.service].toLowerCase()} is booked for ${when(x)} at ${x.address}, ${x.suburb}. You paid ${money(x.price)}.`, "We're now finding your tradie. If nobody takes it by " + clock(x.offer_until) + ", you can pick a new time or get a full refund.", `See or cancel your booking: ${page(x)}`]);
    await outbox(x, ADMIN, `New booking ${x.ref}: ${SERVICES[x.service]} in ${x.suburb}`, [`${when(x)}. Paid ${money(x.price)}. JobUte fee ${money(x.fee)}.`]);
    if (!(await offer(x))) await tellNone(x);
    return x;
  }
  // Ask Stripe whether the payment went through, in case the customer never came back to our page.
  async function settle(b) {
    if (b.status !== "unpaid" || !b.stripe_session || !pay) return b;
    const s = await pay.get("checkout/sessions/" + b.stripe_session);
    return s.payment_status === "paid" && +s.amount_total === b.price ? paid(b, "stripe", s.payment_intent) : b;
  }
  async function refund(b, to, reason, from = ["booked", "unfilled", "taken", "done", "complete", "refunding"]) {
    const [x] = await sql`update bookings set was=case when status='refunding' then was else status end,status='refunding',refund_reason=${reason} where id=${b.id} and status=any(${from}) returning ${BOOKING}`; if (!x) throw new Bad("This booking has already been refunded or changed. Reload the page.");
    const undo = () => sql`update bookings set status=was,refund_reason=null where id=${x.id} and status='refunding' and reversed_at is null`;
    if (x.pay_kind === "stripe" && !pay) { await undo(); throw new Bad("Stripe isn't connected, so the refund didn't go through."); }
    // Already paid the tradie? Take that money back first.
    if (x.was === "complete" && x.transfer_id && !x.reversed_at) {
      try { await pay.post(`transfers/${x.transfer_id}/reversals`, {}, "reverse-" + x.id); } catch (e) { if (e.sure) await undo(); console.error(e.message); throw new Bad(e.sure ? "The tradie has been paid and Stripe couldn't take it back. Nothing has changed." : "Stripe didn't answer. Try the refund again in a minute."); }
      await sql`update bookings set reversed_at=now() where id=${x.id}`; x.reversed_at = new Date();
    }
    if (x.pay_kind === "stripe") {
      try { await pay.post("refunds", { payment_intent: x.stripe_payment }, "refund-" + x.id); }
      catch (e) { if (e.code !== "charge_already_refunded") { if (e.sure) await undo(); console.error(e.message); throw new Bad(e.sure && !x.reversed_at ? "Stripe said no to the refund. Nothing has changed." : e.sure ? "Stripe took the money back from the tradie but said no to the refund. Try again, or refund it in Stripe." : "Stripe didn't answer. Try the refund again in a minute."); } }
    }
    const [y] = await sql`update bookings set status=${to},refunded_at=now() where id=${x.id} and status='refunding' returning ${BOOKING}`; if (!y) return find(x.token);
    await outbox(y, y.email, `Booking ${y.ref} ${to === "cancelled" ? "cancelled" : "refunded"}`, [`Hi ${y.name},`, `Your ${job(y)} booking for ${when(y)} is ${to === "cancelled" ? "cancelled" : "off"}. We've refunded the full ${money(y.price)}. Banks usually take 5 to 10 business days to show it.`]);
    const t = await byId(y.tradie_id); if (t) await outbox(y, t.email, `Job ${y.ref} is off`, [`Hi ${t.name},`, `The ${job(y)} in ${y.suburb} on ${when(y)} is cancelled and the customer has been refunded.${y.was === "taken" ? " Please don't go." : " You won't be paid for it. Reply if you think that's wrong."}`]);
    return y;
  }
  // 48 hours after the job is done, with no open problem: send the tradie the price less our fee. Our fee simply stays behind.
  async function payTradie(b) {
    const [x] = await sql`update bookings set status='paying' where id=${b.id} and (status='paying' or (status='done' and pay_after<=now() and (problem is null or problem_fixed_at is not null))) returning ${BOOKING}`; if (!x) return;
    const t = await byId(x.tradie_id); let kind = "practice", transfer = null;
    if (x.pay_kind === "stripe" && t.payouts === "stripe") {
      if (!pay) { await sql`update bookings set status='done',pay_error='Stripe isn''t connected' where id=${x.id}`; return; }
      try {
        const pi = await pay.get("payment_intents/" + x.stripe_payment);
        transfer = (await pay.post("transfers", { amount: earns(x), currency: "aud", destination: t.stripe_account, source_transaction: pi.latest_charge, transfer_group: x.ref, metadata: { booking: x.id } }, `pay-${x.id}-${x.pay_tries}`)).id; kind = "stripe";
      } catch (e) { console.error(e.message); if (e.sure) await sql`update bookings set status='done',pay_tries=pay_tries+1,pay_error=${e.message} where id=${x.id} and status='paying'`; return; } // No clear answer: stay on "paying" and ask again with the same key, so nobody is paid twice.
    }
    const [y] = await sql`update bookings set status='complete',paid_out_at=now(),payout_kind=${kind},transfer_id=${transfer},pay_error=null where id=${x.id} and status='paying' returning ${BOOKING}`; if (!y) return;
    await outbox(y, t.email, `${money(earns(y))} is on its way for ${y.ref}`, [`Hi ${t.name},`, `${money(y.price)} less JobUte's 10% fee of ${money(y.fee)} is ${money(earns(y))}. Stripe sends it to your bank.`]);
  }
  // Things that happen because time passed. Safe to run as often as we like.
  async function sweep(ask) {
    if (ask) for (const x of await sql`select ${BOOKING} from bookings where status='unpaid' and stripe_session is not null and created_at>now()-interval '2 days' limit 20`) await settle(x).catch((e) => console.error(e.message));
    for (const x of await sql`update bookings set status='unfilled',unfilled_at=now() where status='booked' and offer_until<=now() returning ${BOOKING}`) {
      await outbox(x, x.email, `We couldn't find a tradie for ${x.ref} yet`, [`Hi ${x.name},`, `Nobody could take your ${job(x)} on ${when(x)}. Sorry about that.`, "Pick a new time, or get all your money back. It's up to you.", `Choose here: ${page(x)}`, "If we don't hear from you in 48 hours, we'll refund you in full."]);
      await outbox(x, ADMIN, `Nobody took ${x.ref}: ${SERVICES[x.service]} in ${x.suburb}`, [`${when(x)}, ${money(x.price)}. We've asked the customer to pick a new time or a full refund. Customer: ${x.name}, ${x.mobile}.`]);
    }
    for (const x of await sql`select ${BOOKING} from bookings where status='unfilled' and unfilled_at<now()-interval '48 hours' limit 20`) await refund(x, "refunded", "Nobody took it and the customer didn't choose", ["unfilled"]).catch((e) => console.error(e.message));
    for (const x of await sql`select ${BOOKING} from bookings where status='paying' or (status='done' and pay_after<=now() and (problem is null or problem_fixed_at is not null)) limit 20`) await payTradie(x);
  }
  async function admin(b) {
    const [s] = UUID.test(String(b.s)) ? await sql`select 1 from admin_keys where hash=${await hash(b.s)} and kind='session' and expires_at>now()` : [];
    if (!s) throw new Bad("Sign in again.", 401);
  }

  const note = (to, subject, lines) => outbox({ id: null }, to, subject, lines);
  function insurance(b) {
    const insurer = txt(b.insurer, 80, "insurer"), cover = Math.round(Number(String(b.cover ?? "").replace(/[$,\s]/g, ""))), expires = day(b.expires, "when your insurance ends");
    if (!(cover >= COVER && cover <= 100000000)) throw new Bad("You need at least $5 million public liability cover."); if (Date.parse(expires) < Date.now()) throw new Bad("That insurance has already ended."); return { insurer, cover, expires };
  }
  async function finish(which) {
    const [x] = await sql`update bookings set status='done',done_at=now(),pay_after=now()+interval '48 hours' where ${which} and status='taken' and starts_at<=now() returning ${BOOKING}`; if (!x) throw new Bad("You can mark a job done once its time has started.");
    await outbox(x, x.email, `Your ${job(x)} is done. All good?`, [`Hi ${x.name},`, `Your tradie says ${x.ref} is finished. If anything's wrong, tell us by ${clock(x.pay_after)} and we'll hold their payment while we sort it out.`, `Report a problem: ${page(x)}`, "If all's well, you don't need to do anything."]); return x;
  }

  const act = {
    async start(b) { await gate(b); const prices = await sql`select service,size,cents,sample from prices`; return { test: true, prices, slots: SLOTS, today: (await sql`select (now() at time zone 'Australia/Sydney')::date::text d`)[0].d }; },
    async area(b) { await gate(b); const pc = String(b.postcode ?? "").trim(); if (!/^\d{4}$/.test(pc)) throw new Bad("Enter your 4 digit postcode."); const [a] = await sql`select suburbs from areas where postcode=${pc} and active`; return { postcode: pc, suburbs: a ? a.suburbs : null }; },
    async wait(b, ip) { await gate(b); const pc = String(b.postcode ?? "").trim(); if (!/^\d{4}$/.test(pc)) throw new Bad("Enter your 4 digit postcode."); await sql`insert into waitlist(email,postcode) values(${mail(b.email)},${pc}) on conflict do nothing`; return { ok: true }; },
    async days(b) {
      await gate(b); // Every arrival time from 24 hours away to 30 days away, in Sydney time.
      const rows = await sql`select d::date::text as day, s as slot from generate_series((now() at time zone 'Australia/Sydney')::date, (now() at time zone 'Australia/Sydney')::date+30, interval '1 day') d, unnest(${Object.keys(SLOTS)}::text[]) s where (d::date+(s||':00')::time) at time zone 'Australia/Sydney' >= now()+interval '24 hours' order by 1,2`;
      const out = {}; for (const r of rows) (out[r.day] ||= []).push(r.slot); return { days: out };
    },
    async photo(b, ip) {
      await gate(b); await limit(await sql`select count(*)::int n from photos where ip_hash=${ip} and created_at>now()-interval '1 hour'`, 40);
      let bytes; try { bytes = Uint8Array.from(atob(String(b.data || "")), (c) => c.charCodeAt(0)); } catch { throw new Bad("That photo didn't work. Try another."); }
      if (bytes.length > 900000 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Bad("That photo didn't work. Try another.");
      const pid = crypto.randomUUID(); await store.put(pid + ".jpg", bytes, "image/jpeg"); await sql`insert into photos(id,ip_hash) values(${pid},${ip})`; return { id: pid };
    },
    async book(b, ip) {
      await gate(b); if (b.website) throw new Bad("Something was missing. Try again.");
      const service = one(b.service, Object.keys(SERVICES), "a job"), size = one(b.size, SIZES, "a size"), slot = one(b.slot, Object.keys(SLOTS), "a time"), date = day(b.day, "a day");
      if (b.safe !== true) throw new Bad("Answer the questions about the job first.");
      const [a] = await sql`select suburbs from areas where postcode=${String(b.postcode)} and active`; if (!a) throw new Bad("Book now isn't in your area yet."); one(b.suburb, a.suburbs, "your suburb");
      const [p] = await sql`select cents from prices where service=${service} and size=${size}`; if (!p?.cents) throw new Bad("This job doesn't have a price yet.");
      if (b.price !== p.cents) throw new Bad(`The price is now ${money(p.cents)}. Go back to the size step to see it.`);
      const ids = [...new Set(Array.isArray(b.photos) ? b.photos : [])].map(id); if (ids.length < 1 || ids.length > 4) throw new Bad("Add 1 to 4 photos.");
      const c = { address: txt(b.address, 120, "street address"), notes: txt(b.notes, 500) || null, name: txt(b.name, 80, "name"), mobile: mob(b.mobile), email: mail(b.email) };
      if (b.terms !== true) throw new Bad("Tick the box to agree.");
      const at = await slotAt(date, slot);
      await limit(await sql`select count(*)::int n from bookings where (ip_hash=${ip} or lower(email)=lower(${c.email})) and created_at>now()-interval '1 hour'`, 10);
      const ref = "JU-" + [...crypto.getRandomValues(new Uint8Array(6))].map((x) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 32]).join("");
      const r = await sql.begin(async (q) => {
        const [r] = await q`insert into bookings(ref,service,size,postcode,suburb,address,notes,day,slot,starts_at,price,fee,name,mobile,email,terms,ip_hash) values(${ref},${service},${size},${b.postcode},${b.suburb},${c.address},${c.notes},${date},${slot},${at},${p.cents},${feeOf(p.cents)},${c.name},${c.mobile},${c.email},${TERMS},${ip}) returning id,token`;
        const got = await q`update photos set booking_id=${r.id} where id=any(${ids}) and booking_id is null returning id`; if (got.length !== ids.length) throw new Bad("Add your photos again.");
        return r;
      });
      return act.pay({ b: r.token });
    },
    async pay(b) {
      let x = await settle(await find(b.b)); if (x.status !== "unpaid") return { b: x.token, done: true };
      const [late] = await sql`select 1 from bookings where id=${x.id} and starts_at<now()+interval '20 hours'`; if (late) throw new Bad("That time is too close now. Please book again.");
      if (!pay) return { b: x.token, practice: true, price: x.price };
      if (x.stripe_session) { const s = await pay.get("checkout/sessions/" + x.stripe_session); if (s.status === "open") return { b: x.token, url: s.url }; }
      const s = await pay.post("checkout/sessions", { mode: "payment", customer_email: x.email, allowed_payment_method_types: ["card"], line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: x.price, product_data: { name: `${SERVICES[x.service]}, ${x.size}`, description: `${when(x)}, ${x.suburb}` } } }], payment_intent_data: { transfer_group: x.ref, metadata: { booking: x.id } }, success_url: `${SITE}/book.html#b=${x.token}`, cancel_url: `${SITE}/book.html#p=${x.token}` }, `book-${x.id}-${x.stripe_session || "first"}`);
      await sql`update bookings set stripe_session=${s.id} where id=${x.id}`; return { b: x.token, url: s.url };
    },
    async practice(b) { if (pay) throw new Bad("Pay on Stripe's page instead."); const x = await find(b.b); if (b.declined) throw new Bad("Your card was declined. Nothing was paid. Try another card."); return view(await paid(x, "practice", null)); },
    async booking(b) { await sweep(); return view(await settle(await find(b.b))); },
    async cancel(b) { const x = await find(b.b); if (!canCancel(x)) throw new Bad("This booking can't be cancelled here. Email info@jobute.com.au."); return view(await refund(x, "cancelled", x.status === "unfilled" ? "Nobody took it, customer chose a refund" : "Customer cancelled", ["booked", "unfilled", "taken"])); },
    async newtime(b) {
      const x = await find(b.b), date = day(b.day, "a day"), slot = one(b.slot, Object.keys(SLOTS), "a time"), at = await slotAt(date, slot);
      const [y] = await sql`update bookings set status='booked',day=${date},slot=${slot},starts_at=${at},unfilled_at=null,offer_until=least(work_until(now(),interval '4 hours'),${at}::timestamptz-interval '2 hours') where id=${x.id} and status='unfilled' returning ${BOOKING}`; if (!y) throw new Bad("This booking can't be moved now. Reload the page.");
      await outbox(y, y.email, `New time for ${y.ref}`, [`Hi ${y.name},`, `We're looking for a tradie for ${when(y)}. You'll hear from us by ${clock(y.offer_until)}.`, `See your booking: ${page(y)}`]); if (!(await offer(y))) await tellNone(y); return view(y);
    },
    async problem(b) {
      const x = await find(b.b), text = txt(b.text, 1000); if (!text) throw new Bad("Tell us what went wrong."); if (!canReport(x)) throw new Bad("You can't report a problem on this booking right now. Email info@jobute.com.au.");
      await sql`update bookings set problem=${text},problem_at=now(),problem_fixed_at=null,problem_note=null where id=${x.id}`; const y = await find(b.b);
      await outbox(y, ADMIN, `Problem with ${y.ref}`, [text, y.status === "complete" || y.status === "paying" ? "The tradie has already been paid." : "The tradie won't be paid until you mark this as sorted."]); return view(y);
    },

    // ---- Tradies. Their private link is their sign-in, as on the rest of JobUte.
    async tstart(b) { await gate(b); return { areas: await sql`select postcode,suburbs from areas where active order by postcode` }; },
    async paper(b, ip) {
      await gate(b); await limit(await sql`select count(*)::int n from papers where ip_hash=${ip} and created_at>now()-interval '1 hour'`, 10);
      let x; try { x = Uint8Array.from(atob(String(b.data || "")), (c) => c.charCodeAt(0)); } catch { throw new Bad("That file didn't work. Try another."); }
      const type = x[0] === 0xff && x[1] === 0xd8 && x[2] === 0xff ? "jpg" : String.fromCharCode(...x.slice(0, 5)) === "%PDF-" ? "pdf" : null; if (!type) throw new Bad("Add a photo or a PDF."); if (x.length > 3000000) throw new Bad("That file is too big. Keep it under 3 MB, or take a photo of it.");
      const pid = crypto.randomUUID(); await store.put(pid + "." + type, x, type === "pdf" ? "application/pdf" : "image/jpeg"); await sql`insert into papers(id,type,ip_hash) values(${pid},${type},${ip})`; return { id: pid };
    },
    async tjoin(b, ip) {
      await gate(b); if (b.website) throw new Bad("Something was missing. Try again.");
      const t = { business: txt(b.business, 120, "business name"), name: txt(b.name, 80, "name"), mobile: mob(b.mobile), email: mail(b.email), services: several(b.services, Object.keys(SERVICES), "job"), areas: several(b.areas, (await sql`select postcode from areas where active`).map((a) => a.postcode), "area"), abn: abnFrom(b.abn), licence: txt(b.licence, 60) || null }, ins = insurance(b);
      if (/@(stillformprojects|jobute)\.com(\.au)?$/i.test(t.email)) throw new Bad("StillForm Projects can't take Book now jobs."); if (b.terms !== true) throw new Bad("Tick the box to agree.");
      await limit(await sql`select count(*)::int n from tradies where ip_hash=${ip} and created_at>now()-interval '1 hour'`, 5);
      const pid = id(b.paper), x = await sql.begin(async (q) => {
        const [r] = await q`insert into tradies(business,name,mobile,email,services,areas,abn,licence,insurer,cover,insured_to,terms,ip_hash) values(${t.business},${t.name},${t.mobile},${t.email},${t.services},${t.areas},${t.abn},${t.licence},${ins.insurer},${ins.cover},${ins.expires},${TERMS},${ip}) on conflict(lower(email)) do nothing returning id,token,name,email`; if (!r) return null;
        if (!(await q`update papers set tradie_id=${r.id} where id=${pid} and tradie_id is null returning id`).length) throw new Bad("Add your insurance certificate again."); return r;
      });
      if (x) { await note(x.email, "Confirm your email to get Book now jobs", [`Hi ${x.name},`, "Thanks for joining Book now. Two things left for you: confirm your email, and set up how you get paid.", `Do both here: ${tpage(x)}`, "We'll check your ABN and insurance and let you know."]); await note(ADMIN, `New Book now tradie: ${t.business}`, [`${t.name}, ${t.mobile}. ${t.services.map((s) => SERVICES[s]).join(", ")}. Check their papers in admin: ${SITE}/book-admin.html`]); }
      else { const [o] = await sql`select name,email,token from tradies where lower(email)=lower(${t.email})`; await note(o.email, "Your Book now link", [`Hi ${o.name},`, "You've already joined with this email. Nothing was changed.", `Your page: ${tpage(o)}`]); }
      return { ok: true }; // Same answer either way, so nobody can find out who has joined.
    },
    async me(b) {
      let t = await who(b.t); await sweep(); if (!t.confirmed_at) await sql`update tradies set confirmed_at=now() where id=${t.id}`;
      if (t.stripe_account && pay && !(b.quick && t.payouts_ready)) { const a = await pay.get("accounts/" + t.stripe_account).catch(() => null); if (a) await sql`update tradies set payouts_ready=${a.capabilities?.transfers === "active"} where id=${t.id}`; }
      t = await who(b.t);
      const open = t.approved ? await sql`select ${BOOKING} from bookings where status='booked' and offer_until>now() and can_take(${t.id},id) order by starts_at` : [], mine = await sql`select ${BOOKING} from bookings where tradie_id=${t.id} order by starts_at desc limit 50`;
      const pics = async (x) => Promise.all((await sql`select id from photos where booking_id=${x.id}`).map((p) => store.url(p.id + ".jpg"))), card = (x) => ({ id: x.id, ref: x.ref, serviceName: SERVICES[x.service], service: x.service, size: x.size, suburb: x.suburb, postcode: x.postcode, when: when(x), price: x.price, fee: x.fee, earns: earns(x) });
      return { business: t.business, name: t.name, approved: t.approved, emails: t.emails, sample: t.sample, services: t.services.map((s) => SERVICES[s]), areas: t.areas, payouts: t.payouts, payoutsReady: t.payouts_ready, cover: COVER,
        checks: (await CHECKS(t.id)).map((c) => ({ kind: c.kind, on: c.checked_on, expires: c.expires_on, current: c.current })), insurance: { insurer: t.insurer, cover: t.cover, expires: t.insured_to },
        open: await Promise.all(open.map(async (x) => ({ ...card(x), until: clock(x.offer_until), photos: await pics(x) }))),
        mine: await Promise.all(mine.map(async (x) => ({ ...card(x), status: x.status, held: held(x), payAfter: x.pay_after && clock(x.pay_after), started: new Date(x.starts_at) <= new Date(), ...(x.status === "taken" ? { address: x.address, notes: x.notes, customer: x.name, mobile: x.mobile, photos: await pics(x) } : {}) }))) };
    },
    async accept(b) {
      const t = await who(b.t), i = id(b.id);
      const [x] = await sql`update bookings set status='taken',tradie_id=${t.id},accepted_at=now() where id=${i} and status='booked' and offer_until>now() and can_take(${t.id},id) returning ${BOOKING}`;
      if (!x) { const [o] = await sql`select tradie_id from bookings where id=${i}`; if (o?.tradie_id === t.id) return act.me(b); throw new Bad("Sorry, this job has gone. Someone got in first or the time ran out."); }
      const tags = (await badges(t.id)).map((c) => `${{ abn: "ABN", id: "ID", insurance: "Insurance", licence: "Licence" }[c.kind]} checked ${c.on.split("-").reverse().join("/")}`);
      await outbox(x, x.email, `${t.business} is doing your ${job(x)}`, [`Hi ${x.name},`, `${t.name} from ${t.business} took your job for ${when(x)}. Mobile: ${t.mobile}.`, tags.join(". ") + ".", `See your booking: ${page(x)}`]);
      await outbox(x, t.email, `You got ${x.ref}: ${SERVICES[x.service]} in ${x.suburb}`, [`Hi ${t.name},`, `${when(x)} at ${x.address}, ${x.suburb} ${x.postcode}.`, `Customer: ${x.name}, ${x.mobile}.${x.notes ? " Notes: " + x.notes : ""}`, `You earn ${money(earns(x))}. We pay you 48 hours after you mark it done, unless the customer reports a problem.`, `Mark it done here: ${tpage(t)}`]);
      await outbox(x, ADMIN, `${t.business} took ${x.ref}`, [`${SERVICES[x.service]} in ${x.suburb}, ${when(x)}.`]); return act.me(b);
    },
    async drop(b) {
      const t = await who(b.t), i = id(b.id);
      const [x] = await sql`update bookings set tradie_id=null,accepted_at=null,status='booked',offer_until=case when starts_at>now()+interval '6 hours' then least(work_until(now(),interval '4 hours'),starts_at-interval '2 hours') else now() end where id=${i} and status='taken' and tradie_id=${t.id} and problem is null returning ${BOOKING}`; if (!x) throw new Bad("This job can't be given back now. Email info@jobute.com.au.");
      await sql`insert into offers(booking_id,tradie_id,dropped_at) values(${x.id},${t.id},now()) on conflict(booking_id,tradie_id) do update set dropped_at=now()`; await outbox(x, ADMIN, `${t.business} gave back ${x.ref}`, [`${SERVICES[x.service]} in ${x.suburb}, ${when(x)}. Customer: ${x.name}, ${x.mobile}.`]);
      if (new Date(x.offer_until) > new Date()) { await outbox(x, x.email, `Finding you another tradie for ${x.ref}`, [`Hi ${x.name},`, `${t.business} can't make it. We're asking other tradies now and you'll hear from us by ${clock(x.offer_until)}.`, `See your booking: ${page(x)}`]); if (!(await offer(x))) await tellNone(x); }
      await sweep(); return act.me(b);
    },
    async done(b) { const t = await who(b.t); await finish(sql`id=${id(b.id)} and tradie_id=${t.id}`); return act.me(b); },
    async payouts(b) {
      const t = await who(b.t); if (b.practice) { if (t.stripe_account) throw new Bad("Finish on Stripe's page instead."); await sql`update tradies set payouts='practice',payouts_ready=true where id=${t.id}`; return act.me(b); }
      if (!pay) return { practice: true }; let acct = t.stripe_account;
      if (!acct) {
        try { acct = (await pay.post("accounts", { country: "AU", email: t.email, controller: { losses: { payments: "application" }, fees: { payer: "application" }, stripe_dashboard: { type: "express" } }, capabilities: { transfers: { requested: true } }, business_profile: { product_description: t.services.map((s) => SERVICES[s]).join(", ") }, metadata: { tradie: t.id } }, "account-" + t.id)).id; }
        catch (e) { console.error(e.message); if (e.sure) return { practice: true }; throw new Bad("Stripe didn't answer. Try again in a minute."); } // Test build: Connect isn't switched on yet
        await sql`update tradies set stripe_account=${acct},payouts='stripe',payouts_ready=false where id=${t.id}`;
      }
      return { url: (await pay.post("account_links", { account: acct, type: "account_onboarding", refresh_url: tpage(t) + "&again=1", return_url: tpage(t) })).url };
    },
    async insure(b) { const t = await who(b.t), i = insurance(b), pid = id(b.paper); if (!(await sql`update papers set tradie_id=${t.id} where id=${pid} and tradie_id is null returning id`).length) throw new Bad("Add your certificate again."); await sql`update tradies set insurer=${i.insurer},cover=${i.cover},insured_to=${i.expires} where id=${t.id}`; await note(ADMIN, `New insurance from ${t.business}`, [`Check it in admin: ${SITE}/book-admin.html`]); return act.me(b); },
    async emails(b) { const t = await who(b.t); await sql`update tradies set emails=${b.on === true} where id=${t.id}`; return act.me(b); },
    async tick(b) { await gate(b); await sweep(true); return { ok: true }; },

    // ---- Admin. Every action below needs a signed-in session.
    async login(b) {
      const RESEND = env("RESEND_API_KEY"); await limit(await sql`select count(*)::int n from admin_keys where kind='link' and created_at>now()-interval '1 hour'`, 6);
      const link = crypto.randomUUID(); await sql`insert into admin_keys(hash,kind,expires_at) values(${await hash(link)},'link',now()+interval '15 minutes')`;
      const url = `${SITE}/book-admin.html#l=${link}`, text = `Sign in to JobUte admin: ${url}\n\nThis link works once, for 15 minutes. If you didn't ask for it, ignore this email.`;
      const r = RESEND && await http("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: env("MAIL_FROM") || "JobUte <jobs@jobute.com.au>", to: [ADMIN], subject: "Your JobUte admin sign-in link", text, html: `<p style="font:16px Arial">Sign in to JobUte admin:</p><p><a href="${url}" style="background:#4C8C2B;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font:bold 16px Arial;display:inline-block">Sign in</a></p><p style="font:13px Arial;color:#666">This link works once, for 15 minutes. If you didn't ask for it, ignore this email.</p>` }) }).catch(() => null);
      if (!r?.ok) throw new Bad("The sign-in email didn't send. Try again in a minute."); return { to: ADMIN };
    },
    async enter(b) {
      const [l] = await sql`delete from admin_keys where hash=${await hash(id(b.l))} and kind='link' and expires_at>now() returning 1`; if (!l) throw new Bad("That sign-in link has been used or is too old. Ask for a new one.");
      await sql`delete from admin_keys where expires_at<now()-interval '1 day'`; const s = crypto.randomUUID(); await sql`insert into admin_keys(hash,kind,expires_at) values(${await hash(s)},'session',now()+interval '14 days')`; return { s };
    },
    async leave(b) { await admin(b); await sql`delete from admin_keys where hash=${await hash(b.s)}`; return { ok: true }; },
    async all(b) {
      await admin(b);
      await sweep(true);
      const bookings = await sql`select ${BOOKING}, (select coalesce(array_agg(p.id),'{}') from photos p where p.booking_id=bookings.id) photos, (select business from tradies t where t.id=bookings.tradie_id) tradie, (select count(*)::int from offers o where o.booking_id=bookings.id) sent from bookings order by created_at desc limit 200`;
      const [fees] = await sql`select coalesce(sum(fee) filter(where status='complete'),0)::int earned, coalesce(sum(fee) filter(where status in('booked','unfilled','taken','done','paying')),0)::int booked, coalesce(sum(price) filter(where status in('cancelled','refunded')),0)::int refunded, coalesce(sum(price-fee) filter(where status='complete'),0)::int tradies, count(*) filter(where status='complete')::int jobs from bookings`;
      return { stripe: !!pay, bookings: bookings.map(({ token, stripe_session, stripe_payment, ...x }) => ({ ...x, when: when(x), serviceName: SERVICES[x.service], answerBy: x.offer_until && clock(x.offer_until), payAfter: x.pay_after && clock(x.pay_after), started: new Date(x.starts_at) <= new Date() })), fees, prices: await sql`select service,size,cents,sample from prices`, waitlist: await sql`select email,postcode,created_at from waitlist order by id desc limit 200`, outbox: await sql`select to_email,subject,body,created_at from outbox order by id desc limit 50`,
        tradies: await Promise.all((await sql`select ${TRADIE} from tradies order by created_at desc limit 200`).map(async ({ token, stripe_account, ...t }) => ({ ...t, link: t.sample ? "book-tradie.html#t=" + token : null, checks: await CHECKS(t.id), papers: await sql`select id,created_at from papers where tradie_id=${t.id} order by created_at desc` }))), cover: COVER };
    },
    async paperurl(b) { await admin(b); const [p] = await sql`select id,type from papers where id=${id(b.id)}`; return { url: p && await store.url(p.id + "." + p.type) }; },
    async photos(b) { await admin(b); const rows = await sql`select id from photos where booking_id=${id(b.id)}`; return { urls: await Promise.all(rows.map((r) => store.url(r.id + ".jpg"))) }; },
    async price(b) {
      await admin(b); const cents = b.dollars === "" || b.dollars == null ? null : Math.round(Number(b.dollars) * 100); if (cents !== null && !(cents >= 1000 && cents <= 500000)) throw new Bad("Enter a price from $10 to $5,000, or leave it empty for PRICE TBC.");
      await sql`update prices set cents=${cents},sample=false,updated_at=now() where service=${one(b.service, Object.keys(SERVICES), "a job")} and size=${one(b.size, SIZES, "a size")}`; return act.all(b);
    },
    async samples(b) { await admin(b); if (b.on) { for (const [s, list] of Object.entries(SAMPLE)) for (const [i, c] of list.entries()) await sql`update prices set cents=${c},sample=true,updated_at=now() where service=${s} and size=${SIZES[i]} and cents is null`; } else await sql`update prices set cents=null,sample=false,updated_at=now() where sample`; return act.all(b); },
    async refund(b) { await admin(b); const [x] = await sql`select ${BOOKING} from bookings where id=${id(b.id)}`; if (!x) throw new Bad("That booking isn't there."); await refund(x, "refunded", "Refunded by JobUte"); return act.all(b); },
    async fixed(b) { await admin(b); await sql`update bookings set problem_fixed_at=now(),problem_note=${txt(b.note, 500, "note on what you did")} where id=${id(b.id)} and problem is not null`; return act.all(b); }, // the next sweep pays the tradie if 48 hours have passed
    async finished(b) { await admin(b); await finish(sql`id=${id(b.id)}`); return act.all(b); },
    // Test build only: jump the clock for one booking.
    async skip(b) {
      await admin(b); const i = id(b.id), to = one(b.to, ["answer", "day", "pay", "choose"], "a step");
      if (to === "answer") await sql`update bookings set offer_until=now() where id=${i} and status='booked'`; if (to === "day") await sql`update bookings set starts_at=now()-interval '1 minute' where id=${i} and status='taken'`; if (to === "pay") await sql`update bookings set pay_after=now() where id=${i} and status='done'`; if (to === "choose") await sql`update bookings set unfilled_at=now()-interval '49 hours' where id=${i} and status='unfilled'`;
      return act.all(b);
    },
    // Test build only: made-up tradies, ready to take jobs, so the whole flow can be tried. Clearly named TEST.
    async pretend(b) {
      await admin(b); if (!b.on) { if ((await sql`select 1 from bookings b join tradies t on t.id=b.tradie_id where t.sample and b.status in('taken','done','paying') limit 1`).length) throw new Bad("A pretend tradie still has a job. Finish or refund it first."); await sql`update bookings set tradie_id=null where tradie_id in(select id from tradies where sample)`; await sql`delete from tradies where sample`; return act.all(b); }
      const areas = (await sql`select postcode from areas where active`).map((a) => a.postcode);
      for (const [n, who] of [["a", "TEST Tradie A"], ["b", "TEST Tradie B"]]) {
        const [t] = await sql`insert into tradies(business,name,mobile,email,services,areas,approved,confirmed_at,sample,abn,insurer,cover,insured_to,payouts,payouts_ready) values(${who},${who},'0400000000',${`tradie-${n}@example.com`},${Object.keys(SERVICES)},${areas},true,now(),true,'51824753556','TEST Insurer',20000000,today()+300,'practice',true) on conflict(lower(email)) do nothing returning id`; if (!t) continue;
        await sql`insert into checks(tradie_id,kind,ref,cover,checked_on,expires_on) values(${t.id},'abn','51824753556',null,today(),null),(${t.id},'id','Made up for testing',null,today(),null),(${t.id},'insurance','TEST Insurer',20000000,today(),today()+300)`;
      }
      return act.all(b);
    },
    async check(b) {
      await admin(b); const t = id(b.id), kind = one(b.kind, KINDS, "a check");
      if (b.off) await sql`delete from checks where tradie_id=${t} and kind=${kind}`;
      else {
        let ref = txt(b.ref, 60) || null, cover = null; const exp = b.expires ? day(b.expires, "an expiry date") : null, [{ today }] = await sql`select (now() at time zone 'Australia/Sydney')::date::text today`;
        if (kind === "abn") ref = abnFrom(ref); if (kind === "insurance") { cover = Math.round(Number(String(b.cover ?? "").replace(/[$,\s]/g, ""))); if (!(cover >= COVER && cover <= 100000000)) throw new Bad("They need at least $5 million public liability cover."); } if (kind === "id" && !ref) throw new Bad("Add what you checked."); if ((kind === "insurance" || kind === "licence") && !exp) throw new Bad("Add the expiry date."); if (exp && exp < today) throw new Bad("That has already expired.");
        await sql`insert into checks(tradie_id,kind,ref,cover,checked_on,expires_on) values(${t},${kind},${ref},${cover},${today},${exp}) on conflict(tradie_id,kind) do update set ref=excluded.ref,cover=excluded.cover,checked_on=excluded.checked_on,expires_on=excluded.expires_on`;
      }
      return act.all(b);
    },
    async approve(b) {
      await admin(b); const t = id(b.id);
      if (b.on) { const ok = await sql`select kind from checks where tradie_id=${t} and kind in('abn','id','insurance') and (expires_on is null or expires_on>=(now() at time zone 'Australia/Sydney')::date)`; if (ok.length < 3) throw new Bad("Check their ABN, ID and insurance first."); }
      const [x] = await sql`update tradies set approved=${b.on === true} where id=${t} and approved<>${b.on === true} returning ${TRADIE}`;
      if (x?.approved) await note(x.email, "You're approved for Book now", [`Hi ${x.name},`, `We've checked your details. You'll get an email when a job comes up.${x.payouts_ready ? "" : " First, set up how you get paid."}`, `Your page: ${tpage(x)}`]); return act.all(b);
    },
  };
  return async (req) => {
    const o = req.headers.get("origin") || "", h = { "Access-Control-Allow-Origin": o === SITE ? o : SITE, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json", "Cache-Control": "no-store" }, send = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: h });
    if (req.method === "OPTIONS") return new Response(null, { headers: h }); if (req.method !== "POST") return send({ error: "Not found" }, 404);
    try {
      const raw = await req.text(); if (raw.length > 4200000) throw new Bad("That photo is too big."); let b; try { b = JSON.parse(raw); } catch { throw new Bad("Something was missing. Try again."); }
      if (!b || !Object.hasOwn(act, b.action) || (!["photo", "paper"].includes(b.action) && raw.length > 20000)) throw new Bad("Something was missing. Try again.");
      const ip = (await hash((env("SUPABASE_SERVICE_ROLE_KEY") || "local") + (req.headers.get("x-forwarded-for") || "").split(",")[0])).slice(0, 32);
      return send(await act[b.action](b, ip));
    } catch (e) { if (e instanceof Bad) return send({ error: e.message }, e.status); console.error(e?.message); return send({ error: "Something went wrong. Please try again." }, 500); }
  };
}
