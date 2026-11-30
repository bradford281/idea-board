# Community Idea Board (prototype)

A small, free-to-run board where residents suggest changes for the city and vote on the ideas they support. Moderators approve posts, merge duplicates and post status updates.

Built on **Cloudflare Workers + D1 (SQLite) + static HTML/JS**. There's no framework, no build step and no server to manage.

## What it does

**Residents**
- Browse ideas without an account. Sort by Top/New, search, and filter by category or status.
- Sign in with an emailed one-time link (no passwords) to vote or submit.
- One vote per person per idea. Click again to remove the vote.
- While typing a new idea, the board shows similar existing ideas so people can vote instead of posting a duplicate.
- New ideas wait for moderator approval. Limit: 5 submissions per person per day.

**Moderators** (emails listed in `ADMIN_EMAILS`)
- See a pending queue, then approve or hide posts.
- Merge a duplicate into the idea being kept. Votes move over, and anyone who voted for both is counted once.
- Set the public status: Open → Under review → Brought to council → Done / Declined.

## Run it locally

Requires Node 18+.

```
npm install
cp .dev.vars.example .dev.vars   # local settings (git-ignored)
npm run db:init                  # creates the local database and loads sample ideas
npm run dev                      # http://localhost:8787
```

`.dev.vars` turns on `DEV_MODE`, which shows the sign-in link on screen instead of emailing it. It also uses Cloudflare's always-pass Turnstile test keys. To try the moderator view, sign in as `moderator@example.org`.

> **Windows note:** if `db:init` fails with `SQLITE_CANTOPEN`, the project folder path is too long. Move the project to a shorter path such as `C:\dev\idea-board`, or add `--persist-to C:\dev\ib-state` to both the `wrangler d1 execute` and `wrangler dev` commands.

## Deploy (free tier)

1. Create a free Cloudflare account, then run `npx wrangler login`.
2. `npx wrangler d1 create idea-board` and paste the printed `database_id` into `wrangler.toml`.
3. Create the tables. Do **not** load `seed.sql` in production:
   `npx wrangler d1 execute idea-board --remote --file=migrations/0001_schema.sql`
4. In `wrangler.toml`, keep `DEV_MODE = "false"` and set `EMAIL_FROM` to an address on a domain you've verified in Resend.
5. `npm run deploy`. The first time, Cloudflare asks you to pick a `workers.dev` subdomain.
6. Store the secrets. Each command prompts for the value, which never goes into the repo:
   - `npx wrangler secret put ADMIN_EMAILS`: moderator emails, comma-separated
   - `npx wrangler secret put RESEND_API_KEY`: from [Resend](https://resend.com) (free tier available)
7. Link to the `*.workers.dev` URL from the HPCAN site, or attach a custom domain like `ideas.example.org` in the Cloudflare dashboard.

### Changing moderators

Run `npx wrangler secret put ADMIN_EMAILS` and enter the full new list. It replaces the old one and takes effect right away. No redeploy is needed.

### Bot protection (Turnstile)

1. In the Cloudflare dashboard, open **Turnstile** and click **Add widget**. Choose mode **Managed** and add the site's hostname, for example `community-idea-board.hpcan.workers.dev`.
2. Put the **site key** (public) in `wrangler.toml` as `TURNSTILE_SITE_KEY`.
3. `npx wrangler secret put TURNSTILE_SECRET_KEY` and paste the **secret key**.
4. `npm run deploy`.

If `TURNSTILE_SITE_KEY` is empty, the check is off.

## Before a real launch

- **Privacy note:** a short page explaining that emails are stored only to enforce one vote per person, are never shown publicly, and can be deleted on request.
- **Accessibility pass:** test with a screen reader and keyboard only.
- **Ownership:** keep this in a GitHub repo under an HPCAN org account, with at least two people who have access to the repo and the Cloudflare account.
- **Moderation plan:** decide who checks the queue and how often (weekly is fine to start).

## Files

| Path | What it is |
|---|---|
| `src/worker.js` | The whole API: sign-in, ideas, votes, moderation |
| `public/` | The web page (`index.html`, `app.js`, `styles.css`) |
| `migrations/0001_schema.sql` | Database tables |
| `migrations/seed.sql` | Sample data for local testing only |
| `wrangler.toml` | Cloudflare config and settings |
