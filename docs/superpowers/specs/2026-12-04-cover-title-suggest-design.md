# Suggested cover title — design

Date: 2026-12-04. Status: approved in chat ("acc gas").

## Why

Shopee titles are long SEO strings ("Tumbler Stainless 1 Liter Termos Air Panas Dingin ...
Kekinian"), and the cover title used to default to the full product name ("HEURA Way Back
Home Extrait de Parfum"), which is too long for the stacked cover title. The user wants a
short, recognisable title for any category, not only perfume.

## Formula

Brand + product name. When there is no real brand or the product name is generic, use
product type + one key spec (capacity, size, count). Add a product-type abbreviation only
when buyers know it (EDP, EDT, EDC); "Extrait de Parfum" has none and is left out.

| Source | Title |
|---|---|
| HEURA Way Back Home Extrait de Parfum ... | HEURA WAY BACK HOME |
| Tumbler Stainless 1 Liter Termos ... Kekinian | TUMBLER 1L |
| Rak Piring Stainless 2 Susun ... Murah COD | RAK PIRING 2 SUSUN |

## Approaches

- Rules only: fine for abbreviations, but can't tell brand/product from SEO noise in an
  arbitrary category.
- LLM only: qwen3:8b is inconsistent and may invent words.
- **Chosen: LLM splits, rules build and check.** The LLM returns brand, product name,
  product type and key spec from the Shopee title (once per product, at add time). Rules
  compose candidates, apply the abbreviation table, drop SEO filler words, and reject any
  word not found in the source. Max 4 words / 22 characters. If nothing passes, a
  rules-only fallback trims the product name.

## Behaviour

- On product add: suggest a title and store it as `cover_title` with
  `cover_title_source: "suggested"`. A title the user already saved is never overwritten.
- `autoeditaff title <product id>` re-suggests (prints JSON, does not save);
  `POST /api/products/{id}/suggest-title` wraps it.
- Products page: "Suggest" button fills the field (user saves), character counter, warning
  above 22 characters.
- LLM failure never blocks adding a product: rules fallback.

## Left for later

Using the video transcript (what the creator calls the product) as an extra signal; the
filler list and abbreviation table grow as new categories appear.
