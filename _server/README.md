# JobUte server code

This is the source of the `jobs` function on Supabase (project "jobute"). Folders that start with `_` are not published on jobute.com.au.

- `jobs/` is the function. Deploying it is a separate step from merging this repo. The deployed `index.ts` loads `jobs/core.js` from this repo at one fixed commit, so to deploy a change: commit, push, then redeploy `index.ts` with the new commit id.
- `migrations/` holds the database changes.
- `test/` runs the whole flow against a local Postgres and a pretend Stripe: `npm i --no-save postgres@3.4.5 && node _server/test/flow.test.mjs`. Set `PGURL` to an empty local database.

## Card payments for the 10% fee

- Off by default. `settings.card_fees` turns it on for real jobs. Test jobs (`is_test`) use it as soon as `STRIPE_TEST_KEY` is set.
- Secrets live in Supabase only: `STRIPE_KEY` (live) and `STRIPE_TEST_KEY` (sandbox). A live key is never used for a test job, or the reverse.
- To turn it off: `update settings set card_fees=false`. Fees already started still finish, and new wins go back to being invoiced by hand.

The fee is 10% of the quote (at most $650) plus 10% GST, so at most $715. `fees.cents` is the total including GST. Each charge sends a tax invoice and each refund an adjustment note.

Fee states: `pending` (charge started, no clear answer yet), `due` (card declined, tradie has to pay), `paid`, `refund_asked`, `refunded`, `cancelled` (homeowner picked someone else before it was paid). Contact details are shared only once the fee is paid.

## Book now

**Live and test copies.** The function `book` runs live, with the schema and private bucket `book` (also run `book/live.sql`). Here it uses only the live key `BOOK_STRIPE_KEY`, really sends the `outbox` emails, and refuses `practice`, `skip`, `pretend` and `samples`. Customers can book only when `settings.is_open` is true, Stripe is connected and a price is set. GS opens and closes it on the admin page. A database timer calls `tick` every 5 minutes. The pages use the live copy on jobute.com.au and the test copy everywhere else.

**The rest of this section describes the test copy unless it says otherwise.**

- `book/` is the function `book-test`. It uses its own database schema, `booktest`, and a private photo bucket of the same name. The job board's tables are never touched.
- Database: run `book/schema.sql`, `book/stage2.sql`, then `book/stage3.sql`, with `search_path` set to the schema.
- Status of a booking: unpaid, booked (finding a tradie), unfilled (nobody took it), taken, done (48 hours running), paying, complete, refunding, cancelled, refunded.
- `can_take()` in the database is the only rule for who can be offered or accept a job: approved, confirmed email, payouts ready, right job and area, current ABN and ID checks, and at least $5 million insurance that is still current on the job day. StillForm's own ABN is refused.
- Time-based steps (4 hours with no taker, 48-hour payout, refund if the customer doesn't choose) run in `sweep()`. In the test copy it runs when someone opens a page. Before launch, something must call the `tick` action every few minutes.
- Money: the customer pays JobUte's Stripe account, then a transfer sends the price less the fee to the tradie's own connected Stripe account. Key: `BOOK_STRIPE_TEST_KEY`, or `STRIPE_TEST_KEY` if that isn't set. Without Connect switched on, tradie payments are practice ones.
- Repeat mowing (`plans`): an email 5 days before each visit, then the saved card is charged 3 days before, at least a day after that email. One visit at a time. Two failed cards in a row stop it. This runs inside `tick`, so the timer must be on before launch.
- The customer's usual tradie gets the first 2 of the 4 hours. Ratings need a finished job, one each, and can only be hidden with a reason.
- `book.html`, `book.js`, `book-tradie.html`, `book-tradie.js`, `book-admin.html`, `book-admin.js`, `book-api.js` and `book.css` are its pages. They are public.
- Without the private code from `settings.code`, every booking step answers "Book now isn't open yet".
- Customer and tradie emails go to the `outbox` table and are never sent. The only email sent is the admin sign-in link, to JobUte's own address.
- Payments are practice ones until `STRIPE_TEST_KEY` is saved, then Stripe's test card page. A live key is ignored.
- Tests: `npm i --no-save postgres@3.4.5 && PGURL=... node --test _server/book/test/book.test.mjs`. They wipe the `booktest` schema of that local database.
