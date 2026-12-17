# YO Orbital Calendar — Access Edition 1.1 Alpha

**Status:** isolated test branch. No payment processing, user registration, or external notification system. Do not merge or connect the existing production Worker until the access preview passes live tests.

## Architecture

- Existing calendar UI retained; root and JSON routes run through the Worker. The Worker is configured to execute before all assets, with old data and demo HTML excluded from assets. Calendar data comes exclusively from D1. Cache headers prohibit shared caching.
- Access codes are stored as HMAC hashes with a Worker secret, not plaintext. A reference ID is available for renewal; admins can rotate a lost code without losing time. Generated codes are shown once. Public promo codes are intentionally visible to admins and each redemption generates an individual code.
- First activation starts the purchased term. Renewals extend from the later of the existing expiry and current time. Session tokens are random and stored as hashes; Secure HttpOnly Strict cookies represent browser sessions. Default is 3 sessions, configurable 1–10; the subscriber can revoke individual sessions. Clearing cookies/browser data or losing the code may require admin assistance. A person can share their code; no device fingerprinting is used.
- Admin uses separate secret-based login with expiring sessions, login and activation limits, origin checks, no user identity fields, no card/receipt uploads. Admin manually checks payment outside this system. Confirm any legal/accounting requirements separately.
- Modes: locked/free/maintenance. A separate deployment name is configured. The current main branch and its existing deployment are untouched.

## Preview deployment checklist

1. Create a new D1 database called `yo-orbital-access-preview` in your Cloudflare account. Replace `REPLACE_WITH_D1_DATABASE_ID` in the branch's `wrangler.jsonc` with the actual preview database ID (not a production database).
2. Apply both SQL migrations in order using the D1 migration command (`npx wrangler d1 migrations apply yo-orbital-access-preview --remote`) or the D1 console. Only the existing two public demo records are seeded. For a local test, run `node tests/access.test.mjs` (Node 24; uses SQLite D1 adapter, not Cloudflare runtime).
3. Create a separate Worker on the preview branch, named `yo-orbital-calendar-access-preview`. Use `npx wrangler deploy`, or configure your Git integration to this branch/new Worker only. Deployments must use the Worker configuration, not plain static hosting.
4. Set **both** Worker secrets in Cloudflare: `ADMIN_PASSWORD` (strong unique passphrase, at least 16 characters) and `CODE_SECRET` (random 32+ characters, recommended 64 hex characters). Never commit them or share them in chat. Do not rotate `CODE_SECRET` without a migration plan; it would invalidate code lookups. Set secrets through the dashboard or `npx wrangler secret put ADMIN_PASSWORD` / `npx wrangler secret put CODE_SECRET`. The app fails closed until DB and secrets are available.
5. Open the preview URL + `/admin.html`, sign in, create a free trial code, and test activation on `/access.html`. Verify direct unauthenticated `/data/index.json` returns 403 and protected data responds only in an active browser. Ensure the real site uses HTTPS and no cache/proxy bypasses the Worker. Test all three modes, promo limit, session revocation and expiry.
6. Only after successful live testing import real releases, set locked mode, and consider production cutover. Keep rollback and a D1 backup. Never post any new subscriber-only JSON to public GitHub or Blogger. Existing public records remain publicly retrievable from previous Git history: they cannot retrospectively be made private. Import the published index.json plus all component JSONs through Access Manager. Never upload local full backups, personal notes, private organizer information, or receipts.

## Commands / review

- `node --check src/worker.mjs`
- `node tests/access.test.mjs`
- Protected content routing: the existing calendar fetches `data/index.json` and the referenced relative part URLs, unchanged.
- Local tests cover database triggers, access gating, auth, expiry, renewal, promo claims, session cap, revocation, mode, CSRF and import. These do not prove actual live deployment or every browser behavior. The access system needs an end-to-end test with actual Cloudflare Workers + D1 before paid use.
- Inactive or expired sessions are retained for later renewal until revoked. A perpetual renewal code should be kept safe; administrators can rotate it. No recovery by name or email is possible.
## Confirmed application openings (1.1 Alpha)

- This extension is confined to the Access Edition. The free main branch and existing published calendar file format are unchanged.
- Apply `0003_application_openings.sql` in the existing preview D1 database, or sign in to Access Manager → **Հայտերի իրական մեկնարկի կառավարում → Բացել ծրագրերի ցանկը → Միացնել մոդուլը** once. Both setup routes are idempotent and create only new tables. No new Worker, storage binding, secrets, or paid service is needed. Until setup, the old calendar remains available without the new panel.
- Search the published program, choose its existing round (or recurring month) and year, set the confirmed status, optional official opening/deadline dates, and optional updated URLs. Saving is separate from notification; explicitly tick the notification checkbox and confirm to publish an in-app event. A pending round never triggers a notification. Estimated months do not trigger anything automatically.
- Each program retains its original calendar record and stable program ID. Statuses are independent by program, round and year and survive data imports. A deleted program's statuses and notices are suppressed while it is absent from the current published catalog. If changing round IDs during a later import, review existing statuses.
- The panel shows confirmed open programs (unique program count), current phase labels on program cards, and a notification center for active subscriptions only (admins can preview); free-mode visitors can see confirmed status but not subscriber notices. Read progress is stored per subscription and shared across sessions. No email, phone, push service, or payment details are collected or sent.
- Actual past deadlines are marked as passed and removed from the open list without automatically sending notices. The last 50 notices from 90 days are shown; the unread count covers visible-program notices in that window. Identical notifications for the same phase/year and confirmed state are deduplicated. An explicitly changed date or link can be published again.
- Test before live rollout: `node tests/access.test.mjs`; the test uses SQLite/D1 adapter and sample data, not live subscriptions. Then apply setup and use an isolated test record/account before using real notifications. Do not publish a test notice to actual subscribers.


### Preview setup checkpoint

The preview D1 database ID is now configured in Wrangler. The schema tables and both limit triggers were created manually via the D1 dashboard, so do not reapply the initial migration to that same database. Demo data can be imported from the calendar's current public release through the admin import tool after the Worker is configured. Runtime secrets must still be set in the Worker settings. The production calendar is not affected.
