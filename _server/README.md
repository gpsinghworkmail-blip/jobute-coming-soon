# JobUte server code

This is the source of the `jobs` function on Supabase (project "jobute"). Folders that start with `_` are not published on jobute.com.au.

- `jobs/` is the function. Deploying it is a separate step from merging this repo. The deployed `index.ts` loads `jobs/core.js` from this repo at one fixed commit, so to deploy a change: commit, push, then redeploy `index.ts` with the new commit id.
- `migrations/` holds the database changes.
- `test/` runs the whole flow against a local Postgres and a pretend Stripe: `npm i --no-save postgres@3.4.5 && node _server/test/flow.test.mjs`. Set `PGURL` to an empty local database.

## Card payments for the 10% fee

- Off by default. `settings.card_fees` turns it on for real jobs. Test jobs (`is_test`) use it as soon as `STRIPE_TEST_KEY` is set.
- Secrets live in Supabase only: `STRIPE_KEY` (live) and `STRIPE_TEST_KEY` (sandbox). A live key is never used for a test job, or the reverse.
- To turn it off: `update settings set card_fees=false`. Fees already started still finish, and new wins go back to being invoiced by hand.

Fee states: `pending` (charge started, no clear answer yet), `due` (card declined, tradie has to pay), `paid`, `refund_asked`, `refunded`, `cancelled` (homeowner picked someone else before it was paid). Contact details are shared only once the fee is paid.
