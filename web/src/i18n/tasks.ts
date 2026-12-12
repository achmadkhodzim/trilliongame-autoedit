// The video tasks talents and uploaders see (made by the owner on Riset produk).
const en = {
  title: 'Video tasks',
  subTalent: 'Record videos for these products',
  subUploader: 'Use these links in the next videos',
  progress: (n: number, target: number) => `${n}/${target} videos`,
  allAccounts: 'All accounts',
  copyLink: 'Copy link',
  copied: 'Link copied',
  openShop: 'Open in the shop',
  more: (n: number) => `Show ${n} more`,
  less: 'Show less',
}

const id: typeof en = {
  title: 'Tugas video',
  subTalent: 'Rekam video untuk produk ini',
  subUploader: 'Pakai link ini di video berikutnya',
  progress: (n: number, target: number) => `${n}/${target} video`,
  allAccounts: 'Semua akun',
  copyLink: 'Salin link',
  copied: 'Link disalin',
  openShop: 'Buka di toko',
  more: (n: number) => `Tampilkan ${n} lagi`,
  less: 'Tampilkan lebih sedikit',
}

export default { en, id }
