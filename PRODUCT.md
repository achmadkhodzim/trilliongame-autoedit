# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two groups use AutoEdit about equally, every day:

- **The owner**, on the PC: brings in takes, runs and reviews edits, fixes the ones that need it, manages products, accounts, templates and the team.
- **Uploaders**, on phones, from anywhere: download ready videos, post them to Shopee and TikTok, and report each post with its video link and the seller links it carried.

Other roles: **admins** manage products and seller links. **Talent** record the takes; in the app they see their own takes.

## Product Purpose

AutoEdit turns raw one-take affiliate videos, filmed on an iPhone in Indonesian, into finished vertical videos ready to post. It also tracks each video from take to post.

Success means all three of these:

- **More videos per day:** many takes in and many posts out, with little manual editing time.
- **Post without touching:** an edit is good enough to post as it comes out, with no CapCut fixes.
- **Know what went where:** for every video, which account and platform it was posted to, which seller links it carried, and who downloaded and posted it.

## Positioning

The edit runs entirely on the owner's own PC, built for one format: an Indonesian affiliate talent talking through a product in one take. Within that format it does the work an editor would do:

- removes retakes, restarts, repeated words, bloopers and dead air;
- adds a hook, zoom punch-ins, captions, music and an end card;
- makes covers with the talent's end pose.

The edit never reorders the take. The same app then tracks posting across a team and many store accounts.

## Operating Context

- **Takes:** one-take iPhone HEVC videos, 1080×1920. Each is filed into an account's folder; each account is a pair of one Shopee account and one TikTok account.
- **The edit:** each take becomes a job:
  - transcribe, cut, detect the product, hook, edit decision list, captions, NVENC render, thumbnails, cover;
  - the owner reviews it, can fix it on a timeline or with a redo note, and marks it ready.
- **Video ids:** each video gets a short id (e.g. `V0042`) used everywhere, including its download name `<product>_<video id>.mp4`.
- **Products:** one product holds any number of Shopee and TikTok seller links. Product names and photos come from Shopee pages through a Chrome helper extension.
- **Posting:** uploaders download the ready video with its cover inside, post it, and report the posted video link and the seller links they attached (by default up to 6 Shopee seller links per post, no limit on TikTok; the owner can change the limits).
- **Where it runs:** on one Windows PC with an NVIDIA GPU. The team reaches it over Tailscale, mostly as a phone PWA.

## Capabilities and Constraints

- **Takes and edits:**
  - Never reorder the talent's scenes.
  - Transcripts and captions are Indonesian.
  - Heavy work stays local (faster-whisper, Ollama, Grounding DINO, SigLIP, FFmpeg). Media is never sent to cloud services.
- **Logins and access:**
  - Four roles (owner, admin, uploader, talent); what each sees depends on its role.
  - Remote access is Tailscale only, with no public hosting.
  - Each Chrome helper is tied to a person by an extension key.
- **Covers:** one fixed cover template (a framed photo with the product's cover title and a tagline from the video); more templates are planned. Cover 1 is the talent's pose after the speech ends, when the product shows there.
- **Language:** the UI is English today. Decided: English and Indonesian, with each person choosing their own. Not built yet.
- **Not built yet:**
  - Telegram intake (planned);
  - warehouse and samples;
  - commission or sales tracking per link.

## Evidence on Hand

- **Reference edit:** `media/reference/heuraher.mp4`, a CapCut edit of take IMG_6176 (91 s raw to 56.6 s), and its cover `media/reference/heuraher-Cover.jpg`.
- **Real data:** 34 real takes with finished jobs in `media/work`, and the real products in the dashboard database.
- **Absent, never to be invented:** testimonials, customer names, sales figures, view or conversion numbers.

## Product Principles

1. **The take's order is sacred.** Cut and polish, never rearrange.
2. **Postable as it comes out.** Manual fixing is the exception, and when it's needed it should take seconds, not a trip to another editor.
3. **One id from take to post.** Every video can be traced to its account, platform, seller links and the people who handled it.
4. **Local and private.** Media and edits stay on the owner's machine.
5. **Same job on PC and phone.** The owner's review work and an uploader's posting work each fit the screen they are done on.
