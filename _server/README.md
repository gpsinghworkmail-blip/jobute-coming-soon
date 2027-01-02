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

## Book now (test only)

- `book/` is the function `book-test`. It uses its own database schema, `booktest`, and a private photo bucket of the same name. The job board's tables are never touched.
- `book.html`, `book.js`, `book-admin.html`, `book-admin.js`, `book-api.js` and `book.css` are its pages. Merging them to main makes them public, so wait for GS's go.
- Without the private code from `settings.code`, every booking step answers "Book now isn't open yet".
- Customer and tradie emails go to the `outbox` table and are never sent. The only email sent is the admin sign-in link, to JobUte's own address.
- Payments are practice ones until `STRIPE_TEST_KEY` is saved, then Stripe's test card page. A live key is ignored.
- Tests: `npm i --no-save postgres@3.4.5 && PGURL=... node --test _server/book/test/book.test.mjs`. They wipe the `booktest` schema of that local database.
