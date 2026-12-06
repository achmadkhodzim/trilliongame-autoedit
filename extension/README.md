# autoeditaff Shopee helper (Chrome extension)

Fills product names and photos in the local app for products added from links that carry
neither (e.g. `s.shopee.co.id` affiliate short links). Shopee product pages only load in a
logged-in browser, so this runs in your own Chrome.

## Install (once)

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → pick this `extension/` folder.
3. Keep Chrome open and logged in to Shopee. The app must be running (default
   `http://localhost:8000`; change it in the popup, e.g. for a LAN address).

4. Paste your extension key in the popup (**Extension key**, under the app address) and press
   **Save**. Only owner and admin members have one: on the dashboard open **Your account**
   (the owner can also use **Members**) and under **Extension key** press **Make a key**. It is
   shown once, so copy it right away. Without a valid key the icon shows `!` and the popup
   says to add it.

After editing these files, press the reload icon on the extension's card. The popup uses the dashboard's look (Material 3, Navy with gold) and follows Chrome's light or dark setting; the font is Roboto Flex, bundled in `fonts/` under the SIL Open Font License.

## What it does

- Every 30 s it asks the app (`GET /api/shopee/pending`) for one product that needs a name or
  photo, opens `https://shopee.co.id/product/<shop>/<item>` in a background tab (never your
  affiliate link), reads the name and main photo from the product data the page loads anyway
  (`page-hook.js`; falls back to the page title and `og:image`), posts them to
  `POST /api/shopee/product`, and closes the tab. One page at a time, about 2 a minute.
- A login or check page (`/verify/…`, `/buyer/login`) stops it: the tab stays open, the icon
  shows `!`. Finish it in that tab (the popup's **Show waiting tab**); if the product page then
  loads, it carries on by itself, otherwise press **Resume**.
- A product whose page gives no data 3 times is skipped (**Try again** on the Products page).
- **Open all now** in the popup goes through the whole list right away in one visible tab,
  a few seconds apart, so you can watch; **Stop** (or closing that tab) ends it.
- **Paste links** in the popup (one per line or several at once): the app adds them one by one
  (short links are resolved there), and with *Open them right after* ticked the popup then
  runs **Open all now** for the ones that still need a name or photo.
- **Add this product** in the popup adds the Shopee product page you are looking at.

It never solves captchas and never clicks anything on Shopee.
