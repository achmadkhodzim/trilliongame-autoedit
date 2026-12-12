-- Products and their seller links, shared by the engine and the dashboard backend.
CREATE TABLE IF NOT EXISTS id_counters (
  prefix TEXT PRIMARY KEY,          -- P (product), L (link), V (video)
  last INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,              -- P0001
  name TEXT,
  title TEXT,                       -- the Shopee page title
  cover_title TEXT,
  cover_title_source TEXT,          -- suggested | user
  file_name TEXT,                   -- typed download-name stem
  ref_photo TEXT,                   -- path under $MEDIA_ROOT/products
  note TEXT,
  incomplete INTEGER NOT NULL DEFAULT 0,
  detect_prompt TEXT,               -- detector prompt cached by the engine
  filled_from TEXT,                 -- "page" when the Chrome extension filled it
  created REAL NOT NULL,
  updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS product_links (
  id TEXT PRIMARY KEY,              -- L0001
  product_id TEXT NOT NULL,
  platform TEXT NOT NULL,           -- shopee | tiktok
  url TEXT NOT NULL,                -- Shopee with known ids: shopee.co.id/product/<shop>/<item>
  seller TEXT,
  item_id TEXT,                     -- Shopee item id, when known
  shop_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created REAL NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS product_links_item ON product_links(item_id)
  WHERE item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS product_links_product ON product_links(product_id);
CREATE TABLE IF NOT EXISTS link_stats (  -- latest Shopee numbers per item (research helper)
  item_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,                     -- JSON, keys from STAT_FIELDS
  at REAL NOT NULL                        -- when the numbers were captured
);
CREATE TABLE IF NOT EXISTS link_stats_history (  -- one sales reading per item per local day
  item_id TEXT NOT NULL,
  day TEXT NOT NULL,                      -- YYYY-MM-DD, local date of the capture
  data TEXT NOT NULL,                     -- JSON, the merged numbers after that capture
  at REAL NOT NULL,
  PRIMARY KEY (item_id, day)
);
CREATE TABLE IF NOT EXISTS item_images (  -- a Shopee item's main photo (Chrome helper)
  item_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,                      -- https://down-id.img.susercontent.com/file/<id>
  at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS item_titles (  -- a Shopee item's own listing title (Chrome helper)
  item_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  at REAL NOT NULL
);
