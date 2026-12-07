# Accounts per member, and the active account

Date: 2026-12-07. Status: approved in conversation; written-doc check done (calls below).

## Why

The team posts from several TikTok / Shopee accounts (each account has its own take folder under
`MEDIA_ROOT/input/<account folder>/`). Today every member sees every account's videos, and the
account filter is chosen separately on Jobs and on Upload. The owner wants:

- to assign which accounts each member may hold, so a member only sees and works on those
  accounts' videos;
- one "active account" picker for the whole dashboard, so every page shows the numbers of the
  account being worked on, or of all the member's accounts at once.

## Goals

1. Owner assigns accounts per member (roles admin, uploader, talent) on the Members page.
2. A member sees and acts only on videos of their accounts, on every page and every route.
   The server enforces it: a direct link or API call to another account's video is refused.
3. One active-account picker in the sidebar (top bar on phones): the member's accounts plus
   "All my accounts". It is the last choice, saved per login, restored on any device.
4. Every account-aware page follows the picker: Jobs, Upload, Dashboard, Files (takes),
   product video counts and the seller-link "Posted by" counts on Products / Product detail.

## Non-goals

- No per-account product catalog: products and seller links stay shared by all accounts.
  Only the numbers about videos and posts follow the account.
- No change to what each role may do (access.py rules stay); accounts are a second filter on top.
- No Telegram changes.

## Anti-goals

- A member losing access to their work the day this ships.
- An account filter that only hides rows in the browser while the API still serves them.
- Two account choices that can disagree (the sidebar and a page filter).

## Decisions (made with the owner)

- Owner always sees every account; the picker lists all accounts for the owner.
- Admin is restricted per account like uploader and talent.
- On first start after this ships, every existing non-owner member gets every existing account
  (nothing changes until the owner trims it). New members start with no accounts.
- Videos with no account yet are visible to the owner, and to admins who hold at least one
  account (admins are the ones who set a video's account). Uploaders and talent do not see them.
- The picker is the last choice: it is saved on the user (like `language`) and restored at login.
  It can be changed any time, only among the member's accounts or "All my accounts".
- Jobs and Upload keep their account dropdown, but it is the same value as the sidebar picker:
  changing either changes both.
- A new account created by the owner is not given to anyone automatically.

## Calls made after the written-doc check (the owner can overturn any)

- **Moving a video's account** (`PUT /api/jobs/{jid}/account`): an admin may only move a video
  to an account they hold, or set one on a no-account video; only the owner may clear it back to
  "none". (Moving a video with reports is already refused.)
- **Which account a post belongs to**: post counts, `by_account` and "Posted by" use
  `posts.account_id` (the account it was posted from). Whether a video is visible uses
  `jobs.account_id`. They only differ for old data, since a video with reports cannot move.
- **New takes**: uploading takes asks for an account, defaulting to the active account. Only the
  owner and admins may upload straight into `input/` (no account). Talent and uploaders must
  pick one of their accounts (talent already must pick one today).
- **No-account videos in "All my accounts"**: for the owner and admins they appear in lists and
  count in numbers. The Jobs and Upload account dropdowns get a "No account" choice for them
  (a page-level filter value; the sidebar picker stays accounts + "All my accounts").
- **Events and notifications**: filtered at read time by the job's account (joined from the
  job); events with no job (or a `new_takes` with no account) go to the owner and admins only.
  No backfill of stored events.
- **Revoking an account**: a member whose active account is removed falls back to "All my
  accounts". Inactive accounts are not offered in the picker or for new takes, but members who
  hold them still see their old videos under "All my accounts".
- **Files and media**: every route that serves job files (video, thumbs, frames, downloads,
  previews) or take files (`/api/files*`, `/api/inputs`) goes through the same check. The only
  static mount is the web app's own `/assets`, which holds no job data. There is no Telegram yet.

## The report dialog's same-account warning

Unchanged: "<account> already used this link in N other videos" counts for the account of the
video being reported (the account it is posted from), whatever the picker says. The "Posted by"
line lists only accounts the viewer holds (owner: all).

## Shape (builder decides details)

- Storage: a `user_accounts (user_id, account_id)` table; `users.active_account` (NULL = all mine).
- One server helper gives "the accounts this user may see" (owner: all, plus no-account videos;
  admin with ≥1 account: theirs plus no-account videos; others: theirs). Every route that lists,
  opens, changes, downloads or reports a job, every count over jobs/posts (dashboard, product
  video counts, link `by_account`, upload list, events feed about jobs), the input/take lists and
  Files under account folders go through it. A refused single item answers 404 (not 403), so
  hidden videos are not confirmed to exist.
- `GET /api/me` carries the user's accounts and active account; `PUT /api/me/active-account`
  sets it (must be one of theirs, or null).
- Members page: owner ticks accounts per member.
- Web: the picker in the sidebar / phone top bar; pages read the active account from `me`
  instead of their own state; Jobs/Upload dropdowns write it back.

## Left to the builder

- The exact list of routes (main.py has ~110) and how the helper is threaded through them.
- How the events feed and notifications are filtered.
- Whether `jobs` queries filter in SQL or after loading (SQL preferred where lists are large).
- Tests: per-role visibility, 404 on another account's job, migration grant, picker validation.
