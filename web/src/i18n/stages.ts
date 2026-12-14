// video stage strings. `en` is the shape; `id` must have the same keys (tsc checks it).
const en = {
  stage: { editing: 'Editing', review: 'To review', ready: 'Ready, not posted', posted: 'Posted' },
  all: 'All',
  details: 'Details',
  prev: 'Previous video to review',
  next: 'Next video to review',
  moreToReview: (n: number) => `${n} more to review`,
  moreInTab: (n: number, tab: string) => `${n} more in ${tab}`,
  changeProduct: 'Change product',
  posted: (platform: string) => `Posted on ${platform}`,
  notPosted: (platform: string) => `Not on ${platform} yet`,
}

const id: typeof en = {
  stage: { editing: 'Sedang diedit', review: 'Perlu direview', ready: 'Siap, belum diposting', posted: 'Sudah diposting' },
  all: 'Semua',
  details: 'Detail',
  prev: 'Video sebelumnya untuk direview',
  next: 'Video berikutnya untuk direview',
  moreToReview: (n: number) => `${n} lagi perlu direview`,
  moreInTab: (n: number, tab: string) => `${n} lagi di ${tab}`,
  changeProduct: 'Ganti produk',
  posted: (platform: string) => `Sudah diposting di ${platform}`,
  notPosted: (platform: string) => `Belum di ${platform}`,
}

export default { en, id }
