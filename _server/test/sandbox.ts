// Runs the whole fee flow against Stripe's real sandbox, in its own "cardtest" schema. Sends no emails and never touches live data.
// Deployed as the function `jobs-cardtest`; delete that function and the schema when testing is finished.
import postgres from "npm:postgres@3.4.5";
import { makeApp } from "https://raw.githubusercontent.com/gpsinghworkmail-blip/jobute-coming-soon/COMMIT/_server/jobs/core.js";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3, connection: { search_path: "cardtest" } });
Deno.serve(async (req: Request) => {
  const code = new URL(req.url).searchParams.get("run") || "", out: string[] = [], mails: any[] = [], stripe: string[] = [];
  const [s] = await sql`select preview_code::text c from settings`; if (code !== s.c) return new Response("Not found", { status: 404 });
  if (!/^[sr]k_test_/.test(Deno.env.get("STRIPE_TEST_KEY") || "")) return new Response("No Stripe test key yet");
  const http = async (u: string, o: any) => { if (u.includes("resend.com")) { mails.push(JSON.parse(o.body)); return new Response("{}"); } const r = await fetch(u, o), d = await r.clone().json().catch(() => ({})); stripe.push(`${o.method} ${u.split("/v1/")[1].split("?")[0]} ${r.status} ${d.error ? (d.error.decline_code || d.error.code || "") + " " + (d.error.param || "") + " " + d.error.message : d.status || ""}`); return r; };
  const app = makeApp({ sql, env: (k: string) => k === "RESEND_API_KEY" ? "x" : k === "STRIPE_TEST_KEY" ? Deno.env.get(k) : undefined, http });
  const call = async (action: string, b: any = {}) => { const r = await app(new Request("http://x/", { method: "POST", body: JSON.stringify({ action, ...b }) })), d = await r.json(); if (!r.ok) throw new Error(action + ": " + d.error); return d; };
  const ok = (name: string, pass: unknown) => out.push((pass ? "PASS " : "FAIL ") + name);
  const last = (to: string) => mails.filter((m) => m.to[0] === to).at(-1), tok = (m: any, k: string) => m.text.match(new RegExp(`[#&]${k}=([0-9a-f-]{36})`))[1];
  async function start(n: number) {
    const email = `cardtest${n}-${crypto.randomUUID().slice(0, 6)}@example.com`, owner = "owner-" + email;
    await sql`update tradies set status='paused'`;
    await call("join", { name: "Test", business: "Test Fencing", mobile: "0400000001", email, trades: ["Fencing"], regions: ["Western Sydney"], agree: true, terms: true, preview: code }); const t = tok(last(email), "a"); await call("activate", { t });
    await call("post", { trade: "Fencing", region: "Western Sydney", suburb: "Penrith", details: "Test", name: "Olive", mobile: "0400000002", email: owner, terms: true, preview: code });
    const h = (await call("confirm", { c: tok(last(owner), "c") })).owner, x = { t, h, j: tok(last(email), "j"), email };
    const c = await call("card", { ...x, agree: true }); ok("card page made at " + new URL(c.url).host, c.url.startsWith("https://checkout.stripe.com/")); return { ...x, url: c.url };
  }
  const win = async (x: any, pm: string, price: number) => { await sql`update tradies set stripe_pm=${pm},card_label='Visa ending 4242' where token=${x.t}`; await call("quote", { ...x, price, start: "Mon" }); return call("accept", { h: x.h, q: (await call("owner", { h: x.h })).quotes[0].id }); };
  try {
    const a = await start(1); ok("card still missing before the page is finished", (await call("view", a)).card.label === null);
    ok("win charges the card and shares details", !(await win(a, "pm_card_visa", 3000)).waiting); let v = await call("view", a); ok("fee is $300 and paid", v.fee.status === "paid" && v.fee.amount === 300 && v.contact);
    await sql`update fees set status='pending',payment=null,created_at=now()-interval '1 hour' where job_id=${a.j}`; const n = stripe.length; v = await call("view", a); ok("lost answer: finds the first charge, doesn't charge again", v.fee.status === "paid" && !stripe.slice(n).some((l) => l.startsWith("POST")));
    await call("fell", { ...a, reason: "Test" }); const r = tok(last("info@jobute.com.au"), "r"); ok("refund", (await call("refund", { r })).status === "refunded");
    const b = await start(2); ok("declined card hides details", (await win(b, "pm_card_chargeCustomerFail", 9000)).waiting); v = await call("view", b); ok("fee is $650 and due", v.fee.status === "due" && v.fee.amount === 650 && !v.contact);
    const p = await call("pay", b), p2 = await call("pay", b); ok("one payment page, even if tapped twice", p.url === p2.url); const o = await call("repick", { h: b.h }); ok("picking someone else closes it", o.job.status === "open");
    const c = await start(3); out.push("Card page to try by hand: " + c.url);
  } catch (e) { out.push("FAIL stopped: " + (e as Error).message); }
  return new Response([...out, "", "Stripe calls:", ...stripe].join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
});
