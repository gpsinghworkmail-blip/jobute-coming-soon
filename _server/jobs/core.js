// JobUte job board logic. No secrets here: they come from the function's environment.
import { stripe, cardLabel, StripeError } from "./stripe.js";
export const TRADES = ["Landscaping & turf","Retaining walls","Concreting & driveways","Fencing","Earthworks & drainage","Epoxy flooring","Plumbing","Electrical","Roofing & gutters","Painting","Tiling & bathrooms","Cleaning & rubbish removal","Handyman","Other"];
export const REGIONS = ["South West Sydney","Western Sydney","Hills & North West","North Shore & Northern Beaches","Inner West, City & East","South Sydney & Shire"];
const TERMS = "2027-01-02"; // date of the terms page people accept
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
class Bad extends Error {}
const txt = (v, max, name) => { const s = String(v ?? "").trim(); if (!s && name) throw new Bad(`Add your ${name}.`); if (s.length > max) throw new Bad(`${name || "That answer"} is too long.`); return s; };
const id = (v) => { if (!UUID.test(String(v))) throw new Bad("That link isn't valid."); return String(v); };
const mail = (v) => { const s = txt(v, 200, "email"); if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(s)) throw new Bad("Check your email address."); return s; };
const mob = (v) => { let s = txt(v, 20, "mobile").replace(/[\s()-]/g, ""); if (s.startsWith("+61")) s = "0" + s.slice(3); if (!/^04\d{8}$/.test(s)) throw new Bad("Enter an Australian mobile, such as 0400 000 000."); return s; };
const pick = (v, list, name) => { if (!list.includes(v)) throw new Bad(`Choose ${name}.`); return v; };
const many = (v, list, name) => { const a = [...new Set(Array.isArray(v) ? v : [])]; if (!a.length || a.some((x) => !list.includes(x))) throw new Bad(`Choose at least one ${name}.`); return a; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (n) => "$" + Number(n).toLocaleString("en-AU", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
export const gstCents = (total) => Math.round(total / 11); // the GST inside a total
const exact = (cents) => "$" + (cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2 });
const day = (d) => new Date(d).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "long", year: "numeric" });
const US = "StillForm Projects (JobUte), ABN 90 819 033 079";
export const feeCents = (price) => { const f = Math.min(Math.round(Number(price) * 10), 65000); return f + Math.round(f / 10); }; // 10%, at most $650, plus 10% GST
const LOOK = { display_name: "JobUte", button_color: "#4C8C2B", background_color: "#F6F8F4" }; // Stripe's page says JobUte, not the business name on the account
const SHARED = ["paid", "refund_asked", "refunded"]; // fee states where contact details are shared

export function makeApp({ sql, env, http = fetch }) {
  const SITE = env("SITE_URL") || "https://jobute.com.au";
  const ADMIN = env("NOTIFY_EMAIL") || "info@jobute.com.au";
  const log = (job, tradie, channel, ok, info) => sql`insert into sends(job_id,tradie_id,channel,ok,info) values(${job},${tradie},${channel},${ok},${String(info).slice(0, 200)})`;
  async function email(to, subject, lines, link, label, ref = {}) {
    const key = env("RESEND_API_KEY"); let ok = false, info = "email not set up";
    if (key) try {
      const html = `<div style="font:16px/1.5 Arial,sans-serif;color:#333;max-width:560px">${lines.map((l) => `<p>${esc(l)}</p>`).join("")}${link ? `<p><a href="${esc(link)}" style="background:#4C8C2B;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block">${esc(label)}</a></p>` : ""}${ref.stop ? `<p style="font-size:13px;color:#666">You get these because you joined JobUte. <a href="${esc(ref.stop)}">Stop job alerts</a></p>` : ""}<p style="font-size:13px;color:#666">JobUte, Sydney NSW. One of the businesses run by StillForm Projects, ABN 90 819 033 079.</p></div>`;
      const r = await http("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: env("MAIL_FROM") || "JobUte <jobs@jobute.com.au>", reply_to: env("REPLY_TO") || "info@jobute.com.au", to: [to], subject: subject.replace(/[\r\n]+/g, " "), html, text: [...lines, link || "", ref.stop ? "Stop job alerts: " + ref.stop : ""].filter(Boolean).join("\n\n") }) });
      ok = r.ok; info = ok ? "sent" : `email error ${r.status}`;
    } catch { info = "email failed"; }
    await log(ref.job ?? null, ref.tradie ?? null, "email", ok, info); return ok;
  }
  async function sms(to, body, ref) {
    const u = env("CLICKSEND_USERNAME"), k = env("CLICKSEND_API_KEY"); let ok = false, info = "texts not set up";
    if (u && k) try {
      const r = await http("https://rest.clicksend.com/v3/sms/send", { method: "POST", headers: { Authorization: "Basic " + btoa(`${u}:${k}`), "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ source: "jobute", from: env("SMS_FROM") || undefined, to: "+61" + to.slice(1), body }] }) });
      const d = await r.json().catch(() => ({})); ok = r.ok && d?.data?.messages?.[0]?.status === "SUCCESS"; info = ok ? "sent" : `text error ${r.status}`;
    } catch { info = "text failed"; }
    await log(ref.job, ref.tradie, "sms", ok, info); return ok;
  }
  async function gate(b) { const [s] = await sql`select * from settings`; const test = !!b.preview && b.preview === s.preview_code; if (!s.is_open && !test) throw new Bad("JobUte isn't open yet."); return test; }
  async function notify(job) {
    const list = await sql`select * from tradies where status='active' and is_test=${job.is_test} and ${job.trade}=any(trades) and ${job.region}=any(regions) order by random() limit 60`;
    const out = await Promise.all(list.map(async (t) => {
      const link = `${SITE}/job.html#t=${t.token}&j=${job.id}`, stop = `${SITE}/job.html#s=${t.token}`, ref = { job: job.id, tradie: t.id, stop };
      const e = t.by_email && await email(t.email, `New job: ${job.trade} in ${job.suburb}`, [`Hi ${t.name},`, `A homeowner has posted a ${job.trade.toLowerCase()} job in ${job.suburb}.`, job.details.length > 220 ? job.details.slice(0, 220) + "..." : job.details, `Budget: ${job.budget || "not given"}. Timing: ${job.timing || "not given"}.`], link, "See the job and quote", ref);
      const s = t.by_sms && await sms(t.mobile, `JobUte: new ${job.trade.toLowerCase()} job in ${job.suburb}. See it and quote: ${link} Stop alerts: ${stop}`, ref);
      return { link, email: !!e, sms: !!s };
    }));
    return out;
  }

  // ---- Card payments for the fee ----
  // Test jobs only ever use a test key, and real jobs only ever use a live key.
  function pay$(test) { const k = env(test ? "STRIPE_TEST_KEY" : "STRIPE_KEY") || ""; return new RegExp(`^[sr]k_${test ? "test" : "live"}_`).test(k) ? stripe(k, http) : null; }
  async function cards(test) { const s = pay$(test); if (!s || test) return s; const [x] = await sql`select card_fees from settings`; return x.card_fees ? s : null; }
  const need = (s) => { if (!s) throw new Bad("Card payments aren't available right now. Email info@jobute.com.au."); return s; };
  const fee = async (job) => (await sql`select * from fees where job_id=${job} and status<>'cancelled'`)[0];
  const admin = (test, subject, ...r) => email(ADMIN, (test ? "TEST, no real money: " : "") + subject, ...r);
  const busy = (e) => { if (e instanceof StripeError) { console.error(e.message); return new Bad("We couldn't reach our card company, Stripe. Please try again in a minute."); } return e; };

  // Everything an email about a fee needs.
  async function story(f) { const [x] = await sql`select j.id job_id,j.trade,j.suburb,j.is_test,j.name owner,j.mobile owner_mobile,j.email owner_email,j.owner_token,t.id tradie_id,t.name,t.business,t.abn,t.email,t.mobile,t.token,t.card_label,q.price from fees f join jobs j on j.id=f.job_id join tradies t on t.id=f.tradie_id join quotes q on q.id=f.quote_id where f.id=${f.id}`; return { ...x, job: x.trade.toLowerCase(), amount: money(f.cents / 100), link: `${SITE}/job.html#t=${x.token}&j=${x.job_id}`, ref: { job: x.job_id, tradie: x.tradie_id } }; }

  async function won(x, paidLines, adminLines) {
    await email(x.email, `You won the ${x.job} job in ${x.suburb}`, [`Hi ${x.name},`, `${x.owner} picked your quote. Call them on ${x.owner_mobile} or email ${x.owner_email}.`, ...paidLines], x.link, "See the job", x.ref);
    if (adminLines) await admin(x.is_test, `Job won: ${x.trade} in ${x.suburb}`, [`${x.business} (${x.email}) won this job at ${money(x.price)} including GST.`, ...adminLines], null, null, x.ref);
  }
  // Sent on its own, without the homeowner's details, so a tradie can pass it to their accountant.
  const paper = (x, title, n, when, rows) => email(x.email, `${title} ${n}: ${x.job} job in ${x.suburb}`, [...(x.is_test ? ["TEST. Not a real document. No money moved."] : []), `${title.toUpperCase()} ${n}`, `Date: ${day(when)}`, `From: ${US}`, `To: ${x.business}${x.abn ? `, ABN ${x.abn}` : ""}`, ...rows], null, null, x.ref);
  const no = (f) => f.id.slice(0, 8).toUpperCase();

  // Only the call that changes the row sends the emails, so nobody gets them twice.
  async function markPaid(f, payment, late) {
    const [n] = await sql`update fees set status='paid',payment=${payment},paid_at=now() where id=${f.id} and status in('pending','due') returning *`; if (!n) return fee(f.job_id);
    const x = await story(n);
    await won(x, [`We charged ${x.amount} to your card${late || !x.card_label ? "" : ` (${x.card_label})`}. This is JobUte's fee: 10% of your ${money(x.price)} quote plus GST, never more than $715 including GST. We've sent your tax invoice in a separate email.`, "If the job doesn't go ahead, use the button on the job page to ask for the fee back."], [`The ${x.amount} fee was charged to their card. You don't need to do anything.`]);
    await paper(x, "Tax invoice", no(n), n.paid_at, [`For: JobUte fee for winning the ${x.job} job in ${x.suburb}. 10% of your ${money(x.price)} quote plus GST, never more than $715 including GST.`, `Price before GST: ${exact(n.cents - gstCents(n.cents))}`, `GST: ${exact(gstCents(n.cents))}`, `Total including GST: ${exact(n.cents)}. Paid by card.`]);
    if (late) await email(x.owner_email, `${x.business} is ready to go`, [`Hi ${x.owner},`, `${x.business} has confirmed your ${x.job} job. Call them on ${x.mobile} or email ${x.email}.`], `${SITE}/job.html#h=${x.owner_token}`, "See your job", x.ref);
    return n;
  }
  async function markDue(f, why, adminNote) {
    const [n] = await sql`update fees set status='due',reason=${why} where id=${f.id} and status='pending' returning *`; if (!n) return fee(f.job_id);
    const x = await story(n);
    await email(x.email, `You've been picked for the ${x.job} job in ${x.suburb}. Payment needed`, [`Hi ${x.name},`, `The homeowner picked your ${money(x.price)} quote, but we couldn't charge JobUte's ${x.amount} fee to your card.`, "Pay with the button below and we'll send you the homeowner's details straight away. They can pick another tradie until it's paid."], x.link, `Pay ${x.amount} and get their details`, x.ref);
    await admin(x.is_test, `Card declined: ${x.trade} in ${x.suburb}`, [`${x.business} (${x.email}, ${x.mobile}) was picked, but the ${x.amount} fee couldn't be charged to their card.`, adminNote || "We've emailed them a link to pay. The homeowner's details stay hidden from them until they do, so you don't need to chase it."], null, null, x.ref);
    return n;
  }
  // Charge the saved card, or find out what happened to an earlier try. Never charges the same fee twice.
  async function charge(f, first) {
    const [t] = await sql`select * from tradies where id=${f.tradie_id}`, s = pay$(t.is_test);
    if (!t.stripe_pm || !s) return markDue(f, "no card");
    try {
      let p;
      if (!first) p = (await s.get("payment_intents", { customer: t.stripe_customer, limit: 100 })).data.find((i) => i.metadata?.fee === f.id);
      p ||= await s.post("payment_intents", { amount: f.cents, currency: "aud", customer: t.stripe_customer, payment_method: t.stripe_pm, allowed_payment_method_types: ["card"], off_session: true, confirm: true, description: "JobUte fee for a job you won", statement_descriptor_suffix: "JOBUTE", metadata: { fee: f.id, job: f.job_id } }, `fee-${f.id}`);
      if (p.status === "succeeded") return markPaid(f, p.id);
      if (p.status === "processing") return f;
      return markDue(f, p.last_payment_error?.decline_code || p.status);
    } catch (e) {
      if (!(e instanceof StripeError)) throw e; console.error(e.message);
      if (e.sure) return markDue(f, e.code || e.message, e.card ? null : `Stripe gave an error that isn't about their card (${e.message}). Please tell Claude about it.`);
      if (first) { const x = await story(f); await email(x.email, `You've been picked for the ${x.job} job in ${x.suburb}`, [`Hi ${x.name},`, `The homeowner picked your ${money(x.price)} quote. We're still waiting for your card payment to go through. Open the job to finish and get their details.`], x.link, "Finish and get their details", x.ref); }
      return f;
    }
  }
  // Bring one job's fee up to date. Runs whenever the tradie or the homeowner opens the job.
  async function settle(job) {
    const f = await fee(job); if (!f) return f;
    if (f.status === "pending") return Date.now() - f.created_at < 30000 ? f : charge(f, false);
    if (f.status !== "due" || !f.session) return f;
    const [t] = await sql`select * from tradies where id=${f.tradie_id}`, s = pay$(t.is_test); if (!s) return f;
    try {
      const c = await s.get("checkout/sessions/" + f.session, { expand: ["payment_intent.payment_method"] });
      if (c.payment_status === "paid") { const pm = c.payment_intent?.payment_method; if (pm?.id) await sql`update tradies set stripe_pm=${pm.id},card_label=${cardLabel(pm)} where id=${t.id}`; return markPaid(f, c.payment_intent.id, true); }
      if (c.status === "expired") await sql`update fees set session=null,attempt=attempt+1 where id=${f.id} and session=${f.session}`;
    } catch (e) { if (!(e instanceof StripeError)) throw e; console.error(e.message); }
    return fee(job);
  }
  async function syncCard(t) {
    const s = t.card_session && pay$(t.is_test); if (!s) return t;
    try {
      const c = await s.get("checkout/sessions/" + t.card_session, { expand: ["setup_intent.payment_method"] });
      if (c.status === "complete" && c.setup_intent?.payment_method?.id) { const pm = c.setup_intent.payment_method; return (await sql`update tradies set stripe_pm=${pm.id},card_label=${cardLabel(pm)},card_session=null,card_at=now() where id=${t.id} returning *`)[0]; }
      if (c.status === "expired") await sql`update tradies set card_session=null where id=${t.id} and card_session=${t.card_session}`;
    } catch (e) { if (!(e instanceof StripeError)) throw e; console.error(e.message); }
    return t;
  }
  const who = async (b) => { const [t] = await sql`select * from tradies where token=${id(b.t)}`; if (!t) throw new Bad("That link isn't valid."); return t; };
  async function customer(t, s) {
    if (t.stripe_customer) return t.stripe_customer;
    const c = await s.post("customers", { email: t.email, name: t.business, metadata: { tradie: t.id } }, `customer-${t.id}`);
    await sql`update tradies set stripe_customer=${c.id} where id=${t.id}`; return c.id;
  }
  const back = (b) => `${SITE}/job.html#t=${id(b.t)}&j=${id(b.j)}`;
  async function asked(b, from) { const [f] = await sql`select * from fees where token=${id(b.r)}`; if (!f) throw new Bad("That link isn't valid."); if (from && f.status !== from) throw new Bad(f.status === "refunded" ? "This fee has already been refunded." : "There's no refund request to answer."); return f; }

  const act = {
    async options() { return { trades: TRADES, regions: REGIONS }; },
    async join(b) {
      const test = await gate(b); if (b.website) return { ok: true }; if (b.terms !== true) throw new Bad("Tick the box to accept the terms.");
      if (b.agree !== true) throw new Bad("Tick the box so we can send you jobs.");
      const t = { name: txt(b.name, 80, "name"), business: txt(b.business, 120, "business name"), mobile: mob(b.mobile), email: mail(b.email), trades: many(b.trades, TRADES, "trade"), regions: many(b.regions, REGIONS, "area"), abn: txt(b.abn, 20) || null, licence: txt(b.licence, 40) || null };
      const [r] = await sql`insert into tradies(name,business,mobile,email,trades,regions,abn,licence,terms,by_sms,is_test) values(${t.name},${t.business},${t.mobile},${t.email},${t.trades},${t.regions},${t.abn},${t.licence},${TERMS},${b.sms === true},${test}) on conflict(lower(email),is_test) do nothing returning *`;
      if (!r) { const [old] = await sql`select * from tradies where lower(email)=lower(${t.email}) and is_test=${test}`; await email(old.email, "Your JobUte account", ["Someone, hopefully you, tried to join JobUte again with this email. You're already on the list. Use this link to confirm your email or start job alerts."], `${SITE}/job.html#a=${old.token}`, "Confirm job alerts", { tradie: old.id }); return { ok: true }; }
      const link = `${SITE}/job.html#a=${r.token}`;
      await email(r.email, "Confirm your JobUte job alerts", [`Hi ${r.name},`, "Thanks for joining JobUte. Confirm your email and we'll send you local jobs that match your trade and area."], link, "Confirm job alerts", { tradie: r.id });
      return { ok: true, ...(test ? { link } : {}) };
    },
    async activate(b) { const [t] = await sql`update tradies set status='active' where token=${id(b.t)} returning name`; if (!t) throw new Bad("That link isn't valid."); return { ok: true, name: t.name }; },
    async stop(b) { const [t] = await sql`update tradies set status='paused' where token=${id(b.t)} returning id`; if (!t) throw new Bad("That link isn't valid."); return { ok: true }; },
    async post(b, ip) {
      const test = await gate(b); if (b.website) return { ok: true }; if (b.terms !== true) throw new Bad("Tick the box to accept the terms.");
      const j = { trade: pick(b.trade, TRADES, "a job type"), region: pick(b.region, REGIONS, "an area"), suburb: txt(b.suburb, 60, "suburb"), details: txt(b.details, 2000, "job details"), budget: txt(b.budget, 60) || null, timing: txt(b.timing, 60) || null, name: txt(b.name, 80, "name"), mobile: mob(b.mobile), email: mail(b.email) };
      const [{ n }] = await sql`select count(*)::int n from jobs where (ip_hash=${ip} or lower(email)=lower(${j.email})) and created_at>now()-interval '1 hour'`; if (n >= 5 && !test) throw new Bad("You've posted a few jobs already. Try again in an hour.");
      const [r] = await sql`insert into jobs(trade,region,suburb,details,budget,timing,name,mobile,email,terms,is_test,ip_hash) values(${j.trade},${j.region},${j.suburb},${j.details},${j.budget},${j.timing},${j.name},${j.mobile},${j.email},${TERMS},${test},${ip}) returning *`;
      const link = `${SITE}/job.html#c=${r.confirm_token}`;
      const sent = await email(r.email, "Confirm your job on JobUte", [`Hi ${r.name},`, `Confirm your ${r.trade.toLowerCase()} job in ${r.suburb} and we'll send it to local tradies.`], link, "Confirm and send to tradies", { job: r.id });
      if (!sent && !test) { await sql`delete from jobs where id=${r.id}`; throw new Error("confirmation email failed"); }
      return { ok: true, ...(test ? { link } : {}) };
    },
    async confirm(b) {
      const c = id(b.c); const [j] = await sql`update jobs set status='open',opened_at=now() where confirm_token=${c} and status='unconfirmed' returning *`;
      if (!j) { const [old] = await sql`select owner_token from jobs where confirm_token=${c}`; if (!old) throw new Bad("That link isn't valid."); return { ok: true, owner: old.owner_token }; }
      const sent = await notify(j), owner = `${SITE}/job.html#h=${j.owner_token}`;
      await email(j.email, sent.length ? "Your job is with local tradies" : "Your job is posted on JobUte", [`Hi ${j.name},`, sent.length ? "Your job has gone to matching tradies. Use this link to see quotes and pick one. Keep it private." : "Your job is posted, but we don't have a matching tradie in your area yet. We're signing up more. Use this link to see any quotes or close the job. Keep it private."], owner, "See your job", { job: j.id });
      if (!j.is_test) await email(ADMIN, `Job posted: ${j.trade} in ${j.suburb}`, [`Sent to ${sent.length} matching tradies at the same time.`], null, null, { job: j.id });
      return { ok: true, owner: j.owner_token, tradies: sent.length, ...(j.is_test ? { sent } : {}) };
    },
    async view(b) {
      let t = await who(b);
      const [j] = await sql`select j.id,j.trade,j.region,j.suburb,j.details,j.budget,j.timing,j.status,j.accepted_quote,j.name,j.mobile,j.email from jobs j join tradies t on t.id=${t.id} where j.id=${id(b.j)} and j.status<>'unconfirmed' and j.is_test=t.is_test and j.trade=any(t.trades) and j.region=any(t.regions)`; if (!j) throw new Bad("This job isn't available.");
      const on = await cards(t.is_test); if (on) t = await syncCard(t);
      const [q] = await sql`select id,price,start_text,message from quotes where job_id=${j.id} and tradie_id=${t.id}`, won = !!q && j.accepted_quote === q.id;
      const f = won ? await settle(j.id) : null, open = won && (!f || SHARED.includes(f.status));
      const { name, mobile, email: em, accepted_quote, ...pub } = j;
      return { job: pub, quote: q || null, won, contact: open ? { name, mobile, email: em } : null, card: on ? { label: t.stripe_pm ? t.card_label : null } : null, fee: f ? { status: f.status, amount: f.cents / 100 } : null };
    },
    // Send the tradie to Stripe's page to save a card.
    async card(b) {
      const v = await act.view(b), t = await who(b), s = need(await cards(t.is_test)); if (b.agree !== true) throw new Bad("Tick the box so we can charge the fee when you win."); if (v.job.status !== "open") throw new Bad("This job is no longer taking quotes.");
      try {
        const c = await s.post("checkout/sessions", { mode: "setup", currency: "aud", branding_settings: LOOK, allowed_payment_method_types: ["card"], customer: await customer(t, s), success_url: back(b), cancel_url: back(b), custom_text: { submit: { message: "Nothing is charged now. When a homeowner picks your quote, JobUte charges this card 10% of your quote plus GST, never more than $715 including GST." } } });
        await sql`update tradies set card_session=${c.id},card_terms=${TERMS} where id=${t.id}`; return { url: c.url };
      } catch (e) { throw busy(e); }
    },
    async quote(b) {
      const v = await act.view(b); if (v.job.status !== "open") throw new Bad("This job is no longer taking quotes."); if (v.card && !v.card.label) throw new Bad("Add a card before you send a quote.");
      const price = Math.round(Number(b.price) * 100) / 100; if (!(price > 0 && price < 1e7)) throw new Bad("Enter your price including GST.");
      const start = txt(b.start, 60, "start date"), msg = txt(b.message, 1000) || null; const [t] = await sql`select id,business from tradies where token=${id(b.t)}`;
      const [q] = await sql`insert into quotes(job_id,tradie_id,price,start_text,message) select id,${t.id},${price},${start},${msg} from jobs where id=${v.job.id} and status='open' on conflict(job_id,tradie_id) do update set price=excluded.price,start_text=excluded.start_text,message=excluded.message where exists(select 1 from jobs where id=${v.job.id} and status='open') returning id`; if (!q) throw new Bad("This job is no longer taking quotes.");
      const [j] = await sql`select email,name,owner_token,trade from jobs where id=${v.job.id}`;
      await email(j.email, `${v.quote ? "Updated quote" : "New quote"} for your ${j.trade.toLowerCase()} job`, [`Hi ${j.name},`, `${t.business} quoted ${money(price)} including GST. They can start: ${start}.`], `${SITE}/job.html#h=${j.owner_token}`, "See your quotes", { job: v.job.id, tradie: t.id });
      return { ok: true };
    },
    async owner(b) {
      const [j] = await sql`select id,trade,suburb,details,status,accepted_quote from jobs where owner_token=${id(b.h)}`; if (!j) throw new Bad("That link isn't valid.");
      const f = j.status === "accepted" ? await settle(j.id) : null, waiting = !!f && !SHARED.includes(f.status);
      const qs = await sql`select q.id,q.price,q.start_text,q.message,t.business,t.licence_checked,t.name,t.mobile,t.email from quotes q join tradies t on t.id=q.tradie_id where q.job_id=${j.id} order by q.created_at`;
      return { job: j, waiting, quotes: qs.map(({ name, mobile, email: e, ...q }) => ({ ...q, contact: j.accepted_quote === q.id && !waiting ? { name, mobile, email: e } : null })) };
    },
    async accept(b) {
      const h = id(b.h), qid = id(b.q); const [o] = await sql`select is_test from jobs where owner_token=${h}`; if (!o) throw new Bad("That link isn't valid."); const on = await cards(o.is_test);
      // Picking the tradie and recording the fee happen together, so a fee can't go missing.
      const r = await sql.begin(async (tx) => {
        const [j] = await tx`update jobs j set status='accepted',accepted_quote=q.id from quotes q where q.id=${qid} and q.job_id=j.id and j.owner_token=${h} and j.status='open' returning j.*`; if (!j) return null;
        const [t] = await tx`select t.*,q.price from quotes q join tradies t on t.id=q.tradie_id where q.id=${qid}`, cents = feeCents(t.price);
        const [f] = on && cents >= 50 ? await tx`insert into fees(job_id,quote_id,tradie_id,cents) values(${j.id},${qid},${t.id},${cents}) returning *` : []; // Stripe's smallest charge is 50c
        return { j, t, f };
      });
      if (!r) throw new Bad("This job already has a tradie or is closed."); const { j, t, f } = r;
      if (f) await charge(f, true);
      else await won({ trade: j.trade, suburb: j.suburb, job: j.trade.toLowerCase(), owner: j.name, owner_mobile: j.mobile, owner_email: j.email, name: t.name, business: t.business, email: t.email, price: t.price, is_test: j.is_test, link: `${SITE}/job.html#t=${t.token}&j=${j.id}`, ref: { job: j.id, tradie: t.id } }, [], j.is_test ? null : [`JobUte fee to invoice: ${money(feeCents(t.price) / 100)} (10% plus GST, up to $715 including GST).`]);
      return act.owner(b);
    },
    // The card was declined at the time of winning: pay on Stripe's page instead.
    async pay(b) {
      const v = await act.view(b); if (v.fee?.status === "paid") return { ok: true }; if (v.fee?.status !== "due") throw new Bad("There's nothing to pay on this job right now.");
      const t = await who(b), s = need(pay$(t.is_test)), f = await fee(v.job.id);
      try {
        if (f.session) { const c = await s.get("checkout/sessions/" + f.session); if (c.status === "open") return { url: c.url }; throw new Bad("Your payment is going through. Reload this page in a minute."); }
        const c = await s.post("checkout/sessions", { mode: "payment", branding_settings: LOOK, allowed_payment_method_types: ["card"], customer: await customer(t, s), line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: f.cents, product_data: { name: `JobUte fee: ${v.job.trade} in ${v.job.suburb}` } } }], payment_intent_data: { setup_future_usage: "off_session", description: "JobUte fee for a job you won", statement_descriptor_suffix: "JOBUTE", metadata: { fee: f.id, job: f.job_id } }, custom_text: { submit: { message: "We'll also save this card for the fee on jobs you win later: 10% plus GST, never more than $715 a job including GST." } }, success_url: back(b), cancel_url: back(b) }, `pay-${f.id}-${f.attempt}`);
        const [n] = await sql`update fees set session=${c.id} where id=${f.id} and status='due' and (session is null or session=${c.id}) returning id`;
        if (!n) { await s.post(`checkout/sessions/${c.id}/expire`).catch(() => {}); throw new Bad("The homeowner has picked another tradie."); }
        return { url: c.url };
      } catch (e) { throw busy(e); }
    },
    // The homeowner doesn't want to wait for a tradie who hasn't paid.
    async repick(b) {
      const v = await act.owner(b); if (!v.waiting) return v;
      const f = await fee(v.job.id), x = await story(f), s = pay$(x.is_test); if (f.status !== "due") throw new Bad("We're still checking with this tradie. Try again in a minute.");
      // Close the payment page first, so nobody can pay for a job they've just lost.
      if (f.session) try { await need(s).post(`checkout/sessions/${f.session}/expire`); } catch (e) { const now = await act.owner(b); if (!now.waiting) return now; if ((await fee(v.job.id))?.session === f.session) throw busy(e); }
      const ok = await sql.begin(async (tx) => { const [n] = await tx`update fees set status='cancelled' where id=${f.id} and status='due' and session is not distinct from ${f.session} returning id`; if (!n) return false; await tx`update jobs set status='open',accepted_quote=null where id=${f.job_id}`; return true; });
      if (!ok) throw new Bad("This tradie is paying right now. Reload the page in a minute.");
      await email(x.email, `The ${x.job} job in ${x.suburb} is open again`, [`Hi ${x.name},`, "The homeowner didn't want to wait for the payment, so they're picking again. You haven't been charged. Your quote is still there, so check your card is right in case they pick you again."], x.link, "See the job", x.ref);
      return act.owner(b);
    },
    // The job fell through: the tradie asks for the fee back.
    async fell(b) {
      const v = await act.view(b), why = txt(b.reason, 500, "reason"); if (v.fee?.status !== "paid") throw new Bad("There's no fee to return on this job.");
      const [f] = await sql`update fees set status='refund_asked',reason=${why} where job_id=${v.job.id} and status='paid' returning *`; if (!f) throw new Bad("We've already got your request.");
      const x = await story(f), link = `${SITE}/job.html#r=${f.token}`;
      await admin(x.is_test, `Refund request: ${x.amount} from ${x.business}`, [`${x.business} (${x.mobile}, ${x.email}) says the ${x.job} job in ${x.suburb} isn't going ahead.`, `Their reason: ${why}`, `The homeowner is ${x.owner} (${x.owner_mobile}, ${x.owner_email}). Check with them if you're not sure.`], link, "Refund or keep the fee", x.ref);
      await email(x.owner_email, `Is your ${x.job} job still going ahead?`, [`Hi ${x.owner},`, `${x.business} told us your ${x.job} job isn't going ahead. If that's right, you don't need to do anything.`, "If they are doing the job, please reply to this email and tell us."], null, null, x.ref);
      return { ok: true, ...(x.is_test ? { link } : {}) };
    },
    async refund_view(b) { const f = await asked(b), x = await story(f); return { status: f.status, amount: f.cents / 100, business: x.business, trade: x.trade, suburb: x.suburb, price: x.price, reason: f.reason, owner: x.owner, owner_mobile: x.owner_mobile, test: x.is_test }; },
    async refund(b) {
      const f = await asked(b, "refund_asked"), x = await story(f), s = need(pay$(x.is_test));
      try { await s.post("refunds", { payment_intent: f.payment, metadata: { fee: f.id } }, `refund-${f.id}`); } catch (e) { if (e.code !== "charge_already_refunded") throw busy(e); }
      const [n] = await sql`update fees set status='refunded',refunded_at=now() where id=${f.id} and status='refund_asked' returning *`;
      if (n) await paper(x, "Adjustment note", no(n), n.refunded_at, [`For: full refund of the JobUte fee on tax invoice ${no(n)}, dated ${day(n.paid_at)}, because the job didn't go ahead.`, `GST refunded: ${exact(gstCents(n.cents))}`, `Total refunded including GST: ${exact(n.cents)}`]);
      if (n) await email(x.email, `Your ${x.amount} JobUte fee is being refunded`, [`Hi ${x.name},`, `We've refunded the ${x.amount} fee for the ${x.job} job in ${x.suburb}. It usually takes 5 to 10 business days to reach your card.`], null, null, x.ref);
      return act.refund_view(b);
    },
    async keep(b) {
      const f = await asked(b, "refund_asked"), x = await story(f); const [n] = await sql`update fees set status='paid' where id=${f.id} and status='refund_asked' returning id`;
      if (n) await email(x.email, `About your refund request for the ${x.job} job`, [`Hi ${x.name},`, `We've looked at your request and haven't refunded the ${x.amount} fee, because we understand the job is going ahead. If that's wrong, reply to this email and tell us what happened.`], null, null, x.ref);
      return act.refund_view(b);
    },
    async close(b) { const [j] = await sql`update jobs set status='closed' where owner_token=${id(b.h)} and status='open' returning id`; if (!j) throw new Bad("This job is already closed or has a tradie."); return act.owner(b); },
  };
  return async (req) => {
    const o = req.headers.get("origin") || "", allow = o === SITE || o === SITE.replace("://", "://www.") ? o : SITE;
    const h = { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json", "Cache-Control": "no-store" }, send = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: h });
    if (req.method === "OPTIONS") return new Response(null, { headers: h }); if (req.method !== "POST") return send({ error: "Not found" }, 404);
    try {
      const raw = await req.text(); if (raw.length > 20000) throw new Bad("That's too long."); let b; try { b = JSON.parse(raw); } catch { throw new Bad("Something was missing. Try again."); }
      if (!b || !Object.hasOwn(act, b.action)) throw new Bad("Unknown action.");
      const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode((env("SUPABASE_SERVICE_ROLE_KEY") || "local") + (req.headers.get("x-forwarded-for") || "").split(",")[0]))), ip = [...d].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
      return send(await act[b.action](b, ip));
    } catch (e) { if (e instanceof Bad) return send({ error: e.message }, 400); console.error(e?.message); return send({ error: "Something went wrong. Please try again." }, 500); }
  };
}
