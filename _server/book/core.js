// Book now: fixed-price bookings. No secrets here: they come from the function's environment.
// TEST BUILD: customer and tradie emails go to the outbox table, and only a Stripe test key is ever used.
import { stripe } from "../jobs/stripe.js";
export const SERVICES = { mowing: "Lawn mowing", gutters: "Gutter cleaning", rubbish: "Rubbish removal" };
const SIZES = ["small", "medium", "large"], SLOTS = { "08": "8am to 11am", "11": "11am to 2pm", "14": "2pm to 5pm" };
const KINDS = ["abn", "id", "insurance", "licence"], SAMPLE = { mowing: [6000, 9000, 13000], gutters: [15000, 19000, 24000], rubbish: [12000, 28000, 48000] };
const EVERY = { week: "every week", fortnight: "every fortnight", month: "every month" };
const TERMS = "2027-01-02", UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, DAY = /^\d{4}-\d{2}-\d{2}$/;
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
// 10% of the price, never more than $650, plus GST on that: 11%, never more than $715. Bookings store the fee with its GST.
export const feeOf = (cents) => Math.round(Math.min(Math.round(cents / 10), 65000) * 1.1);
export const gstOf = (fee) => Math.round(fee / 11);
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const when = (b) => `${new Date(b.day + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}, ${SLOTS[b.slot]}`;

// `live` is the real thing: live Stripe key only, emails are sent, and no practice payments or testing tools.
export function makeBook({ sql, env, http = fetch, store, live = false }) {
  const SITE = env("BOOK_SITE") || "https://jobute.com.au", ADMIN = env("NOTIFY_EMAIL") || "info@jobute.com.au";
  const key = (live ? env("BOOK_STRIPE_KEY") : env("BOOK_STRIPE_TEST_KEY") || env("STRIPE_TEST_KEY")) || "", pay = (live ? /^[sr]k_live_/ : /^[sr]k_test_/).test(key) ? stripe(key, http) : null;
  const outbox = (b, to, subject, lines) => sql`insert into outbox(booking_id,to_email,subject,body) values(${b.id},${to},${subject},${lines.join("\n\n")})`;
  const isOpen = async () => !!pay && (await sql`select 1 from settings where is_open and exists(select 1 from prices where cents is not null and not sample)`).length > 0;
  const testOnly = () => { if (live) throw new Bad("That's only in the test copy."); };
  async function opened(b) { if (live && !(await isOpen())) throw new Bad("Book now isn't open yet. Join the waitlist and we'll tell you."); }
  // Send waiting emails. Each row is claimed first, and Resend ignores a repeat with the same key, so nobody gets one twice.
  async function send(most) {
    const RESEND = live && env("RESEND_API_KEY"); if (!RESEND) return; const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    for (const m of await sql`update outbox set tried_at=now(),tries=tries+1 where id in(select id from outbox where sent_at is null and tries<6 and (tried_at is null or tried_at<now()-interval '4 minutes') order by id limit ${most} for update skip locked) returning id,to_email,subject,body`) {
      const html = `<div style="font:16px/1.5 Arial,sans-serif;color:#333;max-width:560px">${m.body.split("\n\n").map((l) => `<p>${esc(l).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#3d7022">${u}</a>`)}</p>`).join("")}<p style="font-size:13px;color:#666">JobUte, Sydney NSW. One of the businesses run by StillForm Projects, ABN 90 819 033 079.</p></div>`;
      const r = await http("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json", "Idempotency-Key": "book-" + m.id }, body: JSON.stringify({ from: env("MAIL_FROM") || "JobUte <jobs@jobute.com.au>", reply_to: env("REPLY_TO") || "info@jobute.com.au", to: [m.to_email], subject: m.subject.replace(/[\r\n]+/g, " "), html, text: m.body }) }).catch(() => null);
      if (r?.ok) await sql`update outbox set sent_at=now() where id=${m.id}`; else console.error("email " + m.id + " " + (r?.status || "no answer"));
    }
  }
  async function gate(b) { // while closed: the test code, or someone who already has a booking or tradie link
    if (live) return; const [s] = await sql`select is_open,code from settings`; if (s.is_open || b.k === s.code) return;
    if (UUID.test(b.b) && (await sql`select 1 from bookings where token=${b.b}`).length) return; if (UUID.test(b.t) && (await sql`select 1 from tradies where token=${b.t}`).length) return; if (UUID.test(b.r) && (await sql`select 1 from plans where token=${b.r}`).length) return; throw new Bad("Book now isn't open yet.", 403);
  }
  const limit = async (rows, n) => { if (rows[0].n >= n) throw new Bad("That's a lot of tries. Wait an hour and try again.", 429); };
  const BOOKING = sql`id,ref,token,service,size,postcode,suburb,address,notes,day::text as day,slot,starts_at,price,fee,name,mobile,email,status,pay_kind,stripe_session,stripe_payment,paid_at,refunded_at,refund_reason,problem,problem_at,problem_fixed_at,problem_note,created_at,tradie_id,offer_until,unfilled_at,accepted_at,done_at,pay_after,paid_out_at,payout_kind,transfer_id,reversed_at,pay_error,pay_tries,was,plan_id,photos_from,first_tradie,first_until,charging`;
  const find = async (t) => { const [b] = await sql`select ${BOOKING} from bookings where token=${id(t)}`; if (!b) throw new Bad("That link isn't valid."); return b; };
  const TRADIE = sql`id,token,business,name,mobile,email,services,areas,approved,confirmed_at,emails,sample,abn,insurer,cover,insured_to::text as insured_to,licence,stripe_account,payouts,payouts_ready,created_at`;
  const byId = async (i) => (i ? (await sql`select ${TRADIE} from tradies where id=${i}`)[0] : null);
  const who = async (t) => { const [x] = await sql`select ${TRADIE} from tradies where token=${id(t)}`; if (!x) throw new Bad("That link isn't valid."); return x; };
  const CHECKS = (t) => sql`select kind,ref,cover,checked_on::text as checked_on,expires_on::text as expires_on,(expires_on is null or expires_on>=today()) as current from checks where tradie_id=${t}`;
  const badges = async (t) => (await CHECKS(t)).filter((c) => c.current && (c.kind !== "insurance" || c.cover >= COVER)).map((c) => ({ kind: c.kind, on: c.checked_on }));
  const held = (b) => !!b.problem && !b.problem_fixed_at, earns = (b) => b.price - b.fee, job = (b) => SERVICES[b.service].toLowerCase(), page = (b) => `${SITE}/book.html#b=${b.token}`, tpage = (t) => `${SITE}/book-tradie.html#t=${t.token}`;
  const newRef = () => "JU-" + [...crypto.getRandomValues(new Uint8Array(6))].map((x) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 32]).join("");
  const canCancel = (b) => b.status === "unfilled" || (["booked", "taken"].includes(b.status) && new Date(b.starts_at) - Date.now() > 864e5);
  const canReport = (b) => ["booked", "taken", "done", "paying", "complete"].includes(b.status) && !held(b);
  const long = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const PLAN = sql`id,token,every,status,size,postcode,suburb,address,notes,slot,name,mobile,email,terms,price,next_day::text as next_day,dom,pay_kind,stripe_customer,reminded_day::text as reminded_day,reminded_at,fails,stopped_why,created_at`;
  const plan = async (i) => (i ? (await sql`select ${PLAN} from plans where id=${i}`)[0] : null), ppage = (p) => `${SITE}/book.html#r=${p.token}`, move = sql`next_day=next_visit(next_day,every,dom)`;
  const pics = async (b, kind) => Promise.all((await sql`select id from photos where kind=${kind} and booking_id=${(kind === "before" && b.photos_from) || b.id} order by created_at`).map((p) => store.url(p.id + ".jpg")));
  const stars = async (t) => (await sql`select round(avg(stars),1)::float as avg, count(*)::int as n from reviews where tradie_id=${t} and hidden_why is null`)[0];
  const says = (t) => sql`select stars,words,name,suburb,to_char(created_at at time zone 'Australia/Sydney','YYYY-MM-DD') as on from reviews where tradie_id=${t} and hidden_why is null and words is not null order by created_at desc limit 3`;
  const finished = (b) => ["done", "paying", "complete"].includes(b.status);
  async function view(b) {
    const P = await plan(b.plan_id), [rv] = await sql`select stars,words from reviews where booking_id=${b.id}`;
    const t = ["taken", "done", "paying", "complete"].includes(b.status) ? await byId(b.tradie_id) : null;
    return { ref: b.ref, service: b.service, serviceName: SERVICES[b.service], size: b.size, suburb: b.suburb, postcode: b.postcode, address: b.address, notes: b.notes, when: when(b), price: b.price, status: b.status === "paying" ? "done" : b.status, email: b.email, practice: b.pay_kind === "practice", canCancel: canCancel(b), canReport: canReport(b), problem: b.problem, problemFixed: !!b.problem_fixed_at, answerBy: b.offer_until && clock(b.offer_until), reportBy: b.pay_after && clock(b.pay_after), tradie: t && { business: t.business, name: t.name, mobile: t.mobile, badges: await badges(t.id), stars: await stars(t.id), says: await says(t.id) },
      plan: P && P.status !== "pending" ? { r: P.token, every: EVERY[P.every], active: P.status === "active", next: long(P.next_day) } : null, after: finished(b) ? await pics(b, "after") : [], review: rv || null, canRate: finished(b) && !!b.tradie_id && !rv, canAgain: b.status !== "unpaid" && b.status !== "refunding" };
  }
  async function slotAt(date, slot) { const [t] = await sql`select ((${date}::date+(${slot}||':00')::time) at time zone 'Australia/Sydney') as at, ((${date}::date+(${slot}||':00')::time) at time zone 'Australia/Sydney') between now()+interval '24 hours' and now()+interval '31 days' as ok`; if (!t.ok) throw new Bad("That time is no longer free. Choose another."); return t.at; }

  // Email every approved tradie who does this job in this postcode.
  async function offer(b, skip = null) {
    if (b.first_tradie && !(await sql`select 1 where can_take(${b.first_tradie},${b.id})`).length) { await sql`update bookings set first_tradie=null,first_until=null where id=${b.id}`; b.first_tradie = null; }
    const list = await sql`select ${TRADIE} from tradies where can_take(id,${b.id}) and id is distinct from ${skip}`;
    for (const t of list) {
      await sql`insert into offers(booking_id,tradie_id) values(${b.id},${t.id}) on conflict(booking_id,tradie_id) do update set sent_at=now()`;
      if (t.emails) await outbox(b, t.email, `${SERVICES[b.service]} in ${b.suburb}: you earn ${money(earns(b))}`, [`Hi ${t.name},`, `${SERVICES[b.service]}, ${b.size}, in ${b.suburb} ${b.postcode}. ${when(b)}.`, `Price ${money(b.price)}. JobUte's fee ${money(b.fee)} (10% plus GST). You earn ${money(earns(b))}.`, b.first_tradie === t.id ? `You've worked for this customer before, so you get first go until ${clock(b.first_until)}. After that it's first to accept.` : `First to accept gets it. Open until ${clock(b.offer_until)}.`, `See the photos and accept: ${tpage(t)}`, `Stop these emails: ${tpage(t)}&stop=1`]);
    }
    return list.length;
  }
  const tellNone = (b) => outbox(b, ADMIN, `No tradie for ${b.ref} yet`, [`No approved tradie covers ${job(b)} in ${b.suburb} right now. The customer will be asked to pick a new time or take a refund at ${clock(b.offer_until)}.`]);

  async function paid(b, kind, payment) {
    const [x] = await sql`update bookings set status='booked',paid_at=now(),pay_kind=${kind},stripe_payment=${payment},charging=false,offer_until=least(work_until(now(),interval '4 hours'),starts_at-interval '2 hours'),first_until=case when first_tradie is not null then least(work_until(now(),interval '2 hours'),starts_at-interval '2 hours') end where id=${b.id} and status='unpaid' returning ${BOOKING}`; if (!x) return find(b.token);
    const [P] = x.plan_id ? await sql`update plans set status=case when status='pending' then 'active' else status end,next_day=case when status='pending' then next_visit(next_day,every,dom) else next_day end,pay_kind=${kind},fails=0 where id=${x.plan_id} returning ${PLAN}` : [];
    await outbox(x, x.email, `Booking ${x.ref} confirmed`, [`Hi ${x.name},`, `Your ${SERVICES[x.service].toLowerCase()} is booked for ${when(x)} at ${x.address}, ${x.suburb}. You paid ${money(x.price)}.`, "We're now finding your tradie. If nobody takes it by " + clock(x.offer_until) + ", you can pick a new time or get a full refund.", ...(P ? [`Your mowing repeats ${EVERY[P.every]}. Next visit: ${long(P.next_day)}. Skip or stop any time: ${ppage(P)}`] : []), `See or cancel your booking: ${page(x)}`]);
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
    const P = await plan(y.plan_id); await outbox(y, y.email, `Booking ${y.ref} ${to === "cancelled" ? "cancelled" : "refunded"}`, [`Hi ${y.name},`, `Your ${job(y)} booking for ${when(y)} is ${to === "cancelled" ? "cancelled" : "off"}. We've refunded the full ${money(y.price)}. Banks usually take 5 to 10 business days to show it.`, ...(P?.status === "active" ? [`This was one visit. Your repeat mowing is still on, and the next one is ${long(P.next_day)}. Skip or stop: ${ppage(P)}`] : [])]);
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
    await outbox(y, t.email, `${money(earns(y))} is on its way for ${y.ref}`, [`Hi ${t.name},`, `${money(y.price)} less JobUte's fee of ${money(y.fee)} (10% plus GST) is ${money(earns(y))}. Stripe sends it to your bank.`,
      `Tax invoice ${y.ref}, ${new Date(y.paid_out_at).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "long", year: "numeric" })}. From StillForm Projects (JobUte), ABN 90 819 033 079. To ${t.business}. JobUte fee for ${SERVICES[y.service].toLowerCase()} in ${y.suburb}: ${money(y.fee)}, including ${money(gstOf(y.fee))} GST.`]);
  }
  // ---- Repeat mowing. 5 days before a visit we email. 3 days before, and at least a day after that email, we charge the saved card and find a tradie.
  async function visits() {
    for (const p of await sql`select ${PLAN} from plans where status='active' and next_day-5<=today() and reminded_day is distinct from next_day limit 50`) {
      const [c] = await sql`select cents from prices where service='mowing' and size=${p.size}`;
      if (!c?.cents) { if ((await sql`update plans set ${move} where id=${p.id} and next_day=${p.next_day} returning id`).length) { await note(p.email, `No mowing on ${long(p.next_day)}`, [`Hi ${p.name},`, "We can't book this visit right now, so we've skipped it. You haven't been charged.", `Your repeat mowing: ${ppage(p)}`]); await note(ADMIN, "Repeat mowing skipped: no price", [`There's no price for ${p.size} lawn mowing, so ${p.name}'s visit on ${long(p.next_day)} was skipped.`]); } continue; }
      const [x] = await sql`update plans set reminded_day=next_day,reminded_at=now(),price=${c.cents} where id=${p.id} and next_day=${p.next_day} and reminded_day is distinct from next_day and status='active' returning ${PLAN},greatest(next_day-3,today()+1)::text as pay_day`; if (!x) continue;
      await note(x.email, `Mowing on ${long(x.next_day)}: ${money(x.price)}`, [`Hi ${x.name},`, `Your next mow is ${long(x.next_day)}, ${SLOTS[x.slot]}, at ${x.address}, ${x.suburb}.`, `We'll charge your card ${money(x.price)} on ${long(x.pay_day)}.${x.price !== p.price ? ` The price has changed from ${money(p.price)}.` : ""}`, `Don't need it? Skip this visit or stop for good: ${ppage(x)}`]);
    }
    for (const p of await sql`select ${PLAN} from plans where status='active' and reminded_day=next_day and next_day-3<=today() and reminded_at<now()-interval '24 hours' limit 50`) {
      const out = await sql.begin(async (q) => {
        const [x] = await q`update plans set ${move} where id=${p.id} and status='active' and next_day=${p.next_day} returning id`; if (!x) return;
        const [t] = await q`select (${p.next_day}::date+(${p.slot}||':00')::time) at time zone 'Australia/Sydney' as at, (${p.next_day}::date+(${p.slot}||':00')::time) at time zone 'Australia/Sydney'>now()+interval '24 hours' as ok`; if (!t.ok) return "late";
        const [f] = await q`select coalesce(photos_from,id) as id from bookings where plan_id=${p.id} order by created_at limit 1`, [u] = await q`select tradie_id from bookings where plan_id=${p.id} and status in('taken','done','paying','complete') order by starts_at desc limit 1`;
        await q`insert into bookings(ref,service,size,postcode,suburb,address,notes,day,slot,starts_at,price,fee,name,mobile,email,terms,plan_id,photos_from,first_tradie,charging) values(${newRef()},'mowing',${p.size},${p.postcode},${p.suburb},${p.address},${p.notes},${p.next_day},${p.slot},${t.at},${p.price},${feeOf(p.price)},${p.name},${p.mobile},${p.email},${p.terms},${p.id},${f.id},${u?.tradie_id || null},true) on conflict(plan_id,day) where plan_id is not null do nothing`;
      });
      if (out === "late") await note(p.email, `No mowing on ${long(p.next_day)}`, [`Hi ${p.name},`, "It got too late to book this visit, so we've skipped it. You haven't been charged. Sorry about that.", `Your repeat mowing: ${ppage(p)}`]);
    }
    for (const x of await sql`select ${BOOKING} from bookings where charging and status='unpaid' limit 20`) await charge(x);
  }
  async function charge(x) {
    const P = await plan(x.plan_id); if (P.pay_kind === "practice") return paid(x, "practice", null); if (!pay) return;
    let pi;
    try {
      // If an earlier try got no clear answer, find out what happened before asking again.
      pi = (await pay.get("payment_intents", { customer: P.stripe_customer, limit: 50 })).data.find((i) => i.metadata?.booking === x.id);
      if (!pi) {
        const [l] = await sql`select stripe_payment from bookings where plan_id=${P.id} and stripe_payment is not null order by paid_at desc limit 1`, card = (await pay.get("payment_intents/" + l.stripe_payment)).payment_method; // the card they used last
        pi = await pay.post("payment_intents", { amount: x.price, currency: "aud", customer: P.stripe_customer, payment_method: card, allowed_payment_method_types: ["card"], off_session: true, confirm: true, description: `Lawn mowing, ${when(x)}`, transfer_group: x.ref, metadata: { booking: x.id } }, "visit-" + x.id);
      }
      if (pi.status === "succeeded") return paid(x, "stripe", pi.id); if (pi.status === "processing") return;
    } catch (e) { console.error(e.message); if (!e.sure) return; }
    if (!(await sql`update bookings set charging=false where id=${x.id} and charging and status='unpaid' returning id`).length) return;
    const [f] = await sql`update plans set fails=fails+1,status=case when fails>=1 then 'stopped' else status end,stopped_why=case when fails>=1 then 'The card failed twice in a row' else stopped_why end where id=${P.id} returning ${PLAN}`;
    await outbox(x, x.email, `Your card didn't work for mowing on ${long(x.day)}`, [`Hi ${x.name},`, `We couldn't charge ${money(x.price)}. Nothing was paid, so this visit isn't booked yet.`, `Pay with any card to keep it: ${SITE}/book.html#p=${x.token}`, f.status === "stopped" ? "That's twice in a row, so we've stopped your repeat mowing. You can book again any time." : "If you don't pay, we'll just skip this visit and try your card again for the next one.", `Your repeat mowing: ${ppage(P)}`]);
    if (f.status === "stopped") await note(ADMIN, `Repeat mowing stopped: ${P.name}`, [`Their card failed twice in a row. ${P.mobile}, ${P.email}.`]);
  }
  // Things that happen because time passed. Safe to run as often as we like.
  async function sweep(ask) {
    if (ask) for (const x of await sql`select ${BOOKING} from bookings where status='unpaid' and stripe_session is not null and created_at>now()-interval '2 days' limit 20`) await settle(x).catch((e) => console.error(e.message));
    await visits();
    for (const x of await sql`update bookings b set first_tradie=null,first_until=null from (select id,first_tradie as usual from bookings) o where o.id=b.id and b.status='booked' and b.first_tradie is not null and b.first_until<=now() and b.offer_until>now() returning b.id,o.usual`) await offer((await sql`select ${BOOKING} from bookings where id=${x.id}`)[0], x.usual); // usual tradie didn't take it: ask everyone else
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
  const myPlan = async (b) => { const [p] = await sql`select ${PLAN} from plans where token=${id(b.r)}`; if (!p || p.status === "pending") throw new Bad("That link isn't valid."); return p; };
  async function planView(p) {
    const [d] = await sql`select next_visit(${p.next_day}::date,${p.every},${p.dom})::text as after, greatest(${p.next_day}::date-3,today())::text as pay`, list = await sql`select ${BOOKING} from bookings where plan_id=${p.id} and (status<>'unpaid' or starts_at>now()) order by starts_at desc limit 12`;
    return { every: EVERY[p.every], active: p.status === "active", why: p.stopped_why, size: p.size, address: `${p.address}, ${p.suburb} ${p.postcode}`, slot: SLOTS[p.slot], price: p.price, day: p.next_day, next: long(p.next_day), after: long(d.after), payDay: long(d.pay), visits: list.map((x) => ({ b: x.token, when: when(x), status: x.status === "paying" ? "done" : x.status, price: x.price })) };
  }
  async function stopPlan(p, why) {
    if (!(await sql`update plans set status='stopped',stopped_why=${why} where id=${p.id} and status='active' returning id`).length) return;
    const [x] = await sql`select ${BOOKING} from bookings where plan_id=${p.id} and status in('booked','unfilled','taken') and starts_at>now() order by starts_at limit 1`;
    await note(p.email, "Your repeat mowing has stopped", [`Hi ${p.name},`, "We won't charge your card for any more visits.", x ? `You've already paid for ${when(x)}, so that visit is still on. To cancel it: ${page(x)}` : "There's nothing else to do."]);
  }
  async function finish(which) {
    const [x] = await sql`update bookings set status='done',done_at=now(),pay_after=now()+interval '48 hours' where ${which} and status='taken' and starts_at<=now() returning ${BOOKING}`; if (!x) throw new Bad("You can mark a job done once its time has started.");
    await outbox(x, x.email, `Your ${job(x)} is done. All good?`, [`Hi ${x.name},`, `Your tradie says ${x.ref} is finished. If anything's wrong, tell us by ${clock(x.pay_after)} and we'll hold their payment while we sort it out.`, `See the photos, rate the job or report a problem: ${page(x)}`, "If all's well, you don't need to do anything."]); return x;
  }

  const act = {
    async start(b) { await gate(b); const prices = await sql`select service,size,cents,sample from prices`; return { test: !live, open: !live || (await isOpen()), prices, slots: SLOTS, today: (await sql`select (now() at time zone 'Australia/Sydney')::date::text d`)[0].d }; },
    async area(b) { await gate(b); const pc = String(b.postcode ?? "").trim(); if (!/^\d{4}$/.test(pc)) throw new Bad("Enter your 4 digit postcode."); const [a] = await sql`select suburbs from areas where postcode=${pc} and active`; return { postcode: pc, suburbs: a ? a.suburbs : null }; },
    async wait(b, ip) { await gate(b); const pc = String(b.postcode ?? "").trim(); if (!/^\d{4}$/.test(pc)) throw new Bad("Enter your 4 digit postcode."); await sql`insert into waitlist(email,postcode) values(${mail(b.email)},${pc}) on conflict do nothing`; return { ok: true }; },
    async days(b) {
      await gate(b); // Every arrival time from 24 hours away to 30 days away, in Sydney time.
      const rows = await sql`select d::date::text as day, s as slot from generate_series((now() at time zone 'Australia/Sydney')::date, (now() at time zone 'Australia/Sydney')::date+30, interval '1 day') d, unnest(${Object.keys(SLOTS)}::text[]) s where (d::date+(s||':00')::time) at time zone 'Australia/Sydney' >= now()+interval '24 hours' order by 1,2`;
      const out = {}; for (const r of rows) (out[r.day] ||= []).push(r.slot); return { days: out };
    },
    async photo(b, ip) {
      await gate(b); if (UUID.test(b.t)) await who(b.t); else await opened(b); await limit(await sql`select count(*)::int n from photos where ip_hash=${ip} and created_at>now()-interval '1 hour'`, 40);
      let bytes; try { bytes = Uint8Array.from(atob(String(b.data || "")), (c) => c.charCodeAt(0)); } catch { throw new Bad("That photo didn't work. Try another."); }
      if (bytes.length > 900000 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Bad("That photo didn't work. Try another.");
      const pid = crypto.randomUUID(); await store.put(pid + ".jpg", bytes, "image/jpeg"); await sql`insert into photos(id,ip_hash,kind) values(${pid},${ip},${UUID.test(b.t) ? "after" : "before"})`; return { id: pid };
    },
    async book(b, ip) {
      await gate(b); await opened(b); if (b.website) throw new Bad("Something was missing. Try again.");
      const service = one(b.service, Object.keys(SERVICES), "a job"), size = one(b.size, SIZES, "a size"), slot = one(b.slot, Object.keys(SLOTS), "a time"), date = day(b.day, "a day");
      if (b.safe !== true) throw new Bad("Answer the questions about the job first.");
      const [a] = await sql`select suburbs from areas where postcode=${String(b.postcode)} and active`; if (!a) throw new Bad("Book now isn't in your area yet."); one(b.suburb, a.suburbs, "your suburb");
      const [p] = await sql`select cents from prices where service=${service} and size=${size}`; if (!p?.cents) throw new Bad("This job doesn't have a price yet.");
      if (b.price !== p.cents) throw new Bad(`The price is now ${money(p.cents)}. Go back to the size step to see it.`);
      const ids = [...new Set(Array.isArray(b.photos) ? b.photos : [])].map(id); const old = b.again ? await find(b.again) : null, same = old && old.service === service && old.status !== "unpaid" ? old : null; if ((ids.length < 1 && !same) || ids.length > 4) throw new Bad("Add 1 to 4 photos.");
      const every = b.every ? one(b.every, Object.keys(EVERY), "how often") : null; if (every && service !== "mowing") throw new Bad("Only mowing can repeat.");
      const c = { address: txt(b.address, 120, "street address"), notes: txt(b.notes, 500) || null, name: txt(b.name, 80, "name"), mobile: mob(b.mobile), email: mail(b.email) };
      if (b.terms !== true) throw new Bad("Tick the box to agree.");
      const at = await slotAt(date, slot);
      await limit(await sql`select count(*)::int n from bookings where (ip_hash=${ip} or lower(email)=lower(${c.email})) and created_at>now()-interval '1 hour'`, 10);
      const r = await sql.begin(async (q) => {
        const [P] = every ? await q`insert into plans(every,size,postcode,suburb,address,notes,slot,name,mobile,email,terms,price,next_day,dom) values(${every},${size},${b.postcode},${b.suburb},${c.address},${c.notes},${slot},${c.name},${c.mobile},${c.email},${TERMS},${p.cents},${date},${+date.slice(8)}) returning id` : [];
        const [r] = await q`insert into bookings(ref,service,size,postcode,suburb,address,notes,day,slot,starts_at,price,fee,name,mobile,email,terms,ip_hash,plan_id,photos_from,first_tradie) values(${newRef()},${service},${size},${b.postcode},${b.suburb},${c.address},${c.notes},${date},${slot},${at},${p.cents},${feeOf(p.cents)},${c.name},${c.mobile},${c.email},${TERMS},${ip},${P?.id || null},${ids.length ? null : same.photos_from || same.id},${same && finished(same) ? same.tradie_id : null}) returning id,token`;
        const got = await q`update photos set booking_id=${r.id} where id=any(${ids}) and booking_id is null and kind='before' returning id`; if (got.length !== ids.length) throw new Bad("Add your photos again.");
        return r;
      });
      return act.pay({ b: r.token });
    },
    async pay(b) {
      let x = await settle(await find(b.b)); if (x.status !== "unpaid") return { b: x.token, done: true };
      const [late] = await sql`select 1 from bookings where id=${x.id} and starts_at<now()+interval '20 hours'`; if (late) throw new Bad("That time is too close now. Please book again.");
      if (x.charging) throw new Bad("We're charging your saved card now. Check again in a few minutes."); const P = await plan(x.plan_id); if (live && !pay) throw new Bad("We can't take payments right now. Try again later."); if (!pay || P?.pay_kind === "practice") return { b: x.token, practice: true, price: x.price };
      if (P && !P.stripe_customer) { P.stripe_customer = (await pay.post("customers", { email: P.email, name: P.name, metadata: { plan: P.id } }, "customer-" + P.id)).id; await sql`update plans set stripe_customer=${P.stripe_customer} where id=${P.id}`; }
      if (x.stripe_session) { const s = await pay.get("checkout/sessions/" + x.stripe_session); if (s.status === "open") return { b: x.token, url: s.url }; }
      const s = await pay.post("checkout/sessions", { mode: "payment", ...(P ? { customer: P.stripe_customer, custom_text: { submit: { message: `Your card is saved. For each later visit, JobUte charges it 3 days before. We email you first, and you can skip or stop any time.` } } } : { customer_email: x.email }), allowed_payment_method_types: ["card"], line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: x.price, product_data: { name: `${SERVICES[x.service]}, ${x.size}`, description: `${when(x)}, ${x.suburb}` } } }], payment_intent_data: { ...(P ? { setup_future_usage: "off_session" } : {}), transfer_group: x.ref, metadata: { booking: x.id } }, success_url: `${SITE}/book.html#b=${x.token}`, cancel_url: `${SITE}/book.html#p=${x.token}` }, `book-${x.id}-${x.stripe_session || "first"}`);
      await sql`update bookings set stripe_session=${s.id} where id=${x.id}`; return { b: x.token, url: s.url };
    },
    async practice(b) { testOnly(); const x = await find(b.b); if (pay && (await plan(x.plan_id))?.pay_kind !== "practice") throw new Bad("Pay on Stripe's page instead."); if (b.declined) throw new Bad("Your card was declined. Nothing was paid. Try another card."); return view(await paid(x, "practice", null)); },
    async booking(b) { await sweep(); return view(await settle(await find(b.b))); },
    async cancel(b) { const x = await find(b.b); if (!canCancel(x)) throw new Bad("This booking can't be cancelled here. Email info@jobute.com.au."); return view(await refund(x, "cancelled", x.status === "unfilled" ? "Nobody took it, customer chose a refund" : "Customer cancelled", ["booked", "unfilled", "taken"])); },
    async newtime(b) {
      const x = await find(b.b), date = day(b.day, "a day"), slot = one(b.slot, Object.keys(SLOTS), "a time"), at = await slotAt(date, slot);
      const [y] = await sql`update bookings set status='booked',day=${date},slot=${slot},starts_at=${at},unfilled_at=null,offer_until=least(work_until(now(),interval '4 hours'),${at}::timestamptz-interval '2 hours') where id=${x.id} and status='unfilled' returning ${BOOKING}`; if (!y) throw new Bad("This booking can't be moved now. Reload the page.");
      await outbox(y, y.email, `New time for ${y.ref}`, [`Hi ${y.name},`, `We're looking for a tradie for ${when(y)}. You'll hear from us by ${clock(y.offer_until)}.`, `See your booking: ${page(y)}`]); if (!(await offer(y))) await tellNone(y); return view(y);
    },
    async again(b) { const x = await find(b.b); if (x.status === "unpaid") throw new Bad("Finish paying for this booking first."); return { service: x.service, size: x.size, postcode: x.postcode, suburb: x.suburb, address: x.address, notes: x.notes, name: x.name, mobile: x.mobile, email: x.email, photos: await pics(x, "before") }; },
    async rate(b) {
      const x = await find(b.b), n = Number(b.stars), words = txt(b.words, 600) || null; if (!finished(x) || !x.tradie_id) throw new Bad("You can rate a job once it's finished."); if (!Number.isInteger(n) || n < 1 || n > 5) throw new Bad("Choose 1 to 5 stars.");
      const [r] = await sql`insert into reviews(booking_id,tradie_id,stars,words,name,suburb) values(${x.id},${x.tradie_id},${n},${words},${x.name.split(/\s+/)[0]},${x.suburb}) on conflict do nothing returning 1`; if (!r) throw new Bad("You've already rated this job.");
      const t = await byId(x.tradie_id); await outbox(x, t.email, `${n} ${n === 1 ? "star" : "stars"} for ${x.ref}`, [`Hi ${t.name},`, `${x.name.split(/\s+/)[0]} rated your ${job(x)} in ${x.suburb} ${n} out of 5.${words ? ` "${words}"` : ""}`]); if (n < 3) await outbox(x, ADMIN, `Low rating for ${t.business}: ${n} out of 5`, [`${x.ref}. ${words || "No comment."}`]); return view(x);
    },
    async repeat(b) { await sweep(); return planView(await myPlan(b)); },
    async skip1(b) { const p = await myPlan(b), d = day(b.day, "a visit"); if (!(await sql`update plans set ${move} where id=${p.id} and status='active' and next_day=${d} returning id`).length) throw new Bad("That visit can't be skipped now. Reload the page."); await note(p.email, `Skipped: mowing on ${long(d)}`, [`Hi ${p.name},`, `You won't be charged for that visit. Your next one is ${long((await myPlan(b)).next_day)}.`, `Your repeat mowing: ${ppage(p)}`]); return planView(await myPlan(b)); },
    async stop(b) { const p = await myPlan(b); await stopPlan(p, "Stopped by the customer"); return planView(await myPlan(b)); },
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
      if (x) { await note(x.email, "Confirm your email to get Book now jobs", [`Hi ${x.name},`, ...(live && !pay ? ["Thanks for joining Book now. Open this link to confirm your email:", tpage(x), "Book now opens soon. We'll email you when it's time to set up how you get paid."] : ["Thanks for joining Book now. Two things left for you: confirm your email, and set up how you get paid.", `Do both here: ${tpage(x)}`]), "We'll check your ABN and insurance and let you know."]); await note(ADMIN, `New Book now tradie: ${t.business}`, [`${t.name}, ${t.mobile}. ${t.services.map((s) => SERVICES[s]).join(", ")}. Check their papers in admin: ${SITE}/book-admin.html`]); }
      else { const [o] = await sql`select name,email,token from tradies where lower(email)=lower(${t.email})`; await note(o.email, "Your Book now link", [`Hi ${o.name},`, "You've already joined with this email. Nothing was changed.", `Your page: ${tpage(o)}`]); }
      return { ok: true }; // Same answer either way, so nobody can find out who has joined.
    },
    async me(b) {
      let t = await who(b.t); await sweep(); if (!t.confirmed_at) await sql`update tradies set confirmed_at=now() where id=${t.id}`;
      if (t.stripe_account && pay && !(b.quick && t.payouts_ready)) { const a = await pay.get("accounts/" + t.stripe_account).catch(() => null); if (a) await sql`update tradies set payouts_ready=${a.capabilities?.transfers === "active"} where id=${t.id}`; }
      t = await who(b.t);
      const open = t.approved ? await sql`select ${BOOKING} from bookings where status='booked' and offer_until>now() and can_take(${t.id},id) order by starts_at` : [], mine = await sql`select ${BOOKING} from bookings where tradie_id=${t.id} order by starts_at desc limit 50`;
      const card = (x) => ({ id: x.id, ref: x.ref, serviceName: SERVICES[x.service], service: x.service, size: x.size, suburb: x.suburb, postcode: x.postcode, when: when(x), price: x.price, fee: x.fee, earns: earns(x) });
      return { business: t.business, name: t.name, approved: t.approved, emails: t.emails, sample: t.sample, services: t.services.map((s) => SERVICES[s]), areas: t.areas, payouts: t.payouts, payoutsReady: t.payouts_ready, payoutsOpen: !live || !!pay, cover: COVER,
        checks: (await CHECKS(t.id)).map((c) => ({ kind: c.kind, on: c.checked_on, expires: c.expires_on, current: c.current })), stars: await stars(t.id), insurance: { insurer: t.insurer, cover: t.cover, expires: t.insured_to },
        open: await Promise.all(open.map(async (x) => ({ ...card(x), until: clock(x.offer_until), first: x.first_tradie === t.id ? clock(x.first_until) : null, photos: await pics(x, "before") }))),
        mine: await Promise.all(mine.map(async (x) => ({ ...card(x), status: x.status, held: held(x), payAfter: x.pay_after && clock(x.pay_after), started: new Date(x.starts_at) <= new Date(), ...(x.status === "taken" ? { address: x.address, notes: x.notes, customer: x.name, mobile: x.mobile, photos: await pics(x, "before") } : {}), after: finished(x) ? await pics(x, "after") : [], review: (await sql`select stars,words from reviews where booking_id=${x.id} and hidden_why is null`)[0] || null }))) };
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
      const [x] = await sql`update bookings set tradie_id=null,accepted_at=null,first_tradie=null,first_until=null,status='booked',offer_until=case when starts_at>now()+interval '6 hours' then least(work_until(now(),interval '4 hours'),starts_at-interval '2 hours') else now() end where id=${i} and status='taken' and tradie_id=${t.id} and problem is null returning ${BOOKING}`; if (!x) throw new Bad("This job can't be given back now. Email info@jobute.com.au.");
      await sql`insert into offers(booking_id,tradie_id,dropped_at) values(${x.id},${t.id},now()) on conflict(booking_id,tradie_id) do update set dropped_at=now()`; await outbox(x, ADMIN, `${t.business} gave back ${x.ref}`, [`${SERVICES[x.service]} in ${x.suburb}, ${when(x)}. Customer: ${x.name}, ${x.mobile}.`]);
      if (new Date(x.offer_until) > new Date()) { await outbox(x, x.email, `Finding you another tradie for ${x.ref}`, [`Hi ${x.name},`, `${t.business} can't make it. We're asking other tradies now and you'll hear from us by ${clock(x.offer_until)}.`, `See your booking: ${page(x)}`]); if (!(await offer(x))) await tellNone(x); }
      await sweep(); return act.me(b);
    },
    async done(b) {
      const t = await who(b.t), i = id(b.id), ids = [...new Set(Array.isArray(b.photos) ? b.photos : [])].map(id); if (ids.length < 1 || ids.length > 4) throw new Bad("Add 1 to 4 photos of the finished job.");
      if (!(await sql`select 1 from bookings where id=${i} and tradie_id=${t.id} and status='taken' and starts_at<=now()`).length) throw new Bad("You can mark a job done once its time has started.");
      if ((await sql`update photos set booking_id=${i} where id=any(${ids}) and kind='after' and (booking_id is null or booking_id=${i}) returning id`).length !== ids.length) throw new Bad("Add your photos again.");
      await finish(sql`id=${i} and tradie_id=${t.id}`); return act.me(b);
    },
    async payouts(b) {
      const t = await who(b.t); if (b.practice) { testOnly(); if (t.stripe_account) throw new Bad("Finish on Stripe's page instead."); await sql`update tradies set payouts='practice',payouts_ready=true where id=${t.id}`; return act.me(b); }
      if (live && !pay) throw new Bad("This isn't open yet. We'll email you when it is."); if (!pay) return { practice: true }; let acct = t.stripe_account;
      if (!acct) {
        try { acct = (await pay.post("v2/core/accounts", { contact_email: t.email, display_name: t.business, dashboard: "express", identity: { country: "au" }, defaults: { responsibilities: { fees_collector: "application", losses_collector: "application" } }, configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } }, metadata: { tradie: t.id } }, "account2-" + t.id)).id; }
        catch (e) { console.error(e.message); if (e.sure && !live) return { practice: true }; throw new Bad("Stripe didn't answer. Try again in a minute."); } // Test build: Connect isn't switched on yet
        await sql`update tradies set stripe_account=${acct},payouts='stripe',payouts_ready=false where id=${t.id}`;
      }
      return { url: (await pay.post("account_links", { account: acct, type: "account_onboarding", refresh_url: tpage(t) + "&again=1", return_url: tpage(t) })).url };
    },
    async insure(b) { const t = await who(b.t), i = insurance(b), pid = id(b.paper); if (!(await sql`update papers set tradie_id=${t.id} where id=${pid} and tradie_id is null returning id`).length) throw new Bad("Add your certificate again."); await sql`update tradies set insurer=${i.insurer},cover=${i.cover},insured_to=${i.expires} where id=${t.id}`; await note(ADMIN, `New insurance from ${t.business}`, [`Check it in admin: ${SITE}/book-admin.html`]); return act.me(b); },
    async emails(b) { const t = await who(b.t); await sql`update tradies set emails=${b.on === true} where id=${t.id}`; return act.me(b); },
    async tick(b) { await gate(b); await sweep(true); if (live && pay) for (const t of await sql`update tradies set nudged_at=now() where nudged_at is null and not payouts_ready and stripe_account is null and confirmed_at is not null returning ${TRADIE}`) await note(t.email, "Set up how you get paid", [`Hi ${t.name},`, "You can now set up your payments for Book now. Stripe, our payment company, checks your ID and takes your bank details. JobUte doesn't see them.", `Do it here: ${tpage(t)}`, "You need this before you can take jobs."]); await send(30); return { ok: true }; },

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
      const bookings = await sql`select ${BOOKING}, (select count(*)::int from photos p where p.booking_id=bookings.id or (p.booking_id=bookings.photos_from and p.kind='before')) photos, (select every from plans p where p.id=bookings.plan_id) every, (select business from tradies t where t.id=bookings.tradie_id) tradie, (select count(*)::int from offers o where o.booking_id=bookings.id) sent from bookings order by created_at desc limit 200`;
      const [fees] = await sql`select coalesce(sum(fee) filter(where status='complete'),0)::int earned, coalesce(sum(fee) filter(where status in('booked','unfilled','taken','done','paying')),0)::int booked, coalesce(sum(price) filter(where status in('cancelled','refunded')),0)::int refunded, coalesce(sum(price-fee) filter(where status='complete'),0)::int tradies, count(*) filter(where status='complete')::int jobs from bookings`;
      return { stripe: !!pay, live, open: await isOpen(), bookings: bookings.map(({ token, stripe_session, stripe_payment, ...x }) => ({ ...x, when: when(x), serviceName: SERVICES[x.service], answerBy: x.offer_until && clock(x.offer_until), payAfter: x.pay_after && clock(x.pay_after), started: new Date(x.starts_at) <= new Date() })), fees, prices: await sql`select service,size,cents,sample from prices`, waitlist: await sql`select email,postcode,created_at from waitlist order by id desc limit 200`, outbox: await sql`select to_email,subject,body,created_at ${live ? sql`,sent_at` : sql``} from outbox order by id desc limit 50`,
        tradies: await Promise.all((await sql`select ${TRADIE} from tradies order by created_at desc limit 200`).map(async ({ token, stripe_account, ...t }) => ({ ...t, link: t.sample ? "book-tradie.html#t=" + token : null, checks: await CHECKS(t.id), stars: await stars(t.id), papers: await sql`select id,created_at from papers where tradie_id=${t.id} order by created_at desc` }))), cover: COVER,
        plans: (await sql`select ${PLAN} from plans where status<>'pending' order by status,next_day limit 200`).map(({ token, stripe_customer, ...p }) => ({ ...p, next: long(p.next_day), everyText: EVERY[p.every], slotText: SLOTS[p.slot] })),
        reviews: await sql`select r.booking_id,r.stars,r.words,r.name,r.suburb,r.hidden_why,r.created_at,t.business,b.ref from reviews r join tradies t on t.id=r.tradie_id join bookings b on b.id=r.booking_id order by r.created_at desc limit 200` };
    },
    async open(b) {
      await admin(b); if (!b.on) await sql`update settings set is_open=false`;
      else { if (!pay) throw new Bad("Connect JobUte's Stripe account first."); if (!(await sql`select 1 from prices where cents is not null and not sample`).length) throw new Bad("Set at least one price first."); await sql`update settings set is_open=true`; }
      return act.all(b);
    },
    async stopplan(b) { await admin(b); const p = await plan(id(b.id)); if (p) await stopPlan(p, "Stopped by JobUte"); return act.all(b); },
    async hide(b) { await admin(b); await sql`update reviews set hidden_why=${b.show ? null : txt(b.why, 300, "reason")} where booking_id=${id(b.id)}`; return act.all(b); },
    async paperurl(b) { await admin(b); const [p] = await sql`select id,type from papers where id=${id(b.id)}`; return { url: p && await store.url(p.id + "." + p.type) }; },
    async photos(b) { await admin(b); const [x] = await sql`select ${BOOKING} from bookings where id=${id(b.id)}`; return x ? { before: await pics(x, "before"), after: await pics(x, "after") } : { before: [], after: [] }; },
    async price(b) {
      await admin(b); const cents = b.dollars === "" || b.dollars == null ? null : Math.round(Number(b.dollars) * 100); if (cents !== null && !(cents >= 1000 && cents <= 500000)) throw new Bad("Enter a price from $10 to $5,000, or leave it empty for PRICE TBC.");
      await sql`update prices set cents=${cents},sample=false,updated_at=now() where service=${one(b.service, Object.keys(SERVICES), "a job")} and size=${one(b.size, SIZES, "a size")}`; return act.all(b);
    },
    async samples(b) { testOnly(); await admin(b); if (b.on) { for (const [s, list] of Object.entries(SAMPLE)) for (const [i, c] of list.entries()) await sql`update prices set cents=${c},sample=true,updated_at=now() where service=${s} and size=${SIZES[i]} and cents is null`; } else await sql`update prices set cents=null,sample=false,updated_at=now() where sample`; return act.all(b); },
    async refund(b) { await admin(b); const [x] = await sql`select ${BOOKING} from bookings where id=${id(b.id)}`; if (!x) throw new Bad("That booking isn't there."); await refund(x, "refunded", "Refunded by JobUte"); return act.all(b); },
    async fixed(b) { await admin(b); await sql`update bookings set problem_fixed_at=now(),problem_note=${txt(b.note, 500, "note on what you did")} where id=${id(b.id)} and problem is not null`; return act.all(b); }, // the next sweep pays the tradie if 48 hours have passed
    async finished(b) { await admin(b); await finish(sql`id=${id(b.id)}`); return act.all(b); },
    // Test build only: jump the clock for one booking.
    async skip(b) {
      testOnly(); await admin(b); const i = id(b.id), to = one(b.to, ["answer", "day", "pay", "choose", "visit", "usual"], "a step");
      if (to === "visit") { const [p] = await sql`select ${PLAN} from plans where id=${i} and status='active'`; if (p) { await sql`update plans set next_day=today()+5,reminded_day=null where id=${i}`; await visits(); await sql`update plans set next_day=today()+3,reminded_day=today()+3,reminded_at=now()-interval '2 days' where id=${i} and reminded_day=next_day`; } return act.all(b); }
      if (to === "usual") await sql`update bookings set first_until=now() where id=${i} and status='booked'`; if (to === "answer") await sql`update bookings set offer_until=now() where id=${i} and status='booked'`; if (to === "day") await sql`update bookings set starts_at=now()-interval '1 minute' where id=${i} and status='taken'`; if (to === "pay") await sql`update bookings set pay_after=now() where id=${i} and status='done'`; if (to === "choose") await sql`update bookings set unfilled_at=now()-interval '49 hours' where id=${i} and status='unfilled'`;
      return act.all(b);
    },
    // Test build only: made-up tradies, ready to take jobs, so the whole flow can be tried. Clearly named TEST.
    async pretend(b) {
      testOnly(); await admin(b); if (!b.on) { if ((await sql`select 1 from bookings b join tradies t on t.id=b.tradie_id where t.sample and b.status in('taken','done','paying') limit 1`).length) throw new Bad("A pretend tradie still has a job. Finish or refund it first."); await sql`update bookings set tradie_id=null where tradie_id in(select id from tradies where sample)`; await sql`delete from tradies where sample`; return act.all(b); }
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
    const o = req.headers.get("origin") || "", h = { "Access-Control-Allow-Origin": o === SITE ? o : SITE, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json", "Cache-Control": "no-store" }, reply = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: h });
    if (req.method === "OPTIONS") return new Response(null, { headers: h }); if (req.method !== "POST") return reply({ error: "Not found" }, 404);
    try {
      const raw = await req.text(); if (raw.length > 4200000) throw new Bad("That photo is too big."); let b; try { b = JSON.parse(raw); } catch { throw new Bad("Something was missing. Try again."); }
      if (!b || !Object.hasOwn(act, b.action) || (!["photo", "paper"].includes(b.action) && raw.length > 20000)) throw new Bad("Something was missing. Try again.");
      const ip = (await hash((env("SUPABASE_SERVICE_ROLE_KEY") || "local") + (req.headers.get("x-forwarded-for") || "").split(",")[0])).slice(0, 32);
      const out = await act[b.action](b, ip); await send(5).catch((e) => console.error(e.message)); return reply(out);
    } catch (e) { if (e instanceof Bad) return reply({ error: e.message }, e.status); console.error(e?.message); return reply({ error: "Something went wrong. Please try again." }, 500); }
  };
}
