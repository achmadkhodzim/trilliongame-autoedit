// accounts strings. `en` is the shape; `id` must have the same keys (tsc checks it).
const en = {
  title: 'Accounts',
  sub: 'Seller identities, each with its own take folder',
  empty: 'No accounts yet',
  name: 'Name',
  folder: 'Folder',
  studio: 'Studio',
  shopeeUsername: 'Shopee username',
  tiktokUsername: 'TikTok username',
  active: 'Active',
  isActive: (name: string) => `${name} is active`,
  fieldOf: (field: string, name: string) => `${field} of ${name}`,
  nameRequired: 'Name is required',
  add: 'Add account',
  added: (name: string) => `Added ${name}`,
  folderHint: 'Takes go in input/<folder> on the PC.',
  // the account picker on upload forms
  pick: {
    label: 'Account',
    placeholder: 'Pick an account',
    none: 'No active accounts',
  },
  extensionKey: {
    title: 'Extension key',
    removed: 'Key removed',
    copyFailed: 'Could not copy. Select the key and copy it by hand.',
    pasteHint: "Paste it in the Chrome helper's settings. It isn't shown again.",
    makeNew: 'Make a new key',
    make: 'Make a key',
    remove: 'Remove key',
    none: 'No key yet.',
  },
}

const id: typeof en = {
  title: 'Akun',
  sub: 'Identitas seller, masing-masing dengan folder take sendiri',
  empty: 'Belum ada akun',
  name: 'Nama',
  folder: 'Folder',
  studio: 'Studio',
  shopeeUsername: 'Username Shopee',
  tiktokUsername: 'Username TikTok',
  active: 'Aktif',
  isActive: (name: string) => `${name} aktif`,
  fieldOf: (field: string, name: string) => `${field} ${name}`,
  nameRequired: 'Nama wajib diisi',
  add: 'Tambah akun',
  added: (name: string) => `${name} ditambahkan`,
  folderHint: 'Take disimpan di input/<folder> di PC.',
  pick: {
    label: 'Akun',
    placeholder: 'Pilih akun',
    none: 'Tidak ada akun aktif',
  },
  extensionKey: {
    title: 'Key extension',
    removed: 'Key dihapus',
    copyFailed: 'Gagal menyalin. Pilih key-nya lalu salin manual.',
    pasteHint: 'Tempel di pengaturan helper Chrome. Key ini tidak ditampilkan lagi.',
    makeNew: 'Buat key baru',
    make: 'Buat key',
    remove: 'Hapus key',
    none: 'Belum ada key.',
  },
}

export default { en, id }
