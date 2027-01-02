// Deployed twice: as `book` (live, "book" schema) and as `book-test` ("booktest" schema, LIVE = false). Each has its own private photo bucket, named like its schema.
import postgres from "npm:postgres@3.4.5";
import { makeBook } from "./core.js";
const env = (k: string) => Deno.env.get(k), LIVE = true, SCHEMA = LIVE ? "book" : "booktest";
const sql = postgres(env("SUPABASE_DB_URL")!, { prepare: false, max: 3, connection: { search_path: SCHEMA } });
const base = env("SUPABASE_URL") + "/storage/v1/", auth = { Authorization: "Bearer " + env("SUPABASE_SERVICE_ROLE_KEY"), apikey: env("SUPABASE_SERVICE_ROLE_KEY")! };
const store = {
  async put(name: string, bytes: Uint8Array, type: string) { const r = await fetch(`${base}object/${SCHEMA}/${name}`, { method: "POST", headers: { ...auth, "Content-Type": type }, body: bytes }); if (!r.ok) throw new Error("file store " + r.status); },
  async url(name: string) { const r = await fetch(`${base}object/sign/${SCHEMA}/${name}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 }) }); return r.ok ? env("SUPABASE_URL") + "/storage/v1" + (await r.json()).signedURL : null; },
};
const SITE = LIVE ? "https://jobute.com.au" : "https://jobute-book-test.netlify.app"; // the private test address
Deno.serve(makeBook({ sql, env: (k: string) => k === "BOOK_SITE" ? SITE : env(k), store, live: LIVE }));
