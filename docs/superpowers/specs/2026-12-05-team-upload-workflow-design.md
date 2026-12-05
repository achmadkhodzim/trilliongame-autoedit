# Team, products with many links, and the Upload workflow: design

Date: 2026-12-05. Status: approved.

## Why

The dashboard is moving from one person to a team that works from phones, from anywhere:
talent record takes, uploaders fix edits and post them, admins manage products (and later
samples, in a warehouse feature). Videos are posted to many accounts, each with several
seller links attached, and the owner needs to know what went where:

- which finished videos are ready, who downloaded them and when;
- which video was posted on which platform of its account, with the posted video links;
- which seller links each posted video carried, so links can be spread across videos.

Today a product *is* one Shopee link (its id is Shopee's item id), there are no accounts,
no users, and a download is named `<product>_<n>.mp4`.

## Goals

1. A product is the thing itself ("Lipcream OMG"), with its own id, holding any number of
   Shopee links and TikTok links, each from a seller.
2. Every video has a short, never-reused id (`V0042`) used everywhere, including the
   download file name `<product stem>_V0042.mp4`.
3. Accounts: one account is a pair, one Shopee account plus one TikTok account. Many
   accounts; each video belongs to exactly one account, fixed when the take comes in.
4. Team logins with four roles (owner, admin, uploader, talent).
5. An Upload menu: ready videos per account, download records (who, when), and an upload
   report per platform with the posted video link and the seller links ticked.
6. Link lists with a video count per link, sortable, so the uploader can pick which links
   to attach.

## Non-goals (for now)

- The warehouse / samples feature (WMS). The product design only leaves room for it.
- Telegram intake (phase 3 of the project; talent use the PC or the dashboard for now).
- A talent working for several accounts with an automatic account (accounts come from
  folders, see below).
- Commission or sales tracking per link.
- Public internet hosting (Cloudflare etc.). Remote access is Tailscale only.
- Videos promoting several products (still undecided; a video has one product here).

## Anti-goals (a failure even if it works)

- One video posted to two accounts. The data must not allow a second account on a video.
- Link counts that include videos that were downloaded but never posted.
- Any route, media file or event stream reachable without a login.
- Trusting the request's IP address to decide who someone is (behind `tailscale serve`
  every request arrives from 127.0.0.1).
- Breaking the existing finished edits, their renders, covers and timeline fixes.

## Approaches considered

**Remote access.** Cloudflare Tunnel (public HTTPS on a domain, free, 100 MB upload cap per
request) or Tailscale (private network, every member installs the app; business use needs
the Standard plan, $8 per user per month). **Picked: Tailscale.** Nothing is public, no
upload cap. Hosting setup lives outside the app (`tailscale serve` to the dashboard port).

**Logins.** The dashboard's own usernames and passwords, or Tailscale's identity headers.
**Picked: own logins.** Works on a shared PC (talent may share one), and does not tie the
app to Tailscale.

**Where products live.** Keep product JSON files and put only the new things in SQLite,
or move products and links into SQLite too. **Picked: everything in SQLite**
(`$MEDIA_ROOT/dashboard.sqlite3`, the dashboard's existing database). One place to query
counts and sort; the engine reads and writes the same database.

## The parts, in build order

Each part is built, tested and usable before the next one starts (one plan each).

### Part 1: products with many links, and video ids

**Data (SQLite).**
- `products`: `id` (`P0001`…), `name`, `title` (Shopee page title), `cover_title`,
  `cover_title_source`, `file_name` (typed stem), `ref_photo` (path; photos stay as files
  under `$MEDIA_ROOT/products/`), `note`, `incomplete`, `created`, `updated`.
- `product_links`: `id` (`L0001`…), `product_id`, `platform` (`shopee` | `tiktok`), `url`
  (as pasted; affiliate short links kept), `seller` (shop name or id when known),
  `item_id`, `shop_id` (Shopee, when known), `active`, `created`.
  A Shopee item id belongs to at most one product.
- `jobs.video_id`: `V0001`… given when the job is created, never reused (a counter, like
  the `file_counters` idea, but one global sequence). Width grows past 9999.
- Ids are zero-padded to 4 digits and grow beyond (`V10000`).

**Behaviour.**
- Adding a Shopee link: pasting it on Products either adds it to a chosen product or
  starts a new product (name, photo and cover title read from the link as today). A link
  whose item id is already on a product says which product and is not added twice.
- Adding a TikTok link: stored as pasted, with an optional seller name; the page is not
  read.
- The Chrome extension keeps working: a Shopee page it sends is matched by item id to the
  link, then fills that link's product (name, photo) where empty.
- `run --product <shopee link>` on the engine CLI finds the product owning that link (or
  creates one); `--product P0012` works too. Old item ids in existing job files resolve
  through their link.
- Download file name: `<stem>_<video_id>.mp4`, the stem as today (typed file name, else
  folded product name, else folded job product name). It is computed when downloading;
  the per-stem `_n` counter and `jobs.file_name` are retired.
- Products page: each product shows its Shopee links and TikTok links in two lists. Part 3
  adds counts and sorting to these lists.
- **Move a link** (admin, owner): a link filed under the wrong product can be moved to
  another product. It keeps its id, so the videos already posted with it (Part 3) keep
  counting for it. The link's history moves; the old product's edits stay where they are.
  Merging whole products is not included (user's answer: moving links is what's needed).

**Engine.** `catalog` reads and writes `products` / `product_links` in the same SQLite file
instead of JSON files. The table definitions live in one SQL file in the repo that both the
backend (`db.init`) and the engine (`CREATE TABLE IF NOT EXISTS` on first use) apply, so the
CLI still works alone. Matching, cover titles and file names read from there.

**Migration (once, automatic, on backend start).**
- Each `products/<item_id>.json` becomes a product `P0001`… (in creation order, by file
  time) with one Shopee link carrying its URL, item id and shop id. Typed fields (name,
  cover title, file name, photo) carry over.
- `jobs.product_id` and `jobs.candidates` are rewritten from item ids to product ids.
- The JSON files move to `products/legacy/` (kept, not deleted).
- Every existing job gets a video id in creation order.
- Idempotent: running it again changes nothing.

### Part 2: logins and roles

**Users.** `users`: `id`, `username` (unique, case-insensitive), `display_name`,
`password_hash` (a slow, salted hash such as argon2 or bcrypt), `role`
(`owner` | `admin` | `uploader` | `talent`), `active`, `created`.
`sessions`: random token (stored hashed), `user_id`, `created`, `expires`, `last_seen`.

**Rules.**
- Every `/api` route, media file, preview and event stream needs a valid session, except
  login itself and the static PWA shell. The session is an HttpOnly, SameSite cookie.
  Sessions last 30 days from last use; logging out ends it.
- Failed logins are limited per username (e.g. 5 a minute, then a short lock).
- The first owner is created on the PC with an engine-free backend command
  (`uv run python -m app.users create-owner`), not through a web page (IP checks are not
  trusted, see anti-goals).
- The owner adds, deactivates and resets the passwords of members, and sets roles. One role
  per person.
- The Chrome extension sends a per-user API key (shown on the owner's or admin's profile,
  revocable) instead of a cookie.

**What each role can do.**

| | Owner | Admin | Uploader | Talent |
|---|---|---|---|---|
| Upload raw takes into an account folder | ✓ | | | ✓ |
| See a take's status | all | all | all | own uploads |
| Products and links: add, edit | ✓ | ✓ | | |
| Products and links: view, with counts | ✓ | ✓ | ✓ | |
| Fix edits in the timeline, re-run, choose the cover, mark ready | ✓ | | ✓ | |
| Download, report uploads, tick links | ✓ | | ✓ | |
| Accounts, members, settings, templates, system | ✓ | | | |

The server enforces this; the PWA only hides what a role can't use.

### Part 3: accounts and the Upload workflow

**Accounts.** `accounts`: `id` (`A01`…), `name` ("Akun 1"), `folder` (`akun1`), `studio`
(free text), `shopee_username`, `tiktok_username`, `active`. Creating an account creates
`$MEDIA_ROOT/input/<folder>/`.

- A take's account is the folder it sits in. `jobs.account_id` is set when the job is
  created from it. A take straight in `input/` has no account; the owner sets one.
- Only the owner can change a video's account (for a take filed in the wrong folder), and
  not after anything was reported on it.
- The take list and upload on the dashboard work per account folder. Talent upload into a
  folder they pick.

**Ready.** A video is ready when its edit is done and marked ready (the existing "Ready to
upload" mark), and it has a cover.

**Downloads.** `downloads`: `job_id`, `user_id`, `file_name`, `at`. Every Download press that
serves a file adds a row. Downloading doesn't change a video's state.

**Upload reports.** `posts`: `id`, `job_id`, `platform`, `video_url`, `reported_by`,
`reported_at`, `updated_by`, `updated_at`; unique per (`job_id`, `platform`).
`post_links`: (`post_id`, `link_id`).
- A report is per platform: the posted video link (a Shopee link for Shopee, a TikTok link
  for TikTok, checked by host) and the seller links attached, chosen from that product's
  links on that platform.
- Limits come from settings: Shopee 6; TikTok empty = no limit (official number not found).
- The reporter or the owner can edit or remove a report.
- A video's upload state: ready (no reports), Shopee only, TikTok only, both.

**Link counts.** For each link: number of posts carrying it and the last post time. Sort
by fewest videos (default), most videos, last used, newest added. Shown on the product and
in the report's tick lists.

**Upload menu** (new nav item, for owner and uploaders):

```
Upload      account [All ▾]   state [Ready ▾ | Shopee only | TikTok only | Both]
V0042  Sunsilk Shampoo Pouch  Akun 3  ready                     Download
V0041  Rider Vest             Akun 1  downloaded by Rina 10:12  Download · Report
V0038  HEURA Her              Akun 1  Shopee ✓  TikTok –        Report TikTok
```

The report panel shows, per platform: the video link field and the product's links with
their counts and the sort menu, ticks capped at the limit.

## Constraints

- Windows 11, single PC, NVIDIA GPU; FastAPI + SQLite + Huey; React + Vite PWA; the
  engine is a separate uv project run as a subprocess.
- All paths through `MEDIA_ROOT`. Never read raw media in tooling.
- Dashboard copy in English.
- Everything works over Tailscale with HTTPS from `tailscale serve`, **and** plain HTTP on
  the local Wi-Fi keeps working (`http://<PC>:8000`, server still on 0.0.0.0; the user's
  decision, accepting that passwords and session cookies cross the Wi-Fi unencrypted). The
  session cookie is marked Secure only on HTTPS requests. The Chrome extension keeps
  `http://localhost:8000`.
- Existing tests keep passing; new behaviour comes with tests (engine pytest, backend
  pytest, web `node --test`).

## Calls made after the builder check (author's calls, open to correction)

- **Starting edits:** owner and uploader start edits from takes (the New Edit page, as today)
  and give a product to a job that needs one. Talent only upload takes. The video id is given
  when the job is created, as above.
- **Reported videos:** while a video has any upload report, changing its product and
  deleting it are refused (remove the reports first, owner or reporter). Re-running is
  allowed and keeps the reports; the Upload state comes from the reports, so a posted video
  doesn't go back to Ready when a re-run clears the ready mark.
- **Old download names:** edits that were already downloaded (they have a `download.json`)
  keep their stored `<stem>_<n>` name, since they may have been posted under it. All others,
  and all new edits, use `<stem>_<video_id>`. `jobs.file_name` stays for those old ones only.
- **No account:** a video without an account can't be downloaded or reported from the
  Upload menu; it shows "set an account first". The migration leaves existing jobs without
  an account; the owner sets accounts in bulk from the jobs list.
- **Talent's own takes:** takes uploaded through the dashboard record who uploaded them (a
  small `takes` record: file, account, uploaded_by, at). Takes copied into a folder on the PC
  have no uploader and aren't shown to talent. Talent see each own take's state: waiting,
  editing, done, ready, posted.

## Left to the builder

- Library choices (password hashing, session helpers), table and index details beyond the
  columns named here, and route names.
- How the SQL schema file is shared between backend and engine, as long as there is one
  definition.
- Layout of the Products, Accounts, Members and Upload pages, following the existing
  dashboard style.
- How the PWA handles an expired session (back to login, then back to the page).
```
