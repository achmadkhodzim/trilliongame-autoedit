# Download with the cover inside, named from the product

Short design (a small change). Agreed in conversation on 2026-12-05.

## Why

Posting a finished edit today takes two downloads: the video and the chosen cover, both named by
job id (`20261204-215501-img-6340.mp4`). The user wants one file per edit that already carries
its cover, under a name that says which product it is, so posting to TikTok / Shopee is one
download and one upload. This also prepares the upload workflow (planned next), which will track
these files by name.

## Goals

- One **Download** button on the job page gives one `.mp4` with the chosen cover inside.
- The cover is the video's **first frame**: TikTok and Shopee take a frame of the video as the
  cover (the first by default), so the right cover is there without uploading an image.
- The file is named `<file name>_<n>.mp4`, e.g. `shampoosunsilkpouch_1.mp4`.

## Non-goals

- No change to the render, the output folder or the Files page: the plain render stays as it is
  (they keep job-id names and no cover frame; the user picked this).
- No cover art metadata (platforms ignore it).
- The upload workflow (ready list, download tracking, upload links) is a separate design.

## Anti-goals

- A posted file's name must never be reused for another video (numbers are never handed out twice).
- Changing the cover or re-rendering must never serve a stale download.

## Decisions (the user's)

- Cover as the first frame (not file cover art).
- Each product gets its own editable **file name**, filled in automatically from the product's
  short name, editable on the Products page without changing the product name.
- The download file is **built on download and kept** (approach A below).

## Approaches considered

- **A. Built on download, kept (picked).** The first Download builds the file (a few seconds of
  NVENC encode), keeps it in the job's work dir, rebuilds only when the render or the chosen cover
  changes. Cheapest; no queue; nothing old to migrate. Cost: the output folder keeps plain files.
- **B. A last pipeline step.** Every copy of the video (download, Files, output folder) is the
  final file. Cost: a cover change queues a short job; old edits keep old names until re-run.
- **C. Join without re-encoding (dropped).** Fast, but stream-copy concat breaks when the cover
  segment and the render differ in any encoder parameter.

## The design

**File name per product.** New field `file_name` on the catalog entry. Default, when empty:
the product's short `name` folded to ASCII (accents dropped), lowercased, everything but `a-z0-9`
removed, at most 40 characters ("Rider Vest - Singlet Pria" → `ridervestsingletpria`). On save the
same folding applies, so the field only ever holds `a-z0-9` (empty means "use the default").
Products page: a "File name" field under the name, showing the result, e.g.
"Downloads as ridervestsingletpria_1.mp4".

**Numbers.** Each edit gets `file_no` (new jobs column) the first time it finishes (status `done`)
with no number yet. Numbers come from a per-product counter stored in the DB (new table, key = the
product id, or for an edit with no catalog product the folded `product_name`), so a deleted edit's
number is never reused. Re-renders keep the number. Switching an edit to another product gives it
the next number of the new product. Existing finished edits are numbered once at migration, per
product in `finished` order. An edit with no product at all is named by its job id.

**Building the file** (engine owns the FFmpeg work, per the project's split; the backend calls it):
- Input: the job's render output and its chosen cover JPEG (`thumbnails[chosen_thumb]`).
- Output: the cover scaled/padded to the render's size for **3 frames at the render's fps**, with
  silence, then the render. One NVENC encode using the template's export settings (same codec,
  preset, cq, max bitrate as the render), audio re-encoded with the render's audio settings.
- Kept as `work/<job>/download.mp4` with `download.json` recording what it was built from (output
  path + mtime, cover path + mtime). If any of those differ, it is rebuilt.
- One build at a time per job; a second request waits for the first.

**API.** `POST /api/jobs/{id}/download` builds (or reuses) the file and returns
`{ "name": "ridervestsingletpria_3.mp4", "url": "/api/jobs/{id}/download-file" }`.
`GET /api/jobs/{id}/download-file` serves it with that name (Content-Disposition attachment).
409 if the edit has no output or no cover yet.

**Job page.** The "Video" and "Thumbnail" download buttons become one **Download** button. It
shows a spinner while the file is built, then starts the browser download. The cover picker stays
(it decides which cover goes in).

## Refinement made while planning

To keep "a name is never handed out twice" even when two products end up with the same file
name, the counter is keyed by the **file-name stem**, not the product id, and each edit stores its
whole name (e.g. `ridervestsingletpria_3`) once it is given. Editing a product's file name renames
only its edits that were **never downloaded**; downloaded ones keep their name.

## Left to the builder

- Exact table and column names, the migration code, and where the folding helper lives.
- The FFmpeg filter graph, as long as the first 3 frames are exactly the cover and A/V stay in sync.
- How the page triggers the browser download after the POST (e.g. a temporary link click).
