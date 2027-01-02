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
export const feeOf = (cents) => Math.min(Math.round(cents / 10), 65000); // 10%, never more than $650
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const when = (b) => `${new Date(b.day + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}, ${SLOTS[b.slot]}`;

export function makeBook({ sql, env, http = fetch, store }) {
  const SITE = env("BOOK_SITE") || "https://jobute.com.au", ADMIN = env("NOTIFY_EMAIL") || "info@jobute.com.au";
  const key = env("STRIPE_TEST_KEY") || "", pay = /^[sr]k_test_/.test(key) ? stripe(key, http) : null;
  const outbox = (b, to, subject, lines) => sql`insert into outbox(booking_id,to_email,subject,body) values(${b.id},${to},${subject},${lines.join("\n\n")})`;
  async function gate(b) { const [s] = await sql`select is_open,code from settings`; if (!s.is_open && b.k !== s.code) throw new Bad("Book now isn't open yet.", 403); }
  const limit = async (rows, n) => { if (rows[0].n >= n) throw new Bad("That's a lot of tries. Wait an hour and try again.", 429); };
  const BOOKING = sql`id,ref,token,service,size,postcode,suburb,address,notes,day::text as day,slot,starts_at,price,fee,name,mobile,email,status,pay_kind,stripe_session,stripe_payment,paid_at,refunded_at,refund_reason,problem,problem_at,problem_fixed_at,problem_note,created_at`;
  const find = async (t) => { const [b] = await sql`select ${BOOKING} from bookings where token=${id(t)}`; if (!b) throw new Bad("That link isn't valid."); return b; };
  const canCancel = (b) => b.status === "booked" && new Date(b.starts_at) - Date.now() > 864e5;
  const view = (b) => ({ ref: b.ref, service: b.service, serviceName: SERVICES[b.service], size: b.size, suburb: b.suburb, postcode: b.postcode, address: b.address, notes: b.notes, when: when(b), price: b.price, status: b.status, email: b.email, practice: b.pay_kind === "practice", canCancel: canCancel(b), problem: b.problem, problemFixed: !!b.problem_fixed_at });

  async function paid(b, kind, payment) {
    const [x] = await sql`update bookings set status='booked',paid_at=now(),pay_kind=${kind},stripe_payment=${payment} where id=${b.id} and status='unpaid' returning ${BOOKING}`; if (!x) return find(b.token);
    await outbox(x, x.email, `Booking ${x.ref} confirmed`, [`Hi ${x.name},`, `Your ${SERVICES[x.service].toLowerCase()} is booked for ${when(x)} at ${x.address}, ${x.suburb}. You paid ${money(x.price)}.`, "We're now finding your tradie. If nobody can take it, you can pick a new time or get a full refund.", `See or cancel your booking: ${SITE}/book.html#b=${x.token}`]);
    await outbox(x, ADMIN, `New booking ${x.ref}: ${SERVICES[x.service]} in ${x.suburb}`, [`${when(x)}. Paid ${money(x.price)}. JobUte fee ${money(x.fee)}.`]);
    return x;
  }
  // Ask Stripe whether the payment went through, in case the customer never came back to our page.
  async function settle(b) {
    if (b.status !== "unpaid" || !b.stripe_session || !pay) return b;
    const s = await pay.get("checkout/sessions/" + b.stripe_session);
    return s.payment_status === "paid" && +s.amount_total === b.price ? paid(b, "stripe", s.payment_intent) : b;
  }
  async function refund(b, to, reason) {
    const [x] = await sql`update bookings set status='refunding',refund_reason=${reason} where id=${b.id} and status in('booked','refunding') returning ${BOOKING}`; if (!x) throw new Bad("This booking has already been refunded or changed. Reload the page.");
    if (x.pay_kind === "stripe") {
      if (!pay) { await sql`update bookings set status='booked',refund_reason=null where id=${x.id}`; throw new Bad("Stripe isn't connected, so the refund didn't go through."); }
      try { await pay.post("refunds", { payment_intent: x.stripe_payment }, "refund-" + x.id); }
      catch (e) { if (e.code !== "charge_already_refunded") { if (e.sure) await sql`update bookings set status='booked',refund_reason=null where id=${x.id}`; console.error(e.message); throw new Bad(e.sure ? "Stripe said no to the refund. Nothing has changed." : "Stripe didn't answer. Try the refund again in a minute."); } }
    }
    const [y] = await sql`update bookings set status=${to},refunded_at=now() where id=${x.id} and status='refunding' returning ${BOOKING}`; if (!y) return find(x.token);
    await outbox(y, y.email, `Booking ${y.ref} ${to === "cancelled" ? "cancelled" : "refunded"}`, [`Hi ${y.name},`, `Your ${SERVICES[y.service].toLowerCase()} booking for ${when(y)} is ${to === "cancelled" ? "cancelled" : "off"}. We've refunded the full ${money(y.price)}. Banks usually take 5 to 10 business days to show it.`]);
    return y;
  }
  async function admin(b) {
    const [s] = UUID.test(String(b.s)) ? await sql`select 1 from admin_keys where hash=${await hash(b.s)} and kind='session' and expires_at>now()` : [];
    if (!s) throw new Bad("Sign in again.", 401);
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
      const pid = crypto.randomUUID(); await store.put(pid, bytes); await sql`insert into photos(id,ip_hash) values(${pid},${ip})`; return { id: pid };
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
      const [t] = await sql`select ((${date}::date+(${slot}||':00')::time) at time zone 'Australia/Sydney') as at, ((${date}::date+(${slot}||':00')::time) at time zone 'Australia/Sydney') between now()+interval '24 hours' and now()+interval '31 days' as ok`; if (!t.ok) throw new Bad("That time is no longer free. Choose another.");
      await limit(await sql`select count(*)::int n from bookings where (ip_hash=${ip} or lower(email)=lower(${c.email})) and created_at>now()-interval '1 hour'`, 10);
      const ref = "JU-" + [...crypto.getRandomValues(new Uint8Array(6))].map((x) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 32]).join("");
      const r = await sql.begin(async (q) => {
        const [r] = await q`insert into bookings(ref,service,size,postcode,suburb,address,notes,day,slot,starts_at,price,fee,name,mobile,email,terms,ip_hash) values(${ref},${service},${size},${b.postcode},${b.suburb},${c.address},${c.notes},${date},${slot},${t.at},${p.cents},${feeOf(p.cents)},${c.name},${c.mobile},${c.email},${TERMS},${ip}) returning id,token`;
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
    async booking(b) { return view(await settle(await find(b.b))); },
    async cancel(b) { const x = await find(b.b); if (!canCancel(x)) throw new Bad("This booking can't be cancelled here. Email info@jobute.com.au."); return view(await refund(x, "cancelled", "Customer cancelled")); },
    async problem(b) {
      const x = await find(b.b), text = txt(b.text, 1000); if (!text) throw new Bad("Tell us what went wrong."); if (x.status === "unpaid") throw new Bad("This booking isn't paid yet.");
      await sql`update bookings set problem=${text},problem_at=now(),problem_fixed_at=null,problem_note=null where id=${x.id}`; await outbox(x, ADMIN, `Problem with ${x.ref}`, [text]); return view(await find(b.b));
    },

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
      for (const x of await sql`select ${BOOKING} from bookings where status='unpaid' and stripe_session is not null and created_at>now()-interval '2 days' limit 20`) await settle(x).catch((e) => console.error(e.message));
      const bookings = await sql`select ${BOOKING}, (select coalesce(array_agg(p.id),'{}') from photos p where p.booking_id=bookings.id) photos from bookings order by created_at desc limit 200`;
      const [fees] = await sql`select coalesce(sum(fee) filter(where status='booked'),0)::int booked, coalesce(sum(price) filter(where status in('cancelled','refunded')),0)::int refunded, count(*) filter(where status='booked')::int jobs from bookings`;
      return { stripe: !!pay, bookings: bookings.map(({ token, stripe_session, stripe_payment, ...x }) => ({ ...x, when: when(x), serviceName: SERVICES[x.service] })), fees, prices: await sql`select service,size,cents,sample from prices`, waitlist: await sql`select email,postcode,created_at from waitlist order by id desc limit 200`, outbox: await sql`select to_email,subject,body,created_at from outbox order by id desc limit 50`,
        tradies: await sql`select t.*, (select coalesce(json_agg(json_build_object('kind',c.kind,'ref',c.ref,'checked_on',c.checked_on,'expires_on',c.expires_on,'current',c.expires_on is null or c.expires_on>=(now() at time zone 'Australia/Sydney')::date)),'[]') from checks c where c.tradie_id=t.id) checks from tradies t order by created_at desc` };
    },
    async photos(b) { await admin(b); const rows = await sql`select id from photos where booking_id=${id(b.id)}`; return { urls: await Promise.all(rows.map((r) => store.url(r.id))) }; },
    async price(b) {
      await admin(b); const cents = b.dollars === "" || b.dollars == null ? null : Math.round(Number(b.dollars) * 100); if (cents !== null && !(cents >= 1000 && cents <= 500000)) throw new Bad("Enter a price from $10 to $5,000, or leave it empty for PRICE TBC.");
      await sql`update prices set cents=${cents},sample=false,updated_at=now() where service=${one(b.service, Object.keys(SERVICES), "a job")} and size=${one(b.size, SIZES, "a size")}`; return act.all(b);
    },
    async samples(b) { await admin(b); if (b.on) { for (const [s, list] of Object.entries(SAMPLE)) for (const [i, c] of list.entries()) await sql`update prices set cents=${c},sample=true,updated_at=now() where service=${s} and size=${SIZES[i]} and cents is null`; } else await sql`update prices set cents=null,sample=false,updated_at=now() where sample`; return act.all(b); },
    async refund(b) { await admin(b); const [x] = await sql`select ${BOOKING} from bookings where id=${id(b.id)}`; if (!x) throw new Bad("That booking isn't there."); await refund(x, "refunded", "Refunded by JobUte"); return act.all(b); },
    async fixed(b) { await admin(b); await sql`update bookings set problem_fixed_at=now(),problem_note=${txt(b.note, 500, "note on what you did")} where id=${id(b.id)} and problem is not null`; return act.all(b); },
    async tradie(b) {
      await admin(b); const services = [...new Set(Array.isArray(b.services) ? b.services : [])]; if (!services.length || services.some((s) => !SERVICES[s])) throw new Bad("Choose at least one job.");
      await sql`insert into tradies(business,name,mobile,email,services) values(${txt(b.business, 120, "business name")},${txt(b.name, 80, "name")},${mob(b.mobile)},${mail(b.email)},${services})`; return act.all(b);
    },
    async check(b) {
      await admin(b); const t = id(b.id), kind = one(b.kind, KINDS, "a check");
      if (b.off) await sql`delete from checks where tradie_id=${t} and kind=${kind}`;
      else {
        const ref = txt(b.ref, 60) || null, exp = b.expires ? day(b.expires, "an expiry date") : null, [{ today }] = await sql`select (now() at time zone 'Australia/Sydney')::date::text today`;
        if (kind === "abn" && !/^\d{11}$/.test((ref || "").replace(/\s/g, ""))) throw new Bad("An ABN has 11 digits."); if ((kind === "insurance" || kind === "licence") && !exp) throw new Bad("Add the expiry date."); if (exp && exp < today) throw new Bad("That has already expired.");
        await sql`insert into checks(tradie_id,kind,ref,checked_on,expires_on) values(${t},${kind},${ref},${today},${exp}) on conflict(tradie_id,kind) do update set ref=excluded.ref,checked_on=excluded.checked_on,expires_on=excluded.expires_on`;
      }
      return act.all(b);
    },
    async approve(b) {
      await admin(b); const t = id(b.id);
      if (b.on) { const ok = await sql`select kind from checks where tradie_id=${t} and kind in('abn','insurance') and (expires_on is null or expires_on>=(now() at time zone 'Australia/Sydney')::date)`; if (ok.length < 2) throw new Bad("Check their ABN and insurance first."); }
      await sql`update tradies set approved=${b.on === true} where id=${t}`; return act.all(b);
    },
  };
  return async (req) => {
    const o = req.headers.get("origin") || "", h = { "Access-Control-Allow-Origin": o === SITE ? o : SITE, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json", "Cache-Control": "no-store" }, send = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: h });
    if (req.method === "OPTIONS") return new Response(null, { headers: h }); if (req.method !== "POST") return send({ error: "Not found" }, 404);
    try {
      const raw = await req.text(); if (raw.length > 1300000) throw new Bad("That photo is too big."); let b; try { b = JSON.parse(raw); } catch { throw new Bad("Something was missing. Try again."); }
      if (!b || !Object.hasOwn(act, b.action) || (b.action !== "photo" && raw.length > 20000)) throw new Bad("Something was missing. Try again.");
      const ip = (await hash((env("SUPABASE_SERVICE_ROLE_KEY") || "local") + (req.headers.get("x-forwarded-for") || "").split(",")[0])).slice(0, 32);
      return send(await act[b.action](b, ip));
    } catch (e) { if (e instanceof Bad) return send({ error: e.message }, e.status); console.error(e?.message); return send({ error: "Something went wrong. Please try again." }, 500); }
  };
}
