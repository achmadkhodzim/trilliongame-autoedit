// Finished background tasks (toasts, the bell, the activity pill). The server sends a `kind`
// and its params; src/lib/serverText.ts words them with these strings.
const en = {
  editDone: 'Edit done',
  editFailed: 'Edit failed',
  needsProduct: 'Needs its product',
  pasteShopeeLink: 'paste its Shopee link',
  noteFailed: "Couldn't read your redo note",
  noteRead: 'Redo note read',
  noFixes: 'no fixes found — open it to see why',
  fixesReady: 'fixes ready to check',
  nFixesReady: (n: number) => `${n} fix${n === 1 ? '' : 'es'} ready to check`,
  productAdded: 'Product added',
  nameOrPhotoMissing: 'name or photo missing',
  productAddFailed: "Couldn't add product",
  productRead: 'Product details read',
  titleReady: 'Cover title ready',
  pickOne: 'pick one',
  titleFailed: 'Cover title failed',
  test: 'Test notification',
  testBody: 'Pop-ups are working.',
}

const id: typeof en = {
  editDone: 'Edit selesai',
  editFailed: 'Edit gagal',
  needsProduct: 'Perlu produknya',
  pasteShopeeLink: 'tempel link Shopee-nya',
  noteFailed: 'Catatan redo kamu gagal dibaca',
  noteRead: 'Catatan redo sudah dibaca',
  noFixes: 'tidak ada perbaikan — buka untuk lihat alasannya',
  fixesReady: 'perbaikan siap dicek',
  nFixesReady: (n: number) => `${n} perbaikan siap dicek`,
  productAdded: 'Produk ditambahkan',
  nameOrPhotoMissing: 'nama atau foto belum ada',
  productAddFailed: 'Gagal menambah produk',
  productRead: 'Detail produk terbaca',
  titleReady: 'Judul cover siap',
  pickOne: 'pilih satu',
  titleFailed: 'Judul cover gagal',
  test: 'Notifikasi tes',
  testBody: 'Pop-up sudah jalan.',
}

export default { en, id }
