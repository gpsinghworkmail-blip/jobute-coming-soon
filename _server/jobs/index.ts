import postgres from "npm:postgres@3.4.5";
import { makeApp } from "./core.js";
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3 });
Deno.serve(makeApp({ sql, env: (k: string) => Deno.env.get(k) }));
