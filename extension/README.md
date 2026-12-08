# autoeditaff Shopee helper (Chrome extension)

Fills product names and photos in the local app for products added from links that carry
neither (e.g. `s.shopee.co.id` affiliate short links). Shopee product pages only load in a
logged-in browser, so this runs in your own Chrome.

## Install (once)

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → pick this `extension/` folder.
3. Keep Chrome open and logged in to Shopee. The app must be running (default
   `http://localhost:8000`; change it in the popup, e.g. for a LAN address) for name/photo
   filling and for research **Simpan**; the research numbers on search cards and the offer
   reading work without it.

4. Paste your extension key in the popup (**Extension key**, under the app address) and press
   **Save**. Only owner and admin members have one: on the dashboard open **Your account**
   (the owner can also use **Members**) and under **Extension key** press **Make a key**. It is
   shown once, so copy it right away. Without a valid key the icon shows `!` and the popup
   says to add it.

After editing these files, press the reload icon on the extension's card, then reload any Shopee
tab that was already open: its old copy of the helper can no longer reach the new one (the research
panel then says *Helper dimuat ulang* with a **Muat ulang halaman** button). The popup uses the dashboard's look (Material 3, Navy with gold) and follows Chrome's light or dark setting; the font is Roboto Flex, bundled in `fonts/` under the SIL Open Font License.

## What it does

- Every 30 s it asks the app (`GET /api/shopee/pending`) for one product that needs a name or
  photo, opens `https://shopee.co.id/product/<shop>/<item>` in a background tab (never your
  affiliate link), reads the name and main photo from the product data the page loads anyway
  (`page-hook.js`; falls back to the page title and `og:image`), posts them to
  `POST /api/shopee/product`. One page at a time, all in one working tab: product pages and offer
  pages reuse it, and it closes once nothing is left. After each page it waits a random time in
  the range set in the popup (**Wait between pages**, default 10 to 20 s) before the next.
- A login or check page (`/verify/…`, `/buyer/login`) stops it: the tab stays open, the icon
  shows `!` and a Chrome notification says Shopee needs you (click it to open the tab). Finish it
  in that tab (or the popup's **Show waiting tab**); if the product page then loads, it carries
  on by itself, otherwise press **Resume**.
- A page that gives no data in 45 s stops it the same way: Shopee sometimes draws its check
  (captcha) on the page itself without changing the address. The tab is never refreshed or sent
  to the next item while it waits. If there is no check, **Resume** skips that page.
- Shopee can also show its check a moment after the page gave its data. So each product page's
  tab is kept 5 s after its data before it is closed or sent to the next item, and before any tab
  is closed, reused or another opened, the helper looks at all its tabs: one on a check page holds
  the run. When you finish the check (the tab leaves the check page) it goes on by itself;
  **Resume** goes on without waiting.
- A product whose page gives no data 3 times is skipped (**Try again** on the Products page).
- **Open all now** in the popup goes through the whole list right away in one tab, with the
  same wait between pages; **Stop** (or closing that tab) ends it. Every page opens in the background: the
  helper never pulls you away from the tab you are in.
- To add many Shopee links at once, paste them on the dashboard's Products page; the helper
  then fills the ones that still need a name or photo.
- **Add this product** in the popup adds the Shopee product page you are looking at.
- **Update data** on a product's page in the dashboard (Seller links) queues its Shopee links
  again (or one link, with the ↻ button on its row): the helper opens each product page as
  above, saves its numbers, and reads its offer page for the commission.
- Saved Shopee links are always stored as `shopee.co.id/product/<shop>/<item>` once both ids
  are known; a pasted affiliate short link is only used to find them.

It never solves captchas and never clicks anything on Shopee.

## Product page panel

On a Shopee product page (`…-i.<shop>.<item>`, `/product/<shop>/<item>`) a panel under the
buy buttons shows what the page and `item/get` say about the item: **Informasi dasar** (price,
rating, likes, location, listed date, brand, category), **Penjualan** (sold per month, sold in
total, revenue per month, stock, discount), **Affiliate** (commission and creators, once its offer
page was read) and **Toko** (followers, products, since when, official shop). **Sembunyikan**
folds it to its header line (on every product page) until you press **Tampilkan**.

- It sits in the info column next to the photos, right after the buy buttons (*Beli Sekarang*,
  *Beli Dengan Voucher*); with no buy button, at the end of that column. It shows as soon as the
  page opens; if the page's product data was not caught after 10 s it says to reload the page.
- The page's own answer (`/api/v4/pdp/get_pc`) has only rounded sold text (*10RB+*). For the
  exact monthly and total sold the helper asks `/api/v4/item/get` once for that item, about
  1.5 s after the page's answer, through the page's own fetch. Not when another extension's
  `item/get` answer for it already came by, not on a login or check page, and after any refused
  answer none for 30 minutes in that tab (the panel says so). No retries, no reloads.
- **Simpan ke app**: make a new product from it, or search your products and add it to one.
  **Perbarui di app** (the item is already saved) sends the numbers again; **Buka di app** opens
  its product page in the dashboard.
- **Baca komisi** reads its offer page in the offer tab; **Halaman offer** opens it yourself.
  Either way the commission shows in the panel and, when the item is saved in the app, goes
  there too.
- Only the fields listed are taken from the page's answer; your Shopee account data in it
  (address, birth date and so on) is never read or sent.

## Product research

On Shopee search pages (`shopee.co.id/search?...`) the helper reads the search results Shopee
already loads and puts the numbers right in each product card, under the photo, one per line:
the shop's name, sold per month, revenue per month, sold in total, likes, commission (% and
rupiah per sale) and creators once the offer page was read, location and how long ago it was
listed. **Pilih** on a card puts it in the research table, ticked (the button then reads **Di tabel**;
press it again to take the item out); **Offer** opens its affiliate offer page in a new tab.
The look follows the old tgtools collector (orange), with icons from Lucide (ISC licence, the
set the dashboard uses), drawn inline from `research/icons.js`.

- On a shop page (`shopee.co.id/<shop username>`, `/shop/<id>` or `/shop/<id>/search`) a
  **Riset toko ini** button (bottom left) opens the same shop as a search page,
  `shopee.co.id/search?shop=<id>`, where the cards and the panel work. For a username address
  the shop id comes from the shop answers the page loads (`/api/v4/shop/get_shop_base_v2` carries
  the username; a later `get_shop_tab` for the same shop has none and keeps it).
- On a category page (`shopee.co.id/<name>-cat.<id>[.<id>...]`) a **Riset kategori ini** button
  (bottom left) opens the same category sorted by sales, `?page=0&sortBy=sales`. Shopee loads a
  sorted category through the same `search_items` answer as a search, so there (and with any
  other `sortBy`) the cards and the panel work as on `/search`.
- The **Riset** button (bottom right) opens the research panel: the items you put in the table
  (with **Pilih** or **Ambil semua**; other items seen only feed the numbers on their cards), their numbers,
  and the offer progress. **Stop** ends the offer reading; a Shopee login or check page pauses
  it until you finish it: if the offer page then loads, it carries on by itself, otherwise press
  **Lanjutkan** in the panel (the same as **Resume** in the popup).
- The box in the table's header ticks every item in the table, or unticks them all once all are
  ticked (it only ticks; nothing is read until **Baca komisi**). An unticked item stays in the
  table; ✕ at the end of a row takes it out.
- **Baca komisi (N)** reads the affiliate offer page (creators, commission in rupiah and in %)
  of every ticked item, one page at a time in one tab, a few seconds apart. N counts the ticked
  items not read in the last 24 hours and not already queued.
- **Ambil semua** puts every item on the current results page in the table, ticked, and reads their offers (items
  read in the last 24 hours are skipped).
- **Simpan** sends the ticked items to the app (needs the app and your extension key). Per item
  choose **Produk baru** (a new product is made from it) or **Produk yang ada** (search your
  products and pick one; each hit shows its photo from Shopee, id, how many links it has and its
  Shopee title, and picking one closes the list: **Ganti** opens the search again). Items already linked to a product just get their numbers updated.
  To put several items into ONE product (a search for one product shows many sellers of it),
  check them (or **Pilih semua** at the top) and choose where the checked ones go: **Produk yang
  ada** (one search for all of them) or **1 produk baru** (the first checked item is made into
  the product, with its name and photo; the app then links the others to it, or fails them with
  it). Unchecked items keep their own choice.
  When nothing failed, the dialog closes by itself; new products are then followed in the panel's
  status line (and on the closed panel's button), *Membuat produk baru 2 / 7*, until all are made.
  A saved item gets a ✓ in the panel's **Saved** column and is unticked. A **Produk baru** item
  is first queued while the app makes the product; its ✓ appears once the product is made, even
  if you closed the dialog (the helper checks about once a minute while any are queued). An item
  that failed stays ticked so you can try again. An item whose offer is still queued or being
  read shows *Komisi belum dibaca* and is left out of that save (it stays ticked); save it again
  once it is read. Reading an item again after its save (a new search or offer) clears its ✓.
- **Hapus semua** empties the table and stops the offer reading; the cards keep their numbers.
- **Update data** on the dashboard's Products page reads, for every saved Shopee link still
  missing them (or, with products selected, for all their links again), the offer page
  (commission, creators) and the product page (sales, price, rating, photo). The helper takes
  that list on its next check of the app (within 30 s) and goes item by item: the product page,
  then that item's offer page, then the next product page (the app hands out an item's offer
  once its product page is read, or failed). It sends each result to the app. The Products page shows both in the Chrome helper card. **Stop** in
  the panel or the popup stops the offer pages.

Each item stays in the list for 3 days after it was last seen or read, then drops out by
itself. Every affiliate offer page you open, by hand or through the helper, is kept the same
way, so the product page panel and the search cards show its commission without opening it
again. Search numbers stay in this browser (`chrome.storage.local`) until you press **Simpan**;
an offer read for an item already saved in the app is also sent to the app, which keeps it with
that product's link (the app ignores items it does not have). Like the rest of the helper, it never solves captchas and never clicks
anything on Shopee: it only reads what the pages load and opens offer pages you asked for.
